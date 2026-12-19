// The review report: the discussion as one JSON document, one record per claim, each with the log of
// every question asked, who asked it, which clauses ("spans") it looked at, and the reason given.
// Pure functions, shared by the CLI and the web page.

const OVERALL = { supported: "SUPPORTED", contradicted: "CONTRADICTED", unsupported: "UNSUPPORTED", mixed: "PARTIALLY_GROUNDED", empty: "EMPTY" };
const speaker = (name) => `${name.toLowerCase()}_agent`;
const round2 = (x) => Math.round(x * 100) / 100;

// confidence is NOT a calibrated probability. It is the number behind the verdict, and confidence_basis says which:
//   - NLI changed or confirmed the verdict: the model's probability for it (entailment, or contradiction)
//   - otherwise the rules' weighted word coverage of the cited clause (for "unsupported": 1 minus it)
function confidenceOf(rec, a) {
  const n = rec.nli;
  if (n && rec.verdict === "supported" && n.changed) return { confidence: round2(n.entailment), confidence_basis: "NLI entailment probability" };
  if (n && rec.verdict === "contradicted" && n.changed) return { confidence: round2(n.citedProbs.contradiction), confidence_basis: "NLI contradiction probability" };
  if (!a || a.trivial || !a.found) return { confidence: 1, confidence_basis: "no checkable words in the claim" };
  const cov = a.found.score;
  if (rec.verdict === "unsupported" || rec.verdict === "off_topic") return { confidence: round2(1 - cov), confidence_basis: "1 minus rule word coverage of the closest clause" };
  return { confidence: round2(cov), confidence_basis: "rule word coverage of the cited clause" };
}

function routeOf(d, i) {
  const rec = d.result.claims[i];
  const entries = d.ledger.filter((q) => q.claim === i + 1);
  const reasons = [];
  if (entries.some((q) => q.status === "changed" && /Rival/.test(q.asker))) reasons.push("the Rival found a better clause");
  if (entries.some((q) => q.asker === "Skeptic" && (q.status === "warn" || q.status === "fail"))) reasons.push("the Skeptic raised an objection");
  if (rec.nli?.clash) reasons.push("the rules and the NLI model disagreed");
  if (rec.nli?.arbiter) reasons.push("an arbiter was asked");
  if (rec.nli?.changed) reasons.push("the NLI model changed the verdict");
  if (rec.verdict === "partial") reasons.push("the verdict is partial (needs review)");
  return reasons.length
    ? { route: "debate_loop", route_reason: reasons.join("; ") }
    : { route: "fast_path", route_reason: "every check agreed with no objection" };
}

export function reviewReport(d, { caseId = "case", claimPrefix = /_([a-z])$/.exec(caseId)?.[1] ?? "c" } = {}) {
  const counts = d.final.counts;
  const claims = d.result.claims.map((rec, i) => {
    const n = i + 1;
    const msgs = d.log.filter((m) => m.claim === n && m.from !== "Splitter");
    const decision_log = [];
    const questions = new Map();
    for (const m of msgs) {
      if (m.kind === "question") questions.set(m.id, m);
      else if (m.kind === "answer") {
        const q = [...questions.values()].find((x) => x.id === m.id - 1);
        decision_log.push({ round: m.round, speaker: speaker(m.from), asked_by: q ? speaker(q.from) : null, question: q?.text ?? null, evidence_spans: m.spans ?? [], stance: m.status ?? null, reason: m.text });
      } else decision_log.push({ round: m.round, speaker: speaker(m.from), asked_by: null, question: null, evidence_spans: m.spans ?? [], stance: m.status ?? null, reason: m.text });
    }
    const evidenceIndex = rec.evidence ? d.spans.findIndex((s) => s.text === rec.evidence) : -1;
    return {
      claim_id: `${claimPrefix}${n}`,
      claim_text: rec.claim,
      final_verdict: rec.verdict.toUpperCase(),
      ...confidenceOf(rec, d.analyses[i]),
      ...routeOf(d, i),
      evidence_spans: evidenceIndex >= 0 ? [`s${evidenceIndex + 1}`] : [],
      reason: rec.reason,
      decision_log,
    };
  });
  return {
    case_id: caseId,
    overall_verdict: OVERALL[d.result.overall] ?? String(d.result.overall).toUpperCase(),
    tiers_used: d.nli ? ["rules", `nli (${d.nli.model})`] : ["rules"],
    summary: {
      total_claims: claims.length,
      supported: counts.supported,
      partial: counts.partial,
      unsupported: counts.unsupported + counts.off_topic,
      contradicted: counts.contradicted,
    },
    omitted_required_facts: d.result.omitted.map((o) => o.fact),
    policy_spans: d.spans,
    claims,
    note: d.final.note,
  };
}
