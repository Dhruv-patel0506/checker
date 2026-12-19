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
