import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyse } from "../src/checker.js";
import { planNli, prepareNli, refine, readStatus } from "../src/nli.js";
import { makeArbiter, checkRuling } from "../src/arbiter.js";
import { readFileSync } from "node:fs";

const policy = readFileSync(new URL("../examples/policy.txt", import.meta.url), "utf8");

// A fake model: says what the test tells it to, keyed by a word in the clause.
const fake = (table) => ({
  model: "fake",
  async classify(pairs) {
    return pairs.map(([clause, claim]) => {
      for (const [needle, p] of table) if (clause.includes(needle) && (p.when ? claim.includes(p.when) : true)) return { entailment: 0, contradiction: 0, neutral: 1, ...p };
      return { entailment: 0, contradiction: 0, neutral: 1 };
    });
  },
});

test("nli plan: first run starts a background download and does not wait for it", () => {
  assert.equal(planNli({ state: "missing" }).action, "start");
  assert.equal(planNli({ state: "ready" }).action, "use");
  const now = Date.now();
  assert.equal(planNli({ state: "downloading", pid: process.pid, startedAt: now - 5000 }, now).action, "wait");
  assert.equal(planNli({ state: "downloading", pid: 2 ** 22 + 1, startedAt: now - 5000 }, now).action, "start"); // dead process
  assert.equal(planNli({ state: "failed", failedAt: now - 1000, error: "x" }, now).action, "skip");
  assert.equal(planNli({ state: "failed", failedAt: now - 2 * 3600e3, error: "x" }, now).action, "start"); // retried after an hour
});

test("nli prepare: missing model -> rule-based run plus one background start; off -> nothing; broken model -> falls back", async () => {
  let started = 0;
  const first = await prepareNli({ status: { state: "missing" }, start: () => started++, load: async () => assert.fail("must not load") });
  assert.equal(first.nli, null);
  assert.equal(started, 1);
  assert.match(first.note, /downloading in the background/);
  assert.deepEqual(await prepareNli({ mode: "off", status: { state: "missing" }, start: () => assert.fail("off must not start a download") }), { nli: null, note: null });
  const broken = await prepareNli({ status: { state: "ready" }, load: async () => { throw new Error("boom"); } });
  assert.equal(broken.nli, null);
  assert.match(broken.note, /rule-based checks only/);
  assert.equal(readStatus(join(mkdtempSync(join(tmpdir(), "nli-")), "none.json")).state, "missing");
});

test("nli refine: a strong paraphrase entailment upgrades a claim, but only when every guard is clean", async () => {
  const claim = "The money comes back to the card in about a week after they inspect it.";
  const b = analyse(policy, claim);
  assert.notEqual(b.result.claims[0].verdict, "supported");
  const up = await refine(analyse(policy, claim), fake([["Refunds are issued", { entailment: 0.95 }]]));
  assert.equal(up.claims[0].verdict, "supported");
  assert.equal(up.claims[0].nli.changed, "unsupported to supported");
  // same model score, but the claim changes the number: the guard blocks the upgrade
  const bad = await refine(analyse(policy, "Refunds are issued to the original payment method within 2 days after we receive the item and they inspect it."), fake([["Refunds are issued", { entailment: 0.97 }]]));
  assert.notEqual(bad.claims[0].verdict, "supported");
});

test("nli refine: the model cannot override a numeric contradiction, and a disagreement becomes needs-review, never supported", async () => {
  const wrong = "Items can be returned within 30 days of delivery for a full refund.";
  const r = await refine(analyse(policy, wrong), fake([["Items can be returned within 14", { entailment: 0.99 }]]));
  assert.equal(r.claims[0].verdict, "partial");
  assert.match(r.claims[0].reason, /Needs review/);
  const trusted = "Items can be returned within 14 days of delivery for a full refund.";
  const c = await refine(analyse(policy, trusted), fake([["Items can be returned within 14", { contradiction: 0.97 }]]));
  assert.equal(c.claims[0].verdict, "partial");
});

test("nli refine: contradiction is believed only on the on-topic clause (small models call unrelated sentences contradictions)", async () => {
  const r = await refine(analyse(policy, "The moon is made of cheese."), fake([["", { contradiction: 1 }]]));
  assert.notEqual(r.claims[0].verdict, "contradicted");
});

test("arbiter: heuristic means no model is called; a ruling must quote the clause", async () => {
  assert.equal(makeArbiter({}), null);
  assert.equal(checkRuling({ verdict: "supported", quote: "within 14 days", reason: "x" }, "Items can be returned within 14 days of delivery.").ok, true);
  assert.equal(checkRuling({ verdict: "supported", quote: "within 30 days", reason: "x" }, "Items can be returned within 14 days of delivery.").ok, false);
  assert.equal(checkRuling("not json", "x").ok, false);
  assert.equal(checkRuling({ verdict: "maybe" }, "x").ok, false);
});

