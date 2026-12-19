// Optional Tier 1: a small local NLI model (entailment / contradiction / neutral), run on CPU.
//
// The rule-based checker stays the default and always works offline with nothing to install.
// The model is an extra second opinion that is used only when it is ready on disk:
//   - first run: the run is NOT held up. The rule-based answer is returned straight away and
//     the model download is started in a detached background process (src/nli-setup.js).
//   - later runs: the model is loaded from the local cache (no network) and refines the verdicts.
// It never replaces the deterministic guards: numbers, yes/no, direction, who acts, exceptions
// and strong words are re-run against whichever clause the model picks.
import { existsSync, readFileSync, mkdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { guardAgainst, summarise, THRESHOLDS as RULE } from "./checker.js";

export const MODEL = process.env.CHECKER_NLI_MODEL ?? "Xenova/nli-deberta-v3-xsmall";
export const NLI_DIR = process.env.CHECKER_NLI_DIR ?? fileURLToPath(new URL("../.cache/nli/", import.meta.url));
export const STATUS_FILE = join(NLI_DIR, "status.json");
export const THRESHOLDS = { entail: 0.85, contradict: 0.9 };
const MAX_UNITS = 12; // up to this many clauses, every clause is checked; above it only the two the rules picked
const RETRY_AFTER_MS = 60 * 60 * 1000; // after a failed download, do not retry on every run
const STALE_AFTER_MS = 30 * 60 * 1000;

// ------------------------------------------------------------------ status

export function readStatus(file = STATUS_FILE) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return { state: "missing" };
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// What should this run do? Pure, so it can be tested without touching the disk.
export function planNli(status, now = Date.now()) {
  if (status.state === "ready") return { action: "use" };
  if (status.state === "downloading" && alive(status.pid) && now - status.startedAt < STALE_AFTER_MS) {
    return { action: "wait", note: `NLI model is still downloading (started ${Math.round((now - status.startedAt) / 1000)}s ago)` };
  }
  if (status.state === "failed" && now - status.failedAt < RETRY_AFTER_MS) {
    return { action: "skip", note: `NLI model setup failed earlier (${status.error}); retrying after an hour, or run: npm run nli:setup` };
  }
  return { action: "start" };
}

// Starts the download and returns at once. The child keeps running after this process exits.
export function startBackgroundSetup(spawnImpl = spawn) {
  mkdirSync(NLI_DIR, { recursive: true });
  const script = fileURLToPath(new URL("./nli-setup.js", import.meta.url));
  const child = spawnImpl(process.execPath, [script], { detached: true, stdio: "ignore", env: { NODE_USE_ENV_PROXY: "1", ...process.env } });
  child.unref?.();
  return child.pid;
}

// ------------------------------------------------------------------ model

const softmax = (xs) => {
  const m = Math.max(...xs);
  const e = xs.map((x) => Math.exp(x - m));
  const t = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / t);
};

// Loads the cached model. Returns {classify(pairs), model} or throws if it cannot.
export async function loadModel() {
  const require = createRequire(join(NLI_DIR, "noop.js"));
  const tf = require("@huggingface/transformers");
  tf.env.cacheDir = join(NLI_DIR, "models");
  tf.env.allowRemoteModels = false; // a ready model never touches the network
  const tokenizer = await tf.AutoTokenizer.from_pretrained(MODEL);
  const model = await tf.AutoModelForSequenceClassification.from_pretrained(MODEL, { dtype: "q8" });
  const id2label = model.config.id2label;
  const labels = Object.keys(id2label).sort((a, b) => a - b).map((k) => String(id2label[k]).toLowerCase());
  return {
    model: MODEL,
    // pairs: [[premise, hypothesis], ...] -> [{entailment, contradiction, neutral}, ...]
    async classify(pairs) {
      const out = [];
      for (const [premise, hypothesis] of pairs) {
        const inputs = tokenizer(premise, { text_pair: hypothesis, padding: true, truncation: true });
        const { logits } = await model(inputs);
        const p = softmax(Array.from(logits.data));
        out.push(Object.fromEntries(labels.map((l, i) => [l, p[i]])));
      }
      return out;
    },
  };
}

// What the CLI calls. Never throws and never blocks on a download.
// Returns {nli, note}: nli is a classifier or null; note says what happened, in plain words.
export async function prepareNli({ mode = "auto", load = loadModel, status = readStatus(), start = startBackgroundSetup } = {}) {
  if (mode === "off") return { nli: null, note: null };
  const plan = planNli(status);
  if (plan.action === "use") {
    try {
      return { nli: await load(), note: null };
    } catch (err) {
      return { nli: null, note: `NLI model could not be loaded (${err.message}); using the rule-based checks only` };
    }
  }
  if (plan.action === "start") {
    try {
      start();
      return { nli: null, note: "First run: this answer used the rule-based checks. The NLI model is downloading in the background; later runs will use it." };
    } catch (err) {
      return { nli: null, note: `Could not start the NLI download (${err.message}); using the rule-based checks only` };
    }
  }
  return { nli: null, note: `${plan.note}; this run used the rule-based checks` };
}

// ------------------------------------------------------------------ refine

const pct = (x) => `${Math.round(x * 100)}%`;
const GUARDS = (sk) => sk.checks.filter((c) => c.status !== "ok" && c.check !== "key word");

