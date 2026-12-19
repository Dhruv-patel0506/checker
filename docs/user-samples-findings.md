# Findings from three hard samples (supplied by the project owner)

Three realistic answers against one refund policy (v2.4): one grounded, one hallucinated, one half-grounded.
They were added to `eval/labelled.json` as ids `u1`, `u2`, `u3`, a policy the checker had never seen.
Labels were written by hand before the first run. The first run changed nothing in the checker. The two splitter
fixes (problems 3 and 4) were applied afterwards, after being measured in a scratch copy; the other problems are
open until the paraphrase round (problems 1, 2 and 6 are now partly fixed; see `docs/paraphrase-work.md`). Because the owner's samples guided these fixes, they are no longer fully unseen.

## Result

| Sample | Should be | Checker said |
| --- | --- | --- |
| 1. Supported (paraphrased) | 4 supported claims | 3 claims, **all unsupported** (21 to 26% word match) |
| 2. Unsupported (hallucinated) | 2 invented, 4 contradicted | 4 claims: unsupported, contradicted, unsupported, **partial** |
| 3. In between | supported, partial, supported, unsupported | partial, partial, partial, unsupported |

**Safe but unhelpful.** Nothing wrong was marked supported (0 dangerous mistakes on these samples), but none of
the six claims that deserved trust was trusted. In the earlier 55 answers the same pattern held: 33 of 34
wrong claims flagged, 14 of 28 correct claims trusted.

## Problems found, with root causes

| # | Problem | Evidence | Verified fix? |
| --- | --- | --- | --- |
| 1 | **Paraphrase defeats it.** "dead on arrival", "sent back", "postage", "money back", "card or account", "a year" do not match "defective", "returned", "shipping", "refund", "payment method", "12 months". Sample 1 scores 21 to 26% | u1, all claims | **PARTLY FIXED** (see `docs/paraphrase-work.md`). A short list of equivalents (money back, postage, card or account, warehouse checks, dead on arrival) and years as months let one more u1 claim be trusted (0 of 6 to 1 of 6 owner-sample claims). Words outside the list are still missed, and u1 claims 1 to 3 are `partial` (41%), not trusted |
| 2 | **Exact numbers are ignored when the words differ.** "30 days" and "5 to 7 business days" match the policy exactly, but the number check only runs once word coverage reaches 40% | u1 claims 2 and 4 | **PARTLY FIXED.** An exact number-and-unit match now counts as evidence (only when a content word is also shared). A changed number is never used against the claim at this stage. Still gated at 40% coverage for the contradiction check |
| 3 | **The reference was split on "and" inside a noun phrase.** "Final-sale items **and** digital licenses are non-refundable unless defective" became the clauses "Final-sale items" and "digital licenses are...". The evidence for "final-sale goods are non-refundable" was the stub "Final-sale items", so the sample-3 verdict (partial) was right only by accident | u3 claim 2 | **FIXED.** The reference is no longer split on "and". Sample 3 claim 2 now gets the right reason (the dropped "unless defective"), and 2 earlier misses (t03, t04) are fixed with no new dangerous mistake |
| 4 | **Claim extraction merges claims.** An em dash and ", so" are not split points, so "within 7 days—no photos needed" hides a contradiction, and "waive inspection for VIP members so refunds clear in 24 hours" joins an invented perk to a payout time | u2 claims 3 and 4 | **FIXED for the em dash and ", so"**: "no photos needed" is now its own `contradicted` claim. **Still open:** "so" with no comma ("VIP members so refunds clear in 24 hours") is not split, because a bare "so" is too ambiguous to split safely, so sample 2 is still one claim short of my labels. **Fragile:** "no photos needed" is caught only because it matches the photos clause at just over the 40% word-coverage gate; against a one-sentence reference it scores 39% and is missed |
| 5 | **The "cannot confirm" key-word rule fires on harmless words** ("standard", "require", "days") and **pre-empts a contradiction found in the right clause**. "call support within 7 days, no photos needed" was `partial` because "days" is elsewhere in the document, though the clause (photos within 48 hours) was the right one | u2 claim 4, u3 claims 1 and 3 | **No.** Letting a strong match (75%+) override the rule changed nothing here, because these claims score below 75% |
| 6 | **Units are not converted** ("a year" vs "12 months", "7 days" vs "48 hours"). Years and weeks are easy; hours vs days is not done | u1 claim 1, u2 claim 4 | Years are now converted to months. Weeks were tried and **removed**: "two weeks" vs "10 business days" became a false contradiction. Hours vs days still not done |
| 7 | **A number contradiction is hidden behind the word-coverage gate.** "60 days from the order date" vs "30 calendar days of delivery" came back "no evidence found" (12% word match), not `contradicted` | u2 claim 1 | Not tried: running the number check on a weak match risks false contradictions against unrelated clauses |
| 8 | **A claim that merges two clauses is judged against one.** Sample 3, claim 1 combines the 30-day window with the payment method and inspection | u3 claim 1 | Not fixed (documented limit) |
| 9 | **The "document facts the answer never relies on" list is noisy**: it listed 5 or 6 of the policy's 6 clauses for samples 2 and 3, and the title is glued to the first sentence ("Refund & Replacement Policy (v2.4): Customers may...") | u2, u3 | Not fixed |

Also worth knowing: the "supported" sample is not perfectly clean. It says "free **return** label", the policy
says "free **replacement** label", and "unopened" is not the same as "unused and in original packaging". A strict
human reader might mark those down, so even the labels for this sample are a judgement call.

## What the scratch experiment showed

| Candidate fix | Effect on the earlier 55 answers | Effect on the three samples |
| --- | --- | --- |
| Do not split the reference on "and" | 33 to 35 of 58 exact, dangerous mistakes still 1 | Correct reason for sample 3, claim 2 |
| Also split answers on an em dash and ", so" | no change | "no photos needed" now caught; more claims than my labels, so the scorer counts claim-count mismatches |
| Strong match overrides the key-word rule | no change | no change |
| Convert years and weeks | no change | no change |

Fixes 3 and 4 were small and safe, and are now applied. Problems 1, 2, 5 and 7 are the ones that decide whether the checker can trust a
correct, reworded answer, and they need design decisions, not one-line patches.

## Suggested order

1. ~~Problem 3 (reference splitting)~~ done.
2. ~~Problem 4 (em dash and ", so" in the answer splitter)~~ done, except a bare "so".
3. Problem 5: replace the all-or-nothing key-word cap with one that cannot hide a contradiction found in a
   well-matched clause.
4. Problem 2: let an exact number-and-unit match raise confidence, so a reworded answer with matching numbers
   is at least `partial`.
5. Problem 1: decide between a small domain synonym list (cheap, never complete, risks fitting these samples) and
   the entailment model named in the README.
