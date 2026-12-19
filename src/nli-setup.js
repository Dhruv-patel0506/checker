#!/usr/bin/env node
// Background job: installs the NLI runtime into .cache/nli and downloads the model once.
// Started automatically by the CLI on the first run, or by hand: npm run nli:setup
// Everything stays inside .cache/nli (ignored by git). The repo's own files are never touched.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { MODEL, NLI_DIR, STATUS_FILE } from "./nli.js";

mkdirSync(NLI_DIR, { recursive: true });
const write = (o) => writeFileSync(STATUS_FILE, JSON.stringify({ model: MODEL, ...o }, null, 2));
const startedAt = Date.now();
write({ state: "downloading", pid: process.pid, startedAt, step: "installing runtime" });

try {
  if (!existsSync(join(NLI_DIR, "node_modules", "@huggingface", "transformers"))) {
    writeFileSync(join(NLI_DIR, "package.json"), JSON.stringify({ name: "nli-cache", private: true }));
    const r = spawnSync("npm", ["install", "--prefix", NLI_DIR, "@huggingface/transformers", "--no-audit", "--no-fund", "--loglevel=error"], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`npm install failed: ${(r.stderr || r.error?.message || "").trim().slice(0, 300)}`);
  }
  write({ state: "downloading", pid: process.pid, startedAt, step: "downloading model" });
  const require = createRequire(join(NLI_DIR, "noop.js"));
  const tf = require("@huggingface/transformers");
  tf.env.cacheDir = join(NLI_DIR, "models");
  const tokenizer = await tf.AutoTokenizer.from_pretrained(MODEL);
  const model = await tf.AutoModelForSequenceClassification.from_pretrained(MODEL, { dtype: "q8" });
  // Smoke test: the model must give an answer before it is called ready.
  const inputs = tokenizer("Refunds take 5 days.", { text_pair: "Refunds are paid within a week.", padding: true, truncation: true });
  const { logits } = await model(inputs);
  if (!(logits.data.length >= 3)) throw new Error("model gave an unexpected output shape");
  write({ state: "ready", readyAt: Date.now(), seconds: Math.round((Date.now() - startedAt) / 1000), labels: model.config.id2label });
} catch (err) {
  write({ state: "failed", failedAt: Date.now(), error: String(err.message ?? err).slice(0, 300) });
  process.exit(1);
}
