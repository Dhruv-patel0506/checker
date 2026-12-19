// The review report: the discussion as one JSON document, one record per claim, each with the log of
// every question asked, who asked it, which clauses ("spans") it looked at, and the reason given.
// Pure functions, shared by the CLI and the web page.

const OVERALL = { supported: "SUPPORTED", contradicted: "CONTRADICTED", unsupported: "UNSUPPORTED", mixed: "PARTIALLY_GROUNDED", empty: "EMPTY" };
const speaker = (name) => `${name.toLowerCase()}_agent`;
const round2 = (x) => Math.round(x * 100) / 100;

// confidence is NOT a calibrated probability. It is the number behind the verdict, and confidence_basis says which:
//   - NLI changed or confirmed the verdict: the model's probability for it (entailment, or contradiction)
//   - a hard guard found a mismatch (number, yes/no, direction): 0.90, a fixed score for a deterministic conflict
//     (raised to the model's contradiction probability if the model agrees at 0.90 or more)
//   - otherwise the rules' weighted word coverage of the cited clause (for "unsupported": 1 minus it)
function confidenceOf(rec, a) {
  const n = rec.nli;
  if (n && rec.verdict === "supported" && n.changed) return { confidence: round2(n.entailment), confidence_basis: "NLI entailment probability" };
  if (n && rec.verdict === "contradicted" && n.changed) return { confidence: round2(n.citedProbs.contradiction), confidence_basis: "NLI contradiction probability" };
  if (!a || a.trivial || !a.found) return { confidence: 1, confidence_basis: "no checkable words in the claim" };
  if (rec.verdict === "contradicted") {
    const c = n?.citedProbs?.contradiction ?? 0;
    return c >= 0.9 ? { confidence: round2(c), confidence_basis: "NLI contradiction probability" } : { confidence: 0.9, confidence_basis: "fixed score for a deterministic guard mismatch" };
  }
  const cov = a.found.score;
  if (rec.verdict === "unsupported" || rec.verdict === "off_topic") return { confidence: round2(1 - cov), confidence_basis: "1 minus rule word coverage of the closest clause" };
  return { confidence: round2(cov), confidence_basis: "rule word coverage of the cited clause" };
}

function routeOf(d, i) {
  const rec = d.result.claims[i];
  const entries = d.ledger.filter((q) => q.claim === i + 1);
  const reasons = [];
  if (entries.some((q) => q.status === "changed" && /Rival/.test(q.asker))) reasons.push("the Rival found a better clause");
  if (entries.some((q) => q.asker === "Skeptic" && q.status === "warn")) reasons.push("the Skeptic raised an unresolved objection (a hard mismatch is decisive and stays on the fast path)");
  if (rec.nli?.clash) reasons.push("the rules and the NLI model disagreed");
  if (rec.nli?.arbiter) reasons.push("an arbiter was asked");
  if (rec.nli?.changed) reasons.push("the NLI model changed the verdict");
  if (rec.verdict === "partial") reasons.push("the verdict is partial (needs review)");
  if (rec.verdict === "unsupported" || rec.verdict === "off_topic") reasons.push("no clause settles it, so the prosecutor and arbiter confirm there is no backing span");
  return reasons.length
    ? { route: "debate_loop", route_reason: reasons.join("; ") }
    : { route: "fast_path", route_reason: "every check agreed with no objection" };
}