// Takes the rule-based analysis (from analyse()) and a classifier, and returns the result with a
// second opinion applied. `arbiter` (optional) is asked only when the rules and the model disagree.
//
// Safety order, strictest first:
//   1. Guards win. The model can never upgrade a claim whose chosen clause fails a guard.
//   2. A model upgrade to "supported" needs entailment >= 0.85 AND every guard clean.
//   3. A disagreement that cannot be settled becomes "partial" (needs review), never "supported".
export async function refine(bundle, nli, { arbiter = null, thresholds = THRESHOLDS } = {}) {
  const { ref, analyses, result } = bundle;
  const claims = result.claims.map((c) => ({ ...c, trace: [...c.trace] }));
  const cap = ref.units.length;

  for (const a of analyses) {
    if (a.trivial) continue;
    const rec = claims[a.index];
    const before = rec.verdict;
    const idxs = cap <= MAX_UNITS ? ref.units.map((_, i) => i) : [...new Set([a.found.index, a.first.index])];
    const probs = await nli.classify(idxs.map((i) => [ref.units[i].text, a.text]));
    let bestE = { i: idxs[0], p: -1 };
    let bestC = { i: idxs[0], p: -1 };
    probs.forEach((p, k) => {
      if (p.entailment > bestE.p) bestE = { i: idxs[k], p: p.entailment };
      if (p.contradiction > bestC.p) bestC = { i: idxs[k], p: p.contradiction };
    });
    const at = (i) => probs[idxs.indexOf(i)];
    const cited = a.found.index;
    rec.nli = { model: nli.model, entailment: bestE.p, entailmentClause: ref.units[bestE.i].text, contradiction: bestC.p, contradictionClause: ref.units[bestC.i].text };
    rec.trace.push({ role: "NLI", note: `best entailment ${pct(bestE.p)} (clause #${bestE.i + 1}), best contradiction ${pct(bestC.p)} (clause #${bestC.i + 1})` });

    let verdict = before;
    let reason = null;
    let clash = null; // set when the rules and the model disagree and nothing settled it
    let evidenceIndex = null;

    if (before === "supported") {
      if (at(cited).contradiction >= thresholds.contradict) {
        clash = `the rules trust this claim but the NLI model reads the cited clause as contradicting it (${pct(at(cited).contradiction)})`;
      }
    } else if (before === "contradicted") {
      if (at(cited).entailment >= thresholds.entail) {
        clash = `the rules found a contradiction but the NLI model reads the cited clause as entailing the claim (${pct(at(cited).entailment)})`;
      }
    } else if (bestE.p >= thresholds.entail) {
      const open = GUARDS(guardAgainst(ref, a.text, bestE.i));
      if (open.length === 0) {
        verdict = "supported";
        evidenceIndex = bestE.i;
        reason = `The NLI model reads clause #${bestE.i + 1} as entailing the claim (${pct(bestE.p)}) and the number, yes/no, direction, who-acts, exception and strong-word guards found nothing wrong. This is not proof the claim is true.`;
      } else {
        clash = `the NLI model reads clause #${bestE.i + 1} as entailing the claim (${pct(bestE.p)}) but a guard objects: ${open.map((c) => c.note).join("; ")}`;
      }
    } else if (before !== "off_topic" && a.found.score >= RULE.partial && at(cited).contradiction >= thresholds.contradict) {
      // Contradiction is only believed on the clause the rules picked and found on topic. A small NLI
      // model says "contradiction" about unrelated sentences too ("the moon is made of cheese" vs a
      // shipping clause scores 100%), so the best contradiction over all clauses is never used.
      verdict = "contradicted";
      evidenceIndex = cited;
      reason = `The NLI model reads the cited clause as contradicting the claim (${pct(at(cited).contradiction)}); the rules alone found no hard conflict.`;
    }

    if (clash) {
      verdict = "partial";
      reason = `Needs review: ${clash}.`;
      rec.trace.push({ role: "NLI", note: `disagreement with the rules: ${clash}` });
      if (arbiter) {
        const cl = ref.units[before === "contradicted" ? cited : bestE.p >= bestC.p ? bestE.i : bestC.i].text;
        const ruling = await arbiter.judge({ claim: a.text, clause: cl, rules: before, nli: rec.nli });
        if (ruling.ok) {
          const blocked = ruling.verdict === "supported" && GUARDS(guardAgainst(ref, a.text, ref.units.findIndex((u) => u.text === cl))).length > 0;
          rec.trace.push({ role: "Arbiter", note: `${ruling.backend}: ${ruling.verdict}${blocked ? " (ignored: a guard objects)" : ""}. ${ruling.reason}` });
          if (!blocked) {
            verdict = ruling.verdict;
            reason = `Arbiter (${ruling.backend}) after the rules and the NLI model disagreed: ${ruling.reason} Quote: "${ruling.quote}"`;
            if (ruling.verdict === "supported" || ruling.verdict === "contradicted") evidenceIndex = ref.units.findIndex((u) => u.text === cl);
          }
        } else rec.trace.push({ role: "Arbiter", note: `no usable ruling (${ruling.why}); left as needs review` });
      }
    }

    if (verdict !== before) {
      rec.verdict = verdict;
      rec.reason = reason;
      if (verdict === "supported" || verdict === "contradicted") {
        rec.evidence = ref.units[evidenceIndex ?? cited].text;
        rec.closest = null;
      } else if (verdict === "partial") {
        rec.evidence = rec.evidence ?? null;
        rec.closest = rec.evidence ? null : ref.units[bestE.i].text;
      }
      rec.nli.changed = `${before} to ${verdict}`;
      rec.trace.push({ role: "Judge", note: `changed ${before} to ${verdict} after the NLI layer: ${reason}` });
    } else rec.trace.push({ role: "Judge", note: `kept ${before}` });
  }

  return { ...result, ...summarise(claims), claims, nliChanged: claims.filter((c, i) => c.verdict !== result.claims[i].verdict).length };
}
