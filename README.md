# Claim checker: does the document back the answer?

A support team's AI assistant answers customers from a policy document. Sometimes it adds things the
policy never says, in the same confident tone. This tool takes a **reference document** and an **AI
answer** and reports, claim by claim, what the document supports and what it doesn't.

No API, no model calls, no dependencies. Deterministic: the same input always gives the same output.

## Run it (one command)

```bash
npm run demo     # runs all example cases and prints verdicts, evidence and reasons
npm test         # 70 tests (Node 18+; nothing to install)
npm run agents   # agent discussion for one example: who asked what, and the reasons given
npm run eval     # scores the checker against 116 hand-labelled answers
npm run eval:nli # same, with the optional NLI model as a second opinion (needs the model, see below)
```

Check your own files:

```bash
node src/cli.js examples/policy.txt examples/03-in-between.txt            # readable report
node src/cli.js examples/policy.txt examples/03-in-between.txt --json     # machine-readable
node src/cli.js examples/policy.txt examples/03-in-between.txt --trace    # show every step
```

Agent discussion for your own files, as a readable log or as JSON:

```bash
node src/cli.js examples/policy.txt examples/03-in-between.txt --agents
node src/cli.js examples/policy.txt examples/03-in-between.txt --agents --json
```

Web page (same code, runs in the browser): open the Vercel URL, or locally `npx serve .`
(it must be served over http, not opened as a file). One entry (a reference document and an answer), one
**Evaluate** button, then the final answer, the agent discussion, a table of every question and reason, and
buttons to copy or download the log.

## The agent discussion

Six agents question each other, claim by claim (`src/agents.js`):

| Agent | Does | Asks / is asked | Why it exists |
| --- | --- | --- | --- |
| Splitter | Cuts the answer into claims | | A verdict only makes sense for one claim |
| Advocate | Proposes the clause that best backs the claim and argues for it | Is questioned by Rival and Skeptic | A verdict needs a quoted clause |
| Rival | Asks whether another clause fits better | Asks the Advocate 1 question | The best word overlap can be the wrong clause |
| Skeptic | Cross-examines the Advocate | Asks 7 yes/no questions: numbers, yes/no, direction words, who acts (we or you), dropped conditions, strong words, key word | Confident-wrong answers change one detail |
| Judge | Gives the verdict from those answers | Is questioned by the Auditor | One place decides, and it gives a reason |
| Auditor | Cross-examines the Judge | Asks 3 questions: is a clause cited, is the wording honest, what would change the verdict | Stops the checker sounding surer than its evidence |

**These are rule-based roles, not AI models.** There is no API, no network call and no randomness. Every
question is a real check the checker runs, every answer is the computed result, and the verdict is derived
from those answers, so removing a question can change the outcome. A weak match (under 40% word coverage) is
not cross-examined, and the log says why it was skipped. A test checks that the discussion and the plain
checker never disagree, and the Auditor's wording check is real code (it once flagged the careful phrase
"not proof the claim is true", which is how a bug in it was found).

The log records, per question: claim number, round, who asked, who answered, the question, the reason given
and a status (OK, Not fully, No, Changed, Info).

## What it tells you

For every claim in the answer: a **verdict**, the **evidence** clause quoted from the document, and a
**reason**.

| Verdict | Meaning |
| --- | --- |
| `supported` | Words match a clause and none of the checks raised a flag. Not proof the claim is true. |
| `partial` | Some of it is backed, but a detail isn't (a range instead of one number, a dropped condition, a strong word like "always"). |
| `unsupported` | No evidence found in the document. This is **not** proof the claim is false. |
| `contradicted` | A clause says something different: another number, the opposite negation, an opposite word (over/under, full/partial). |
| `off_topic` | Shares no content word with the document. |

Also reported (informational): document limits and conditions the answer never relies on.

## The three required cases (`examples/`)

Reference: `policy.txt`, a short returns policy.

| File | What it is | Result |
| --- | --- | --- |
| `01-supported.txt` | Three claims, all in the policy | 3 supported |
| `02-unsupported.txt` | "Free lifetime repairs", "10% loyalty discount": invented | 2 unsupported |
| `03-in-between.txt` | One right claim, "within 7 days" (policy says 5 to 7), and an invented free label | supported, partial, unsupported |

