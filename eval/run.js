// Scores the checker against hand-labelled cases (eval/labelled.json).
//   npm run eval            readable report
//   npm run eval -- --json  machine-readable
// "off_topic" and "unsupported" are scored as the same answer: both mean "no evidence found".
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkAnswer, analyse } from "../src/checker.js";

const dir = new URL("./", import.meta.url);
export const loadSet = () => JSON.parse(readFileSync(new URL("labelled.json", dir), "utf8"));
const same = (a, b) => (a === "off_topic" ? "unsupported" : a) === (b === "off_topic" ? "unsupported" : b);

// What kind of mistake is it? "dangerous" = the checker said supported for something that is not.
function mistakeKind(expected, got) {
  if (got === "supported") return "dangerous";
  if (expected === "supported") return "false_alarm";
  return "soft"; // wrong label, but it did not vouch for a wrong claim
}

export function evaluate(set = loadSet(), run = checkAnswer) {
  const texts = Object.fromEntries(
    Object.entries(set.policies).map(([name, p]) => [name, readFileSync(new URL(p.file, dir), "utf8")]),
  );
  const rows = []; // one per claim
  const failures = [];
  for (const c of set.cases) {
    const expected = [].concat(c.expect);
    const result = run(texts[c.policy], c.answer, c);
    const got = result.claims.map((x) => x.verdict);
    if (got.length !== expected.length) {
      failures.push({ id: c.id, kind: "split", expected: expected.join(","), got: got.join(","), answer: c.answer, why: "claim count differs from the label" });
      rows.push({ id: c.id, policy: c.policy, set: set.policies[c.policy].set, ok: false, kindOfCase: c.kind });
      continue;
    }
    expected.forEach((e, i) => {
      const ok = same(e, got[i]);
      rows.push({ id: c.id, policy: c.policy, set: set.policies[c.policy].set, ok, kindOfCase: c.kind, expected: e, got: got[i] });
      if (!ok) {
        failures.push({ id: c.id, kind: mistakeKind(e, got[i]), expected: e, got: got[i], answer: result.claims[i].claim, why: result.claims[i].reason });
      }
    });
  }
  const tally = (list) => ({ claims: list.length, correct: list.filter((r) => r.ok).length });
  const bySet = {};
  for (const s of ["dev", "heldout"]) bySet[s] = tally(rows.filter((r) => r.set === s));
  const byKind = {};
  for (const k of [...new Set(rows.map((r) => r.kindOfCase))]) byKind[k] = tally(rows.filter((r) => r.kindOfCase === k));
  const count = (k) => failures.filter((f) => f.kind === k).length;
  // The decision a support team actually makes: trust this claim ("supported") or send it for review.
  const scored = rows.filter((r) => r.expected);
  const shouldTrust = scored.filter((r) => r.expected === "supported");
  const shouldFlag = scored.filter((r) => r.expected !== "supported");
  const trust = {
    claims: scored.length,
    correct: scored.filter((r) => (r.expected === "supported") === (r.got === "supported")).length,
    flaggedOfBad: { caught: shouldFlag.filter((r) => r.got !== "supported").length, total: shouldFlag.length },
    trustedOfGood: { kept: shouldTrust.filter((r) => r.got === "supported").length, total: shouldTrust.length },
  };
  return {
    trust,
    overall: tally(rows), bySet, byKind, failures,
    dangerous: count("dangerous"), falseAlarms: count("false_alarm"), soft: count("soft"), split: count("split"),
  };
}

// Same labelled set, with the NLI second opinion applied. Needs the model to be ready (npm run nli:setup).
export async function evaluateWithNli(set = loadSet(), nli, refine) {
  const texts = Object.fromEntries(Object.entries(set.policies).map(([name, p]) => [name, readFileSync(new URL(p.file, dir), "utf8")]));
  const done = new Map();
  for (const c of set.cases) done.set(c.id, await refine(analyse(texts[c.policy], c.answer), nli));
  return evaluate(set, (_ref, _ans, c) => done.get(c.id));
}

const pct = (t) => `${t.correct}/${t.claims} (${Math.round((100 * t.correct) / t.claims)}%)`;

function report(r, set) {
  const out = [];
  out.push(`Overall:  ${pct(r.overall)} claims labelled the same as a human reader`);
  out.push(`  dev policies (used while building):       ${pct(r.bySet.dev)}`);
  out.push(`  held-out policy (never seen when tuning): ${pct(r.bySet.heldout)}`);
  const t = r.trust;
  out.push("", `Trust decision (supported vs needs review): ${pct(t)}`);
  out.push(`  claims that should be flagged, caught:    ${t.flaggedOfBad.caught}/${t.flaggedOfBad.total}   (a miss here is a "dangerous" mistake)`);
  out.push(`  claims that are fine, correctly trusted:  ${t.trustedOfGood.kept}/${t.trustedOfGood.total}   (the rest are false alarms: extra human review)`);
  out.push("", `Mistakes: ${r.dangerous} dangerous (said "supported" for a claim that is not), ${r.falseAlarms} false alarms (flagged a correct claim), ${r.soft} other wrong labels`);
  out.push("", "By kind of case:");
  for (const [k, t] of Object.entries(r.byKind)) out.push(`  ${k.padEnd(14)} ${pct(t)}`);
  if (r.failures.length) {
    out.push("", "Every miss:");
    for (const f of r.failures) {
      out.push(`  [${f.kind.toUpperCase()}] ${f.id}: expected ${f.expected}, got ${f.got}`, `      "${f.answer}"`, `      ${f.why}`);
    }
  }
  out.push("", `Cases: ${set.cases.length} answers, hand-labelled before the checker was run on them. Labels are never edited to fit the output.`);
  return out.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const set = loadSet();
  let r;
  if (process.argv.includes("--nli")) {
    const { loadModel, refine } = await import("../src/nli.js");
    r = await evaluateWithNli(set, await loadModel(), refine);
    console.log("(rules + NLI second opinion)\n");
  } else r = evaluate(set);
  console.log(process.argv.includes("--json") ? JSON.stringify(r, null, 2) : report(r, set));
}
