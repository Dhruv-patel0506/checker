# Claim checker: does the document back the answer?

A support team's AI assistant answers customers from a policy document. Sometimes it adds things the
policy never says, in the same confident tone. This tool takes a **reference document** and an **AI
answer** and reports, claim by claim, what the document supports and what it doesn't.

No API, no model calls, no dependencies. Deterministic: the same input always gives the same output.

## Run it (one command)

```bash
npm run demo     # runs all example cases and prints verdicts, evidence and reasons
npm test         # 30 tests (Node 18+; nothing to install)
npm run eval     # scores the checker against 55 hand-labelled answers
```

Check your own files:

```bash
node src/cli.js examples/policy.txt examples/03-in-between.txt            # readable report
node src/cli.js examples/policy.txt examples/03-in-between.txt --json     # machine-readable
node src/cli.js examples/policy.txt examples/03-in-between.txt --trace    # show every step
```

Web page (same code, runs in the browser): open the Vercel URL, or locally `npx serve .`
(it must be served over http, not opened as a file).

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

55 answers over three policies, **labelled by hand before the checker was run on them** (`eval/labelled.json`).
Labels are never edited to fit the output. Two of the policies were used while building; the third (`trial`) was
not looked at until the first run. After seeing its results I made no changes to the checker.

| Measure | Result |
| --- | --- |
| Exact verdict matches a human label (5 labels, strict) | 33 of 58 claims (57%). Dev policies 19/36, held-out policy 14/22 |
| Claims that should be flagged and were (not marked `supported`) | 31 of 32 |
| Claims that are fine and were trusted (`supported`) | 14 of 26 |

Read this as: **it is cautious.** It missed one wrong claim (the "you ship / we receive" role swap), but it sends
12 correct claims to human review that did not need it. Numbers, direction words and off-topic claims were
right every time (10/10, 2/2, 2/2); paraphrase and "contradiction in different words" were weak.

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

- **Paraphrase and synonyms.** "Your refund goes back to the original payment method" is only `partial`
  (example 06). "Within a fortnight", "two weeks", "send it back" are not understood.
- **Role and pronoun swaps.** "after **you** ship the item" vs "after **we** receive it" is marked `supported`.
  Pronouns are ignored, and a rule for them would fire on harmless wording. Pinned in a test.
- **Units and conversions.** 2 weeks vs 14 days, months vs days are not converted.
- **Modality.** "must" vs "may" is not compared.
- **Claims that combine two clauses**, or need reasoning, are judged against one clause only.
- **The opposite-word list is small** (over/under, full/partial, before/after, more/less, include/exclude, within/after).
  Any other antonym slips through.
- **Ties** between equally good clauses go to the one containing the claim's numbers, otherwise the first.
- **Sentence splitting is simple.** Abbreviations such as "e.g." can split a claim.
- **Tuning risk.** I wrote the examples and the checker together, and the reviewer round found problems I
  hadn't seen. The labelled set above is the check on that: 57% strict, 78% on the trust decision. Treat verdicts
  as a triage aid for a human, not a ruling.

## One thing I'd change

Replace word overlap with an entailment model (natural language inference), which judges whether a clause
*implies* a claim. It would fix paraphrase, pronoun swaps and most antonyms in one step. I didn't use one
because the brief asked for no paid API and one command, and a local model would add a large download and
non-deterministic tests. The pipeline would stay the same: only the Finder and Skeptic would be swapped.

## Layout

```
src/checker.js   the checker (pure functions, shared by CLI, tests and page)
src/cli.js       command line
index.html       static page (Vercel serves the repo root)
examples/        policy.txt and the answer cases
test/            checker, CLI and eval tests (node:test)
eval/            55 hand-labelled answers, 3 policies, and the scorer (npm run eval)
skills/ grills/ prompts/   the working method used to build and review this
docs/review-log.md         challenges raised by reviewers and what was done
```