Stretch cases: `04-contradicted.txt`, `05-off-topic.txt`, and `06-paraphrase-known-miss.txt`, a correct
answer in different words that the checker gets only half right, kept on purpose.

## How it works, and why each step exists

Four stages in `src/checker.js`. They are **plain functions, not LLMs or agents**; the role names only
label what each one is for. Each writes a one-line note per claim (`--trace`), so every verdict can be audited.

The same pipeline, as plain stages:

| Stage | What it does | Why it exists |
| --- | --- | --- |
| Splitter | Cuts the answer into sentence and clause claims | A verdict only makes sense for one claim at a time |
| Finder | Picks the document clause sharing the most rarity-weighted words with the claim | A verdict needs quoted evidence. Rare words weigh more, so "sale" matters more than "items" |
| Skeptic | Tries to break the match: numbers, negation, direction words, dropped exceptions, strong words, missing key word | Confident-wrong answers reuse the document's words and change one detail. Word overlap alone cannot see that |
| Judge | Combines it into one verdict and words it carefully | Says "no evidence found", never "false", and never "proven" |

Other decisions: pure JavaScript with no dependencies so it runs with one command, in the browser and on
Vercel unchanged; "off topic" is structural (zero shared words) because a numeric cut-off would be a guess; the thresholds
(75% for supported, 40% for partial) are judgement calls, not fitted values.

## How it was checked

The build used the role prompts in `prompts/` and the gates in `grills/`. After the first working version, three
separate reviewer agents (Evidence, Simplicity, Test) tried to break it, about 90 adversarial answers in
all. What they found, and what was fixed or left alone, is in [`docs/review-log.md`](docs/review-log.md).

## How well does it work? (`npm run eval`)

116 answers over seven policies, **labelled by hand before the checker was run on them** (`eval/labelled.json`).
Labels are never edited to fit the output. Two policies were used while building. The others (`trial`; `refund_v24`,
three hard samples from the project owner; `warranty`, a fresh set written before the paraphrase work) were first
scored unseen. They have since guided fixes, so they are now partly "seen": the splitter fixes are in
[`docs/user-samples-findings.md`](docs/user-samples-findings.md) and the paraphrase work, with before/after
numbers on the fresh set, is in [`docs/paraphrase-work.md`](docs/paraphrase-work.md).

| Measure | Result |
| --- | --- |
| Measure (132 claims) | Rules only (default) | Rules + NLI model (optional) |
| --- | --- | --- |
| Exact verdict matches a human label (5 labels, strict) | 69 (52%) | 94 (71%) |
| Claims that should be flagged and were (not marked `supported`) | 66 of 67 | 66 of 67 |
| Claims that are fine and were trusted (`supported`) | 31 of 63 | 44 of 63 |
| Wrong claim marked `supported` | 1 (b25) | 1 (b25) |