test("arbiter: cloud needs a key from the environment, and a failing server leaves the claim as needs-review", async () => {
  const noKey = makeArbiter({ CHECKER_ARBITER: "cloud_ollama" });
  assert.match((await noKey.judge({ claim: "a", clause: "b", rules: "supported", nli: { entailment: 0, contradiction: 0 } })).why, /OLLAMA_API_KEY/);
  const seen = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      seen.push({ auth: req.headers.authorization, body: JSON.parse(body) });
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ message: { content: JSON.stringify({ verdict: "contradicted", quote: "within 14 days", reason: "different number" }) } }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const host = `http://127.0.0.1:${server.address().port}`;
  try {
    const arb = makeArbiter({ CHECKER_ARBITER: "cloud_ollama", OLLAMA_API_KEY: "test-key", OLLAMA_HOST: host });
    const out = await refine(analyse(policy, "Items can be returned within 14 days of delivery for a full refund."), fake([["Items can be returned within 14", { contradiction: 0.97 }]]), { arbiter: arb });
    assert.equal(out.claims[0].verdict, "contradicted");
    assert.match(out.claims[0].reason, /Arbiter/);
    assert.equal(seen[0].auth, "Bearer test-key");
    assert.equal(seen[0].body.stream, false);
    // the same server asked about a claim a guard objects to: "supported" from the arbiter is ignored
    const dead = makeArbiter({ CHECKER_ARBITER: "local_ollama", OLLAMA_HOST: "http://127.0.0.1:1" });
    const out2 = await refine(analyse(policy, "Items can be returned within 14 days of delivery for a full refund."), fake([["Items can be returned within 14", { contradiction: 0.97 }]]), { arbiter: dead });
    assert.equal(out2.claims[0].verdict, "partial");
    assert.ok(out2.claims[0].trace.some((t) => t.role === "Arbiter" && /no usable ruling/.test(t.note)));
  } finally {
    server.close();
  }
});

// ---- the agent discussion and the review report with the NLI round ----------------------------

import { debate, debateWithNli, NLI_AGENTS } from "../src/agents.js";
import { reviewReport } from "../src/report.js";

test("agents + nli: the discussion gains a fifth round with the NLI agent, clause ids and the guard re-check", async () => {
  const claim = "The money comes back to the card in about a week after they inspect it.";
  const d = await debateWithNli(policy, claim, fake([["Refunds are issued", { entailment: 0.95 }]]));
  assert.equal(d.final.claims[0].verdict, "supported");
  assert.ok(d.agents.some((a) => a.name === "NLI") && NLI_AGENTS.length === 2);
  const nliQs = d.ledger.filter((q) => q.answerer === "NLI");
  assert.ok(nliQs.length >= 3, "cited-clause question, better-clause question, guard re-check");
  assert.ok(nliQs.every((q) => q.spans.length > 0 && /^s\d+$/.test(q.spans[0])));
  assert.ok(d.log.some((m) => m.round.startsWith("5.") && m.from === "Judge" && m.kind === "decision" && /was PARTIAL|was UNSUPPORTED/.test(m.text)));
});

test("agents: without a model nothing about NLI appears (same discussion as before)", () => {
  const d = debate(policy, "Items can be returned within 14 days of delivery for a full refund.");
  assert.equal(d.nli, null);
  assert.ok(!d.log.some((m) => m.round.startsWith("5.")));
  assert.equal(d.agents.length, 6);
});

test("report: exactly the answer-key shape by default, with the roles named guard / nli / defender / prosecutor / arbiter", async () => {
  const d = await debateWithNli(policy, "Items can be returned within 30 days of delivery for a full refund. Gift cards are non-refundable.", fake([]));
  const r = reviewReport(d, { caseId: "case_x" });
  assert.deepEqual(Object.keys(r).filter((k) => k !== "omitted_required_facts"), ["case_id", "overall_verdict", "summary", "claims"]);
  assert.deepEqual(Object.keys(r.summary), ["total_claims", "supported", "partial", "unsupported", "contradicted"]);
  assert.equal(r.case_id, "case_x");
  assert.equal(r.summary.total_claims, 2);
  const [c1, c2] = r.claims;
  assert.deepEqual(Object.keys(c1), ["claim_id", "claim_text", "final_verdict", "confidence", "route", "decision_log"]);
  assert.equal(c1.claim_id, "x1");
  assert.equal(c1.final_verdict, "CONTRADICTED");
  assert.equal(c2.final_verdict, "SUPPORTED");
  const speakers = new Set(r.claims.flatMap((c) => c.decision_log.map((l) => l.speaker)));
  for (const sp of speakers) assert.ok(["guard_agent", "nli_agent", "defender_agent", "prosecutor_agent", "arbiter_agent"].includes(sp), sp);
  for (const c of r.claims) {
    assert.ok(typeof c.confidence === "number" && c.confidence >= 0 && c.confidence <= 1);
    assert.ok(["fast_path", "debate_loop"].includes(c.route));
    assert.ok(c.decision_log.length >= 1);
    for (const l of c.decision_log) assert.deepEqual(Object.keys(l), ["speaker", "question", "evidence_spans", "reason"]);
    assert.ok(c.decision_log.some((l) => l.speaker === "guard_agent"));
    assert.ok(c.decision_log.some((l) => l.speaker === "nli_agent" && l.evidence_spans.length));
  }
  assert.match(c1.decision_log.find((l) => l.speaker === "guard_agent").reason, /Numeric mismatch.*30.*14/);
  assert.equal(c1.route, "fast_path");
});

test("report: detail=true adds the policy spans, the reason for confidence and route, and every question asked", async () => {
  const d = await debateWithNli(policy, "Items can be returned within 30 days of delivery for a full refund.", fake([]));
  const r = reviewReport(d, { caseId: "case_x", detail: true });
  assert.deepEqual(r.tiers_used, ["rules", "nli (fake)"]);
  assert.ok(r.policy_spans.length > 5 && r.policy_spans[0].id === "s1");
  const [c] = r.claims;
  assert.ok(c.confidence_basis && c.route_reason && c.full_log.length >= 10);
  assert.ok(c.full_log.every((l) => "round" in l && "asked_by" in l));
});

test("report: the omitted facts are the clauses no claim relied on, after the NLI model has settled on its clauses", async () => {
  const d = await debateWithNli(policy, "Gift cards are non-refundable.", fake([["Gift cards", { entailment: 0.97 }]]));
  const r = reviewReport(d, { caseId: "case_y" });
  assert.ok(r.omitted_required_facts.length > 0);
  assert.ok(!r.omitted_required_facts.some((f) => /Gift cards/.test(f)));
});
