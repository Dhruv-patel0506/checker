#!/usr/bin/env node
// Usage:
//   node src/cli.js <reference.txt> <answer.txt> [--json] [--trace]
//   node src/cli.js <reference.txt> <answer.txt> --agents [--json]
//                                     agent discussion: who asked what, and the reasons given
//   node src/cli.js <ref> <ans> --review=case_a [--full]   the review JSON (answer-key shape); --full adds the policy spans and every question asked
//   node src/cli.js --demo            run every example in examples/
// NLI layer (optional, off the critical path): on the first run the model download starts in the
// background and this run uses the rule-based checks; later runs use the model. --nli=off (or
// CHECKER_NLI=off) skips it. CHECKER_ARBITER=local_ollama|cloud_ollama adds a model judge for
// disagreements only (cloud needs OLLAMA_API_KEY in the environment).
// --trace adds the per-claim steps (text and JSON). Exit codes: 0 ok, 2 bad usage or unreadable file.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkAnswer, STAGES } from "./checker.js";
import { debate, debateWithNli, formatLog } from "./agents.js";
import { reviewReport } from "./report.js";
import { analyse } from "./checker.js";
import { prepareNli, refine } from "./nli.js";
import { makeArbiter } from "./arbiter.js";

const TAG = {
  supported: "[SUPPORTED]   ",
  partial: "[PARTIAL]     ",
  unsupported: "[UNSUPPORTED] ",
  contradicted: "[CONTRADICTED]",
  off_topic: "[OFF TOPIC]   ",
};

function render(result, { trace = false } = {}) {
  const lines = [];
  result.claims.forEach((c, i) => {
    lines.push(`${i + 1}. ${TAG[c.verdict]} ${c.claim}`);
    if (c.evidence) lines.push(`     evidence: "${c.evidence}"`);
    else if (c.closest) lines.push(`     nearest clause (does not back it): "${c.closest}"`);
    lines.push(`     why:      ${c.reason}`);
    if (c.nli && c.nli.changed) lines.push(`     NLI changed the rule-based answer: ${c.nli.changed}`);
    if (trace) for (const t of c.trace) lines.push(`       - ${t.role}: ${t.note}`);
  });
  for (const w of result.warnings) lines.push("", `WARNING: ${w}`);
  if (result.omitted.length) {
    lines.push("", "Document facts the answer never mentions (informational):");
    for (const o of result.omitted) lines.push(`  - ${o.fact}`);
  }
  const n = result.counts;
  lines.push(
    "",
    `Overall: ${result.overall} (${n.supported} supported, ${n.partial} partial, ${n.unsupported} unsupported, ${n.contradicted} contradicted, ${n.off_topic} off topic)`,
    "Note: 'unsupported' = no evidence found in the document, not proof the claim is false.",
    "      'supported' = word match with no red flag from these checks, not proof the claim is true.",
  );
  return lines.join("\n");
}

function demo() {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "examples");
  const reference = readFileSync(join(dir, "policy.txt"), "utf8");
  console.log("Reference: examples/policy.txt\n");
  console.log("Pipeline (and why each step exists):");
  for (const s of STAGES) console.log(`  ${s.role}: ${s.reason}`);
  for (const f of readdirSync(dir).filter((f) => /^\d\d-.*\.txt$/.test(f)).sort()) {
    const answer = readFileSync(join(dir, f), "utf8");
    console.log(`\n=== ${f} ===`);
    console.log(`Answer: ${answer.trim()}\n`);
    console.log(render(checkAnswer(reference, answer)));
  }
}

const args = process.argv.slice(2);
if (args.includes("--demo")) demo();
else {
  const files = args.filter((a) => !a.startsWith("--"));
  if (files.length !== 2) {
    console.error("Usage: node src/cli.js <reference.txt> <answer.txt> [--json] [--trace]\n       node src/cli.js --demo");
    process.exit(2);
  }
  const read = (path) => {
    try {
      return readFileSync(path, "utf8");
    } catch (err) {
      console.error(`error: cannot read "${path}" (${err.code ?? err.message})`);
      process.exit(2);
    }
  };
  const trace = args.includes("--trace");
  const mode = args.includes("--nli=off") || args.includes("--no-nli") || process.env.CHECKER_NLI === "off" ? "off" : "auto";
  const review = args.find((a) => a.startsWith("--review"));
  if (args.includes("--agents") || review) {
    const { nli, note } = await prepareNli({ mode });
    if (note) console.error(note);
    const d = nli ? await debateWithNli(read(files[0]), read(files[1]), nli, { arbiter: makeArbiter() }) : debate(read(files[0]), read(files[1]));
    if (review) {
      const id = review.split("=")[1] ?? "case";
      console.log(JSON.stringify(reviewReport(d, { caseId: id, detail: args.includes("--full") }), null, 2));
    } else console.log(args.includes("--json") ? JSON.stringify({ final: d.final, claims: d.claims, ledger: d.ledger, log: d.log }, null, 2) : formatLog(d));
    process.exit(0);
  }
  const bundle = analyse(read(files[0]), read(files[1]));
  let result = bundle.result;
  const { nli, note } = await prepareNli({ mode });
  if (note) console.error(note); // stderr, so --json output stays clean
  if (nli) result = await refine(bundle, nli, { arbiter: makeArbiter() });
  if (args.includes("--json")) {
    if (!trace) for (const c of result.claims) delete c.trace;
    console.log(JSON.stringify(result, null, 2));
  } else console.log(render(result, { trace }));
}
