// The NLI second opinion itself: pure functions, no Node-only imports, so the same code runs in the
// CLI, in tests and in the browser page. Loading the model lives in nli.js (Node) and nli-browser.js.
import { guardAgainst, summarise, omittedFacts, THRESHOLDS as RULE } from "./checker.js";

export const MODEL = "Xenova/nli-deberta-v3-xsmall";
export const THRESHOLDS = { entail: 0.85, contradict: 0.9 };
const MAX_UNITS = 12; // up to this many clauses, every clause is checked; above it only the two the rules picked

const softmax = (xs) => {
  const m = Math.max(...xs);
  const e = xs.map((x) => Math.exp(x - m));
  const t = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / t);
};

// Wraps a loaded tokenizer + sequence-classification model (transformers.js) as classify(pairs).
// pairs: [[premise, hypothesis], ...] -> [{entailment, contradiction, neutral}, ...]
export function makeClassifier(tokenizer, model, name = MODEL) {
  const id2label = model.config.id2label;
  const labels = Object.keys(id2label).sort((a, b) => a - b).map((k) => String(id2label[k]).toLowerCase());
  return {
    model: name,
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
    const citedP = at(cited);
    rec.nli = {
      model: nli.model,
      before,
      entailment: bestE.p,
      entailmentClause: ref.units[bestE.i].text,
      entailmentIndex: bestE.i,
      entailmentProbs: at(bestE.i),
      contradiction: bestC.p,
      contradictionClause: ref.units[bestC.i].text,
      contradictionIndex: bestC.i,
      citedIndex: cited,
      citedProbs: citedP,
      clash: null,
      guards: null, // open notes when the guards were re-run on the clause the model picked
      arbiter: null,
    };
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
      rec.nli.guards = open.map((c) => c.note);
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
      rec.nli.clash = clash;
      verdict = "partial";
      reason = `Needs review: ${clash}.`;
      rec.trace.push({ role: "NLI", note: `disagreement with the rules: ${clash}` });
      if (arbiter) {
        const cl = ref.units[before === "contradicted" ? cited : bestE.p >= bestC.p ? bestE.i : bestC.i].text;
        const ruling = await arbiter.judge({ claim: a.text, clause: cl, rules: before, nli: rec.nli });
        rec.nli.arbiter = { ...ruling, clauseIndex: ref.units.findIndex((u) => u.text === cl) };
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

  // Which clauses did the claims rely on, now that the model may have moved some of them?
  const omitted = omittedFacts(ref, analyses, claims, (a, rec) => {
    const i = rec.evidence ? ref.units.findIndex((u) => u.text === rec.evidence) : -1;
    return i >= 0 ? i : a.found.index;
  });
  return { ...result, omitted, ...summarise(claims), claims, nliChanged: claims.filter((c, i) => c.verdict !== result.claims[i].verdict).length };
}