The optional NLI layer is described [below](#optional-nli-layer-local-model-no-api). Its gain is real but must be
read with care: see `docs/nli-layer.md`, which also gives the numbers on a policy written before the model was run.

Read this as: **it is cautious.** It marked one wrong claim as supported (b25, a swap the policy does not name a
side for), and the rules alone send 32 correct claims to human review that did not need it. On the owner's three hard samples it trusted one of the six claims that deserved it. Changed numbers
are caught 15 of 15 times; paraphrase and "contradiction in different words" are still weak.

Why it flags correct claims (all in `eval/run.js` output, with the reason for each):
- A harmless word is missing from the clause ("fee", "extra", "each", "ship", "go back"): the paraphrase limit.
- The key-word rule is too eager: "Returned items must be unused" is `partial` because "returned" is in another clause.
- Dropped "only" / "unless" / "except" and strong words like "every" cap a consistent claim at `partial`.
- Two plain bugs I found and did not fix: "14 days **after** delivery" is matched to the refund clause and called
  `contradicted` (r02), and a clause containing "will **not** be charged" makes "you can cancel at any time" look
  negated (s03), because the splitter keeps "and you will not be charged again" in one piece.

What I'd fix first, in order: stop treating `after` / `within` as ordinary overlap words (r02), scope negation to
the part of the clause the claim is about (s03), and require the key-word rule to fire only when the missing word
is rarer than the words it did match (r03, t03).

The miss list is frozen in a test, so the numbers cannot drift silently when the checker changes.

## Where it gets it wrong

These are real, tested or reproduced, and mostly inherent to matching words instead of meaning.

- **Paraphrase and synonyms.** A short list of near-exact equivalents is built in (money back = refund, postage =
  shipping, "card or account" = payment method, years written as months). Anything else is not understood:
  "Your refund goes back to the original payment method" is only `partial` (example 06), and on the fresh warranty
  set the list did not help the paraphrases it does not cover. See `docs/paraphrase-work.md`.
- **Role swaps are flagged, not resolved.** "after **you** mail the item" vs "after **we** receive it" used to be
  `supported`. A "who acts" check now compares the side doing the action (you / customers vs we / the company) and
  marks a clash `partial` ("who does the action may be swapped"). It is never `contradicted`, because the checker
  cannot tell a swap from a harmless rewording. It only fires when the cited clause names a side and the answer
  names a different one and shares none, so "we refund you" is not flagged. It does not fire when the clause names
  neither side ("received" with no "we"), or when the clause names both sides and the answer names one of them.
- **One swapped word in a long claim is tolerated.** "free **return** label" vs "free **replacement** label" is
  `supported` against a one-sentence policy: 83% word match clears the 75% bar. Inside a longer policy it is caught
  only by the key-word rule.
- **Units and conversions.** Years become months. Weeks and hours are not converted: "two weeks" vs "10 business
  days" is the same length, but a numeric conversion cannot tell business days from calendar days.
- **Modality.** "must" vs "may" is not compared.
- **Claims that combine two clauses**, or need reasoning, are judged against one clause only.
- **The opposite-word list is small** (over/under, full/partial, before/after, more/less, include/exclude, within/after).
  Any other antonym slips through.
- **Ties** between equally good clauses go to the one containing the claim's numbers, otherwise the first.
- **Sentence splitting is simple.** Abbreviations such as "e.g." can split a claim.
- **Tuning risk.** I wrote the examples and the checker together, and the reviewer round found problems I
  hadn't seen. The labelled set above is the check on that: 57% strict, 78% on the trust decision. Treat verdicts
  as a triage aid for a human, not a ruling.

## Optional NLI layer (local model, no API)

Word overlap cannot read paraphrase. The optional layer adds a small local entailment model
(`Xenova/nli-deberta-v3-xsmall`, about 90 MB, CPU, roughly 15 ms per claim and clause) as a **second opinion**.
The default stays rules only: nothing to install, deterministic, and every test passes without the model.

- **First run:** the answer comes back at once from the rule-based checks. A detached background job installs the
  runtime into `.cache/nli/` and downloads the model; the run prints one line to stderr saying so.
  Nothing outside `.cache/` (git-ignored) is touched. `npm run nli:setup` runs the same job by hand.
- **Later runs:** the model loads from disk with no network and refines the verdicts. `--nli=off` or `CHECKER_NLI=off` skips it.
- **The model cannot override the guards.** To upgrade a claim to `supported` it needs entailment of at least 85% on a
  clause, and the number, yes/no, direction, who-acts, exception and strong-word guards are re-run on that clause.
  Contradiction is believed only on the clause the rules found on topic (a small model calls unrelated sentences
  "contradiction"). A disagreement that nothing settles becomes `partial` (needs review), never `supported`.
- **Optional judge for disagreements only** (`src/arbiter.js`): `CHECKER_ARBITER=local_ollama` (a small local model) or
  `cloud_ollama` (needs `OLLAMA_API_KEY` in the environment; never stored). Its ruling counts only if it quotes the
  clause, at most 6 calls per run. Off by default and **not tested against a live model** (tests use a local mock server).

**On the web page** the same model runs in your browser (WebAssembly, no server, no key). The first Evaluate shows the
rule-based answer at once and starts the download in the background (about 96 MB: the runtime from jsdelivr, the weights
from huggingface.co, then cached by the browser); when the model is ready the page re-reads the claims and redraws the
result with an NLI line per claim and a fifth round, "NLI second opinion", in the agent discussion. Your text is never
uploaded. Tick the box off to stay rules-only. If the download fails, the rules-only answer stays and the page says so.

**The agent log** now records, for every question, who asked, who answered, which clause ids (`s1`, `s2`, ...) were
looked at and the reason. `--agents` includes the NLI round when the model is ready. `--review=case_a` (or the page's
"Download review JSON" button) writes the answer-key shape: `case_id`, `overall_verdict`, `summary`,
`omitted_required_facts`, and per claim `claim_id`, `claim_text`, `final_verdict`, `confidence`, `route` (`fast_path` or
`debate_loop`) and a `decision_log` of `{speaker, question, evidence_spans, reason}` where the speakers are
`guard_agent`, `nli_agent`, `defender_agent`, `prosecutor_agent`, `arbiter_agent`. `--full` (or the second button) adds the
policy spans, why each confidence and route came out as they did, and every question asked. Real outputs for the three support-policy cases are in `examples/output/`
(see `docs/support-cases.md`).

## How it was built (which AI did what)

Three AI tools were used, each for a different job. This is who contributed what, as I understand it; I did not see
how the first two produced their material, only what they handed over.

| Stage | Tool | What it did |
| --- | --- | --- |
| Working method | ChatGPT | Created the `skills/`, `grills/` and `prompts/` folders: the method and the questions used to challenge the design |
| How to solve it | Gemini | The idea and insights: check numbers and rules first, add a local entailment (NLI) model for meaning, and have agents cross-question each other with a decision log per claim |
| Model and harness design | Gemini | The layered design settled before deploying to Vercel: rules, a small local NLI model sized for a 6 GB GPU, and an optional Ollama judge for disagreements only |
| Test material | Gemini | The three sample cases (A, B, C) and the expected answer key (`examples/07` to `09`, `docs/support-cases.md`) |
| Design and code | Claude Code | Everything else in this repo: the checker, agents and their log, NLI layer and background download, review JSON, web page, tests, and the labelled evaluation set and scorer |
| Review | Claude Code | Reviewer agents (Evidence, Simplicity, Test) attacked the first version; findings are in `docs/review-log.md` |
| Measuring | Claude Code | Each change was run on the hand-labelled set and kept only if it helped; the ones that did not are written up in `docs/paraphrase-work.md` and `docs/support-cases.md` |
| Deployment | Claude Code | Deployed the static page to Vercel and made it public |

Grok was considered as an outside reviewer and rejected as a dependency (it needs an API key and is not
deterministic), so it is not part of the project. The agents inside the checker are rule-based roles, not AI models;
the only trained model is the optional small NLI model.

Rules I held the work to: labels are written by hand before the checker runs and never edited to fit its output, and every
number reported here includes the cases it still gets wrong.

## One thing I'd change

Make the entailment model the default and the word-overlap rules the guard rails around it. The NLI layer above shows
that moves exact matches from 54% to 72% on the same claims, but a 90 MB download is a lot to ask of a one-command
take-home and its results depend on the model version, so it is opt-in. The pipeline is already arranged that way:
the rules still run first, the model refines, and the guards have the last word.

## Layout

```
src/checker.js   the checker (pure functions, shared by CLI, tests and page)
src/agents.js    the six-agent discussion, question log and text log (pure, runs in the browser too)
src/refine.js    the NLI second opinion itself (pure; runs in Node and the browser)
src/nli.js       Node side: background model download plan, loading the cached model
src/nli-browser.js   browser side: loads the same model with WebAssembly
src/report.js    the review JSON (per claim: verdict, confidence, route, decision log)
src/nli-setup.js background job that installs the runtime and downloads the model into .cache/nli
src/arbiter.js   optional model judge for disagreements (heuristic / local_ollama / cloud_ollama)
src/cli.js       command line
index.html       static page (Vercel serves the repo root)
examples/        policy.txt and the answer cases
test/            checker, CLI and eval tests (node:test)
eval/            116 hand-labelled answers, 7 policies, and the scorer (npm run eval)
skills/ grills/ prompts/   the working method used to build and review this
docs/review-log.md         challenges raised by reviewers and what was done
docs/user-samples-findings.md   problems found by three hard samples, with causes and measured fixes
```