const sid = (i) => `s${i + 1}`;
const two = (x) => (Math.round(x * 100) / 100).toFixed(2);
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// The compact decision log: at most one entry per role, in the order the roles speak.
//   guard_agent       the Skeptic's deterministic checks (numbers, yes/no, direction, who acts, exceptions, strong words)
//   nli_agent         the local entailment model (only when it ran)
//   defender_agent    the Advocate's proposed clause (only on the debate_loop route)
//   prosecutor_agent  the Skeptic's objections (only when it objected, or no clause covers the claim)
//   arbiter_agent     the Judge's final reason (only on the debate_loop route); the optional model Arbiter if it ruled
function compactLog(d, i, rec, route) {
  const a = d.analyses[i];
  const log = [];
  if (!a || a.trivial) {
    log.push({ speaker: "arbiter_agent", question: "Is there anything in the claim to check?", evidence_spans: [], reason: rec.reason });
    return log;
  }
  const cited = a.found.index;
  const checks = a.sk?.checks ?? [];
  const nums = checks.filter((c) => c.check === "numbers");
  const others = checks.filter((c) => c.check !== "numbers" && c.check !== "key word" && c.status !== "ok");
  const matchable = a.found.shared > 0 && a.found.score >= 0.4;
  if (a.sk && (matchable || a.sk.keyConflict)) {
    if (nums.length && nums.some((c) => c.note !== "no numbers in the claim")) {
      log.push({
        speaker: "guard_agent",
        question: "Do the numeric thresholds match the policy spans?",
        evidence_spans: [sid(cited)],
        reason: cap(nums.map((c) => (c.status === "fail" ? `Numeric mismatch: ${c.note}` : c.note)).join("; ")) + ".",
      });
    }
    if (others.length || !nums.some((c) => c.note !== "no numbers in the claim")) {
      log.push({
        speaker: "guard_agent",
        question: "Do the yes/no, direction, who-acts, exception and strong-word checks agree with the policy span?",
        evidence_spans: [sid(cited)],
        reason: others.length ? cap(others.map((c) => c.note).join("; ")) + "." : "No conflict: negation, direction words, who acts, conditions and strong words all agree with the span.",
      });
    }
  }
  const n = rec.nli;
  if (n) {
    const idx = rec.verdict === "contradicted" && n.contradiction > n.entailment ? n.citedIndex : n.entailmentIndex;
    const p = n.entailmentIndex === idx ? n.entailmentProbs : n.citedProbs;
    const label = p.entailment >= 0.85 ? "High entailment" : p.contradiction >= 0.9 ? "Contradiction" : "Neutral: the policy neither entails nor contradicts the claim";
    log.push({
      speaker: "nli_agent",
      question: "Does the policy entail this claim?",
      evidence_spans: [sid(idx)],
      reason: `${label} (entailment ${two(p.entailment)}, contradiction ${two(p.contradiction)}, neutral ${two(p.neutral)}).${n.changed ? ` This moved the verdict (${n.changed.replace(" to ", " -> ")}).` : ""}`,
    });
  }
  if (route === "debate_loop") {
    const first = a.first;
    if (first.shared > 0) log.push({ speaker: "defender_agent", question: "Which span backs the claim?", evidence_spans: [sid(a.swap ? a.swap.to.index : first.index)], reason: `Proposed clause ${a.swap ? a.swap.to.index + 1 : first.index + 1}, covering ${Math.round((a.swap ? a.swap.to.score : first.score) * 100)}% of the claim's words.` });
    const objections = d.ledger.filter((q) => q.claim === i + 1 && q.asker === "Skeptic" && q.status === "warn");
    if (objections.length) {
      for (const q of objections.slice(0, 2)) log.push({ speaker: "prosecutor_agent", question: q.question, evidence_spans: q.spans, reason: q.answer });
    } else if (rec.verdict === "unsupported" || rec.verdict === "off_topic") {
      log.push({ speaker: "prosecutor_agent", question: "Does any policy span cover this claim?", evidence_spans: [], reason: rec.reason });
    }
    const ruling = n?.arbiter;
    const evIdx = rec.evidence ? d.spans.findIndex((s) => s.text === rec.evidence) : -1;
    log.push({
      speaker: "arbiter_agent",
      question: ruling?.ok ? "The rules and the NLI model disagree. Which is right?" : rec.verdict === "supported" ? "Do the guards and the model now agree the claim is covered?" : rec.verdict === "contradicted" ? "Does any span back the claim, or does the policy say otherwise?" : "Did the defender supply a span that settles the objection?",
      evidence_spans: evIdx >= 0 ? [sid(evIdx)] : [],
      reason: ruling?.ok ? `${ruling.reason} Quote: "${ruling.quote}"` : rec.reason,
    });
  }
  return log;
}

// detail=false (default): exactly the answer-key shape. detail=true adds what a reviewer may want on top:
// the policy spans, why each confidence and route came out as they did, and the full question-by-question log.
export function reviewReport(d, { caseId = "case", claimPrefix = /_([a-z])$/.exec(caseId)?.[1] ?? "c", detail = false } = {}) {
  const counts = d.final.counts;
  const claims = d.result.claims.map((rec, i) => {
    const n = i + 1;
    const conf = confidenceOf(rec, d.analyses[i]);
    const rt = routeOf(d, i);
    const evidenceIndex = rec.evidence ? d.spans.findIndex((s) => s.text === rec.evidence) : -1;
    const out = {
      claim_id: `${claimPrefix}${n}`,
      claim_text: rec.claim,
      final_verdict: rec.verdict.toUpperCase(),
      confidence: conf.confidence,
      route: rt.route,
      decision_log: compactLog(d, i, rec, rt.route),
    };
    if (detail) {
      out.confidence_basis = conf.confidence_basis;
      out.route_reason = rt.route_reason;
      out.reason = rec.reason;
      out.evidence_spans = evidenceIndex >= 0 ? [sid(evidenceIndex)] : [];
      out.full_log = fullLog(d, n);
    }
    return out;
  });
  const out = {
    case_id: caseId,
    overall_verdict: OVERALL[d.result.overall] ?? String(d.result.overall).toUpperCase(),
    summary: {
      total_claims: claims.length,
      supported: counts.supported,
      partial: counts.partial,
      unsupported: counts.unsupported + counts.off_topic,
      contradicted: counts.contradicted,
    },
  };
  if (d.result.omitted.length) out.omitted_required_facts = d.result.omitted.map((o) => o.fact);
  out.claims = claims;
  if (detail) {
    out.tiers_used = d.nli ? ["rules", `nli (${d.nli.model})`] : ["rules"];
    out.policy_spans = d.spans;
    out.note = d.final.note;
  }
  return out;
}

// Every question asked about one claim, with who asked, who answered, the clauses looked at and the reason.
function fullLog(d, n) {
  const entries = [];
  const questions = new Map();
  for (const m of d.log.filter((x) => x.claim === n && x.from !== "Splitter")) {
    if (m.kind === "question") questions.set(m.id, m);
    else if (m.kind === "answer") {
      const q = questions.get(m.id - 1);
      entries.push({ round: m.round, speaker: speaker(m.from), asked_by: q ? speaker(q.from) : null, question: q?.text ?? null, evidence_spans: m.spans ?? [], stance: m.status ?? null, reason: m.text });
    } else entries.push({ round: m.round, speaker: speaker(m.from), asked_by: null, question: null, evidence_spans: m.spans ?? [], stance: m.status ?? null, reason: m.text });
  }
  return entries;
}
