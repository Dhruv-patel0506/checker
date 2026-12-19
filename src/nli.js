// Optional Tier 1: a small local NLI model (entailment / contradiction / neutral), run on CPU.
//
// The rule-based checker stays the default and always works offline with nothing to install.
// The model is an extra second opinion that is used only when it is ready on disk:
//   - first run: the run is NOT held up. The rule-based answer is returned straight away and
//     the model download is started in a detached background process (src/nli-setup.js).
//   - later runs: the model is loaded from the local cache (no network) and refines the verdicts.
// It never replaces the deterministic guards: numbers, yes/no, direction, who acts, exceptions
// and strong words are re-run against whichever clause the model picks.
import { existsSync, readFileSync, mkdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MODEL, THRESHOLDS, makeClassifier } from "./refine.js";
export { refine, THRESHOLDS, MODEL } from "./refine.js";

export const NLI_DIR = process.env.CHECKER_NLI_DIR ?? fileURLToPath(new URL("../.cache/nli/", import.meta.url));
export const STATUS_FILE = join(NLI_DIR, "status.json");
const RETRY_AFTER_MS = 60 * 60 * 1000; // after a failed download, do not retry on every run
const STALE_AFTER_MS = 30 * 60 * 1000;

// ------------------------------------------------------------------ status

export function readStatus(file = STATUS_FILE) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return { state: "missing" };
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// What should this run do? Pure, so it can be tested without touching the disk.
export function planNli(status, now = Date.now()) {
  if (status.state === "ready") return { action: "use" };
  if (status.state === "downloading" && alive(status.pid) && now - status.startedAt < STALE_AFTER_MS) {
    return { action: "wait", note: `NLI model is still downloading (started ${Math.round((now - status.startedAt) / 1000)}s ago)` };
  }
  if (status.state === "failed" && now - status.failedAt < RETRY_AFTER_MS) {
    return { action: "skip", note: `NLI model setup failed earlier (${status.error}); retrying after an hour, or run: npm run nli:setup` };
  }
  return { action: "start" };
}

// Starts the download and returns at once. The child keeps running after this process exits.
export function startBackgroundSetup(spawnImpl = spawn) {
  mkdirSync(NLI_DIR, { recursive: true });
  const script = fileURLToPath(new URL("./nli-setup.js", import.meta.url));
  const child = spawnImpl(process.execPath, [script], { detached: true, stdio: "ignore", env: { NODE_USE_ENV_PROXY: "1", ...process.env } });
  child.unref?.();
  return child.pid;
}

// ------------------------------------------------------------------ model

// Loads the cached model. Returns {classify(pairs), model} or throws if it cannot.
export async function loadModel() {
  const require = createRequire(join(NLI_DIR, "noop.js"));
  const tf = require("@huggingface/transformers");
  tf.env.cacheDir = join(NLI_DIR, "models");
  tf.env.allowRemoteModels = false; // a ready model never touches the network
  const tokenizer = await tf.AutoTokenizer.from_pretrained(MODEL);
  const model = await tf.AutoModelForSequenceClassification.from_pretrained(MODEL, { dtype: "q8" });
  return makeClassifier(tokenizer, model, MODEL);
}

// What the CLI calls. Never throws and never blocks on a download.
// Returns {nli, note}: nli is a classifier or null; note says what happened, in plain words.
export async function prepareNli({ mode = "auto", load = loadModel, status = readStatus(), start = startBackgroundSetup } = {}) {
  if (mode === "off") return { nli: null, note: null };
  const plan = planNli(status);
  if (plan.action === "use") {
    try {
      return { nli: await load(), note: null };
    } catch (err) {
      return { nli: null, note: `NLI model could not be loaded (${err.message}); using the rule-based checks only` };
    }
  }
  if (plan.action === "start") {
    try {
      start();
      return { nli: null, note: "First run: this answer used the rule-based checks. The NLI model is downloading in the background; later runs will use it." };
    } catch (err) {
      return { nli: null, note: `Could not start the NLI download (${err.message}); using the rule-based checks only` };
    }
  }
  return { nli: null, note: `${plan.note}; this run used the rule-based checks` };
}

