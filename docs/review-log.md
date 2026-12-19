# Review log

How the build was challenged before it was called done. Three independent reviewer agents ran the role
prompts in `prompts/other-agent-prompts.md` against the first working version. They were read-only. I (the
Builder) answered each finding: fix, or document with a reason. Reproductions are tests in `test/`.

## Step 0: my own check of the first run (Builder)

| Observed | Action |
| --- | --- |
| "Sale items can be returned within 14 days" came back `partial`: the Finder picked a clause that ignored the word "sale" | Added the anchor-clause step: if the claim's rarest document word is missing from the best clause, use the clause that has it |
| A stem was shown to the user ("goe"); quantities printed as "7 day" | Keep surface words for messages |
| "Off topic" used a fuzzy 20% cut-off | Made it structural: no shared content word at all |
| The omitted-facts list was noisy for an unrelated answer | Only reported when the answer is on topic |
| A weak nearest clause was printed as "evidence" | Split into `evidence` (backs or rebuts) and `closest` (does not back it) |

## Evidence reviewer: about 90 adversarial answers

| Finding | Verdict | Action |
| --- | --- | --- |
| "free for orders **under** $50" was `supported` | Dangerous miss | Fixed: direction-word check (over/under, full/partial, before/after, more/less, include/exclude, within/after). Test added |
| "**partial** refund" was `supported` | Dangerous miss | Fixed by the same check. Test added |
| "Return shipping is free" matched the wrong clause and was `supported` | Dangerous miss | Fixed: key-word check plus anchor clause. Now `partial`, citing the return-shipping clause |
| "Basic plan includes API access" vs "All plans **except** Basic" was `supported` | Dangerous miss | Fixed: dropped-exception check (except / unless / only). Test added |
| "after **you** ship" vs "after **we** receive" is `supported` | Dangerous miss | **Not fixed, documented.** A pronoun rule would fire on harmless wording. Pinned by a test so nobody takes it for a feature |
| "cannot be returned after 14 days" was `contradicted` citing the wrong clause | False alarm | Fixed: the negation flip and the direction flip cancel, so the result is `partial`; clause choice fixed |
| "5 to 7 calendar days" was `unsupported` | False alarm | Fixed: calendar vs business is compared in the number check, and those words no longer lower the match. Ties now go to the clause containing the claim's numbers |
| Two claims joined by "and" were judged as one | Fixed for long clauses and ", and"; lists such as "unused and in packaging" are not split |
| Paraphrase, "within a fortnight", "three months" vs 90 days | **Not fixed, documented.** Needs meaning, not words. This is the "one thing I'd change" |
| "the Skeptic found no problem" overclaims | Fixed: reason now says the checks did not flag it and that this is not proof |

## Simplicity reviewer

| Finding | Action |
| --- | --- |
| No README, and a code comment pointed to one | Written |
| CLI printed a raw stack trace for a bad path | Fixed: `cannot read "<path>"`, exit 2. Test added |
| `render` exported from a file that runs the CLI on import | Un-exported |
| Constant trace lines ("treated as one claim", bare verdict) added noise | Splitter line now says "claim i of n"; Judge line carries the reason |
| Nested ternary for `overall` | Replaced by if / else |
| Role names read like agents | Header, README and `STAGES` now say they are plain functions |
| Rival-clause swap is the hardest part to explain | **Kept** and generalized into the anchor-clause step. It is needed for the contradiction examples, and the comment names the case |
| Page fails silently if the examples cannot be fetched | Fixed: a message with the fix |
| Skipped: unused exports (`normalise`, `stem`, `quantities`) | Left as is. They are harmless and handy for tests |

## Test reviewer: clean-copy run

| Finding | Action |
| --- | --- |
| `npm test` 12/12 and `npm run demo` pass from a clean copy; CRLF, curly quotes and an en dash behave identically; 20,000 words in about 0.08 s | None needed |
| No test for the CLI | Added `test/cli.test.js` (exit codes, `--json`, `--trace`, bad path, usage, `--demo`, run from another directory) |
| Empty reference gave confident "unsupported" verdicts | Fixed: a warning in the result, CLI and page. Test added |
| `--json` ignored `--trace` | Fixed: trace only with `--trace` |
| `node --test <dir>` fails on Node 22 | `npm test` uses `node --test` with no argument. README says to use `npm test` |

## Labelled evaluation (after the review round)

Written to answer "did you check your own work?" with a number. 55 hand-labelled answers over three policies,
labels fixed before the first run. First run: 33 of 58 claims exactly right (57%), 31 of 32 wrong claims
flagged, 14 of 26 correct claims trusted. Only one dangerous miss (the pronoun swap), 12 false alarms. Two plain
bugs surfaced (r02, s03). **Not fixed**: I did not tune on this set, so the held-out policy stays honest.
Details and the fix order are in the README.

## Still open (said plainly)

Paraphrase, pronoun swaps, unit conversion, modality, multi-clause claims. See "Where it gets it wrong" in the README.
