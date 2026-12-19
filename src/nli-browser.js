// Loads the same NLI model inside the browser (WebAssembly, no server, no key).
// The runtime comes from a CDN and the weights (about 90 MB, quantised) from huggingface.co; the browser
// keeps both in its cache, so only the first visit downloads. The text you evaluate is never uploaded:
// only the model files are fetched.
import { MODEL, makeClassifier } from "./refine.js";

export const RUNTIME_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/+esm";

// onProgress({ percent, note }) is called while the files download.
export async function loadBrowserNli(onProgress = () => {}, runtimeUrl = RUNTIME_URL) {
  onProgress({ percent: 0, note: "loading the runtime" });
  const tf = await import(runtimeUrl);
  tf.env.allowLocalModels = false;
  const files = new Map();
  const progress_callback = (p) => {
    if (p.status !== "progress" || !p.file) return;
    files.set(p.file, { loaded: p.loaded ?? 0, total: p.total ?? 0 });
    let loaded = 0, total = 0;
    for (const f of files.values()) { loaded += f.loaded; total += f.total; }
    onProgress({ percent: total ? Math.min(99, Math.round((100 * loaded) / total)) : 0, note: `downloading the model (${Math.round(loaded / 1e6)} of ${Math.round(total / 1e6)} MB)` });
  };
  const tokenizer = await tf.AutoTokenizer.from_pretrained(MODEL, { progress_callback });
  const model = await tf.AutoModelForSequenceClassification.from_pretrained(MODEL, { dtype: "q8", progress_callback });
  onProgress({ percent: 100, note: "ready" });
  return makeClassifier(tokenizer, model, MODEL);
}
