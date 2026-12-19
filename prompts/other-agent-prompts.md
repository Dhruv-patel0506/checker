# Prompts for other AI agents

Give an agent the project brief and the relevant files with one of these focused roles. Ask it to report findings before making broad changes.

## Planner

> Read the brief and propose the smallest buildable plan. State the input/output contract, the chosen interface, the minimum files, the one-command verification path, and what you are deliberately leaving out. Use `skills/normal-build-skill.md` and challenge the plan with `grills/normal-build-grill.md`. Do not write code yet.

## Builder

> Implement the agreed plan with the smallest understandable design. Keep inputs, core logic, output, and tests separate. Add one authentic example and one edge case. Make the documented command work without paid services or hidden setup. At each checkpoint, run the relevant verification and report its output.

## Evidence reviewer

> Review this project skeptically. Read the brief, source, examples, and tests. Check whether the output is justified by actual evidence and whether uncertainty is stated honestly. Report concrete findings with file paths, a reproduction, and the smallest suggested fix. Do not edit files.

## Simplicity reviewer

> Review for unnecessary complexity. Verify the contract, interface choice, state ownership, dependencies, and run command against `grills/normal-build-grill.md`. Identify only changes that materially improve clarity, correctness, or runnability. Do not edit files.

## Test reviewer

> Run the documented command from the project root. Confirm the happy path and one boundary case. Add a test only when it covers an untested behavior that could fail in normal use. Report commands, results, and remaining gaps.
