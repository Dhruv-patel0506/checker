import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { debate, formatLog, wordingProblems, AGENTS } from "../src/agents.js";
import { checkAnswer } from "../src/checker.js";

const read = (f) => readFileSync(new URL(`../examples/${f}`, import.meta.url), "utf8");
const policy = read("policy.txt");
const files = ["01-supported", "02-unsupported", "03-in-between", "04-contradicted", "05-off-topic", "06-paraphrase-known-miss"];

test("agents: the discussion never disagrees with the checker (same verdicts, same reasons)", () => {
  for (const f of files) {
    const answer = read(`${f}.txt`);
    const d = debate(policy, answer);
    const r = checkAnswer(policy, answer);
    assert.deepEqual(d.final.claims.map((c) => c.verdict), r.claims.map((c) => c.verdict), f);
    assert.deepEqual(d.final.claims.map((c) => c.reason), r.claims.map((c) => c.reason), f);
    assert.equal(d.final.overall, r.overall, f);
  }
});

test("agents: every question gets an answer with a reason and a status", () => {
  for (const f of files) {
    const d = debate(policy, read(`${f}.txt`));
    for (const q of d.ledger) {
      assert.ok(q.question.endsWith("?"), `question text: ${q.question}`);
      assert.ok(q.answer.length > 10, `answer text: ${q.answer}`);
      assert.ok(["ok", "warn", "fail", "changed", "info"].includes(q.status));
      assert.notEqual(q.asker, q.answerer);
    }
    // each logged question is immediately followed by its answer
    for (const q of d.ledger) assert.equal(q.answerId, q.questionId + 1);
  }
});

test("agents: a claim that is questioned gets the Skeptic's seven questions and the Auditor's three", () => {
  const d = debate(policy, "Items can be returned within 14 days of delivery for a full refund.");
  const by = (asker) => d.ledger.filter((q) => q.asker === asker).length;
  assert.equal(by("Skeptic"), 7);
  assert.equal(by("Auditor"), 3);
  assert.equal(by("Rival"), 1);
});

test("agents: a weak match is not cross-examined, and the log says why", () => {
  const d = debate(policy, "We offer free lifetime repairs on all products.");
  assert.equal(d.ledger.filter((q) => q.asker === "Skeptic").length, 0);
  assert.ok(d.log.some((m) => m.from === "Skeptic" && /Skipped/.test(m.text)));
  assert.equal(d.final.claims[0].verdict, "unsupported");
});

test("agents: the Rival can change the Advocate's clause, and that shows in the log (sale items)", () => {
  const d = debate(policy, "Sale items can be returned within 14 days.");
  const rival = d.ledger.find((q) => q.asker === "Rival");
  assert.equal(rival.status, "changed");
  assert.match(rival.answer, /Sale items cannot be returned/);
  assert.equal(d.final.claims[0].verdict, "contradicted");
});

test("agents: the Skeptic's failed answer is what turns the verdict (number changed 14 -> 30)", () => {
  const d = debate(policy, "Items can be returned within 30 days of delivery for a full refund.");
  const nums = d.ledger.find((q) => q.asker === "Skeptic" && /numbers/.test(q.question));
  assert.equal(nums.status, "fail");
  assert.match(nums.answer, /30 days.*14 days/);
  assert.equal(d.final.claims[0].verdict, "contradicted");
});

test("agents: the Auditor really checks the Judge's wording", () => {
  assert.deepEqual(wordingProblems("supported", "Word coverage 100%. This is not proof the claim is true."), []);
  assert.match(wordingProblems("supported", "The claim is correct.").join(), /true or false/);
  assert.match(wordingProblems("supported", "Looks fine.").join(), /not proof/);
  assert.match(wordingProblems("unsupported", "It is wrong.").join(), /no evidence found/);
  // and the shipped verdicts all pass that audit
  for (const f of files) for (const q of debate(policy, read(`${f}.txt`)).ledger.filter((x) => x.asker === "Auditor" && /wording/.test(x.question))) assert.equal(q.status, "ok");
});

test("agents: text log lists the final answer, every round and every question", () => {
  const d = debate(policy, read("03-in-between.txt"));
  const text = formatLog(d);
  assert.match(text, /FINAL ANSWER/);
  assert.match(text, /QUESTIONS ASKED AND REASONS GIVEN \(\d+\)/);
  for (const q of d.ledger) assert.ok(text.includes(q.question), q.question);
  assert.match(text, /rule-based roles, not AI models/);
});

test("agents: six named agents, each with a job and a reason", () => {
  assert.deepEqual(AGENTS.map((a) => a.name), ["Splitter", "Advocate", "Rival", "Skeptic", "Judge", "Auditor"]);
  for (const a of AGENTS) assert.ok(a.job && a.why);
});

test("agents: empty answer and empty reference are handled", () => {
  assert.equal(debate(policy, "").final.overall, "empty");
  assert.equal(debate("", "Items can be returned.").final.warnings.length, 1);
});
