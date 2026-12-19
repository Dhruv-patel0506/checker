---
name: normal-build-skill
description: Plan and build a small software project with clear scope, explicit state, checkpointed reviews, and a verifiable runnable result.
---

# Normal build skill

Use this skill to turn a brief into a small, understandable implementation. It is intentionally product-agnostic: choose language, architecture, and interface to fit the brief rather than forcing a stack.

## Start with the contract

State the smallest observable outcome before writing code:

- What goes in?
- What comes out?
- What is deliberately out of scope?
- What single command proves the project runs?

Treat assumptions as provisional. Put decisions that must survive the session in a short project document or configuration file, not only in chat history.

## Design skill

Choose the smallest design that makes the main behavior easy to explain and test. Name important inputs, outputs, failure cases, and boundaries. Prefer a direct data flow over layers that add no observable value.

## Interface skill

Choose the interface that serves the user:

- Use a CLI or library function when the job is processing or automation.
- Use a frontend only when people benefit from seeing or manipulating the result.
- Make success, failure, and evidence visible in the output.

Do not add an interface just to make the project look larger.

## Memory and state skill

Keep durable facts in inspectable project artifacts: source files, fixtures, configuration, examples, and concise decision notes. Make state ownership explicit. Avoid hidden process memory, undocumented environment assumptions, or prompts as the only source of truth.

## System-design skill

Separate the meaningful stages of the work: input, normalization or validation, core decision, output, and tests. Each stage should have one purpose and a simple shape that another developer can inspect. Add abstractions only once a repeated concrete need appears.

## Output-conditioning skill

Shape outputs for a reader who needs to verify them:

- Include the input item or identifier.
- Include the decision or result.
- Include evidence, a reason, or a useful error.
- Do not claim certainty that the implementation cannot justify.

## Checkpoints

Use small checkpoints to prevent a large late-stage surprise.

1. **Contract checkpoint:** input, output, scope, and run command are written down.
2. **Happy-path checkpoint:** the smallest real example works end to end.
3. **Boundary checkpoint:** one invalid, missing, or ambiguous case behaves honestly.
4. **Repeatability checkpoint:** examples and tests run from a clean working directory.
5. **Big checkpoint:** a new reader can run it, inspect the result, understand the design, and locate one known limitation.

At every checkpoint, change the smallest thing needed to address an observed failure; do not make the requirement weaker merely to pass.
