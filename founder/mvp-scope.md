<!-- /founder:mvp-scope · 2026-12-19 · input: Evaluate the claim-checker project against its checkpoints and the take-home brief (core vs stretch). Show where we are lacking. -->

# Claim checker: scope and checkpoint evaluation

Assumption: the "users" are the take-home reviewers, and the product is the claim checker plus its repo.
Assumption: "founder" here is Dhruv, who must submit a public repo, runnable with one command, hosted on Vercel.
Assumption: the evidence below comes from this session: a fresh clone of origin/main (27 of 27 tests pass, demo exits 0, no secrets found by a keyword scan), and three reviewer agents that ran about 90 adversarial answers.

## 1. Feature triage

| Feature | Category | Reasoning |
| --- | --- | --- |
| Function/CLI: reference + answer in, verdict per claim out | Must have | This is the brief's core. Remove it and there is no product |
| Evidence quote and reason per verdict | Must have | A verdict nobody can audit is the confident-wrong problem again |
| Three self-written cases (supported, unsupported, in between) | Must have | Named in the brief |
| Tests that run the cases | Must have | Named in the brief, and it is the "did you check your own work" proof |
| One-command run | Must have | Graders run it first |
| Number, negation and direction checks | Should have | Without them, the most dangerous answers (one changed word) pass as supported |
| Contradicted and off-topic verdicts | Should have | Stretch in the brief, and they fall out of the same code |
| Omitted facts list | Should have | Stretch in the brief. Noisy, so it is labelled informational |
| "Where it gets it wrong" note and "one thing I'd change" | Should have | Graders read for both |
| Vercel page | Should have | You asked for hosting. The CLI already satisfies the brief |
| Labelled evaluation set with an accuracy number | Should have | Built: 55 answers, `npm run eval`. First run 57% strict, 78% on the trust decision |
| Entailment model | Won't have | Needs a download, breaks determinism and the one-command rule |
| Synonyms, unit conversion, pronoun roles | Won't have | Each is a rabbit hole. Document, don't fix |
| API endpoint, accounts, database, history | Won't have | No reader benefits |
| Highlighting claims inside the original text | Won't have | Nice to look at, adds no verdict |
| Multi-clause reasoning | Won't have | Needs meaning, not words |

## 2. MVP definition

A reviewer can run one command and see, for a reference document and an AI answer, each claim marked supported, partial, unsupported, contradicted or off topic, with the evidence quoted and the reason, in under 2 minutes.

Features that make this possible (6): claim splitter, evidence finder, skeptic checks, judge wording, example cases with tests, README with limits.

## 3. Reviewer flow

```
Step 1: Reviewer opens the repo (or the Vercel link)
Step 2: Reviewer runs `npm test` / `npm run demo`
Step 3: Reviewer reads three verdicts with quoted evidence
Step 4: Reviewer reads "Where it gets it wrong" and "One thing I'd change"
```

Four steps, each under 60 seconds. That meets the limit.

## 4. Technical scope

- **Build vs. buy:** build everything. No auth, payments or email. No model API, by the brief.
- **Stack:** plain JavaScript, no dependencies, Node's built-in test runner, one static HTML page.
- **Build time (solo, done):** core and examples about 40 min, tests 15, page 15, review round and fixes about 45, README 15. Over the brief's "about an hour", mostly because of the review round.
- **Hosting:** Vercel, static files only, no functions. Not checked: the current Hobby plan limits. Estimate: the site is about 13 small files, so size and traffic limits are not a realistic risk.

## 5. What we're not building, and why

| Feature | Why it feels important | Why it can wait | Revisit when |
| --- | --- | --- | --- |
| Entailment (NLI) model | Fixes paraphrase and pronoun swaps in one step | Breaks one-command, no-API and deterministic tests | Someone allows a model download or an API |
| Synonym and unit tables | "within a fortnight" is a common phrasing | Each table is endless and a bad table hides errors | The checker is used on real support logs and the top 10 misses are counted |
| Pronoun and role checks | "you ship" vs "we receive" is a real miss | Fires on harmless wording | A labelled set shows it catches more than it breaks |
| Hosted API and accounts | Looks like a real product | No reader runs it | A support team wants to call it from their tool |
| Claim highlighting in a document view | Nice demo | Adds no new verdict | After the verdicts themselves are trusted |

## 6. Checkpoint evaluation: where we are lacking

Gates are from `grills/normal-build-grill.md`.

| Gate | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Small 1: contract written and testable | Pass | README verdict table, `checkAnswer` returns a fixed shape, tests assert it | No input/output schema block. Add 5 lines to the README |
| Small 2: one authentic example works | Pass | `01-supported` passes in the CLI and in tests | The examples were written together with the checker, so they flatter it |
| Small 3: one edge case fails or recovers honestly | Pass | Empty reference warns, bad file path gives a clean error, "unsupported" says "no evidence found" | None |
| Small 4: documented command works from a clean state | Pass, re-checked | Fresh clone of origin/main: 27 of 27 pass, demo exit 0 | The reviewers' first clean run was before the final fixes. The fresh clone above covers it |
| Big: a new reader can run, inspect, critique in 5 minutes | Partial | README, demo output and review log exist | The Vercel URL was not opened from outside, and project sign-in protection is on, so strangers hit a login wall. See "Hosting" below |

Where we are lacking, ranked by risk:

1. **Hosting is not usable yet.** The deploy is READY, but Vercel sign-in protection is on, so a grader without your account cannot open it. I also could not open the live URL from this session because the network policy blocks the host. Until that is fixed, nobody has seen the live page.
2. **Accuracy is measured now, and it is modest.** `npm run eval`: 33 of 58 claims exactly right (57%), 31 of 32 wrong claims flagged, 14 of 26 correct claims trusted. One dangerous miss, 12 false alarms, two plain bugs (r02, s03) left unfixed on purpose so the held-out policy stays honest.
3. **The brief says "Use Codex to build it."** The first step (skills, grills, prompts) was done in Codex, but the code was built and reviewed in Claude Code. Say so in the submission note, or the grader may read it as a miss.
4. **One dangerous miss is open.** A role swap ("you ship" vs "we receive") is marked supported. It is documented and pinned by a test, which is honest, but it is the kind of miss the task is about.
5. **Tuning risk.** The 75% and 40% thresholds were chosen by judgement on cases I wrote. The reviewers found problems I had not, so expect more.
6. **Over the time box.** The brief says about an hour. Say where the time went (the review round) and that the core was done earlier.

What can stay broken or ugly: mobile layout of the page, the omitted-facts list being noisy, the paraphrase miss.

## 7. Launch criteria

Must work:
- [x] `npm test` passes from a fresh clone (27 of 27)
- [x] `npm run demo` prints all cases with evidence and reasons
- [x] Three required cases behave as labelled
- [x] No secrets in the repo (keyword scan clean, repo is public)
- [x] README has run command, limitations and one thing I'd change
- [ ] Vercel link opens without a login
- [ ] Live page verified from a clean browser
- [x] A labelled set with an accuracy number (57% strict, 78% trust decision)

Test with the first 10 reviewers: can they say, in one sentence, why claim 2 of example 03 is only "partial"?
