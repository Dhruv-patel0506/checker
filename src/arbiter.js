// Optional Tier 2: a language model asked ONLY when the rules and the NLI model disagree.
//
// Backends (choose with CHECKER_ARBITER, default "heuristic" = no model, nothing is called):
//   heuristic     no call. Disagreements stay "partial" (needs review). Used by tests and CI.
//   local_ollama  a small model on this machine, via Ollama (http://localhost:11434)
//   cloud_ollama  Ollama's hosted API (https://ollama.com). Needs OLLAMA_API_KEY in the environment.
//                 The key is read from the environment only; it is never written to a file or a log.
//
// A ruling is accepted only if it quotes the clause: the quote must appear in the clause text.
// A model that cannot point at the words is ignored, so it cannot talk the checker into a verdict.
// At most MAX_CALLS calls per run keep a free quota from being used up by one long answer.
const VERDICTS = ["supported", "contradicted", "unsupported", "partial"];
const MAX_CALLS = 6;
const TIMEOUT_MS = 30000;

const squash = (s) => s.toLowerCase().replace(/[^a-z0-9$%.]+/g, " ").trim();

export function checkRuling(raw, clause) {
  let r;
  try {
    r = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return { ok: false, why: "reply was not JSON" };
  }
  const verdict = String(r?.verdict ?? "").toLowerCase();
  if (!VERDICTS.includes(verdict)) return { ok: false, why: `unknown verdict "${r?.verdict}"` };
  const quote = String(r?.quote ?? "");
  const needsQuote = verdict === "supported" || verdict === "contradicted";
  if (needsQuote && (!quote || !squash(clause).includes(squash(quote)))) return { ok: false, why: "the quote is not in the clause" };
  return { ok: true, verdict, quote, reason: String(r?.reason ?? "").slice(0, 300) };
}

function prompt({ claim, clause, rules, nli }) {
  return [
    {
      role: "system",
      content:
        "You check one claim against one clause of a policy. Use only the clause. Reply with JSON only: " +
        '{"verdict":"supported|contradicted|unsupported|partial","quote":"exact words copied from the clause","reason":"one sentence"}. ' +
        "supported = the clause says this. contradicted = the clause says something different. unsupported = the clause does not say. " +
        "partial = it says part of it. For supported and contradicted, quote must be copied exactly from the clause.",
    },
    {
      role: "user",
      content: `Clause: ${clause}\nClaim: ${claim}\n(A word-matching checker said "${rules}". An NLI model gave entailment ${Math.round(nli.entailment * 100)}%, contradiction ${Math.round(nli.contradiction * 100)}%.)`,
    },
  ];
}

export function makeArbiter(env = process.env, fetchImpl = globalThis.fetch) {
  const backend = env.CHECKER_ARBITER ?? "heuristic";
  if (backend === "heuristic") return null;
  if (backend !== "local_ollama" && backend !== "cloud_ollama") return { backend, judge: async () => ({ ok: false, why: `unknown backend "${backend}"`, backend }) };
  const cloud = backend === "cloud_ollama";
  const host = (env.OLLAMA_HOST ?? (cloud ? "https://ollama.com" : "http://localhost:11434")).replace(/\/$/, "");
  const model = env.CHECKER_ARBITER_MODEL ?? (cloud ? "gpt-oss:20b" : "qwen3:4b");
  let calls = 0;
  return {
    backend: `${backend}/${model}`,
    async judge(ctx) {
      const label = `${backend}/${model}`;
      if (cloud && !env.OLLAMA_API_KEY) return { ok: false, why: "OLLAMA_API_KEY is not set", backend: label };
      if (++calls > MAX_CALLS) return { ok: false, why: `call limit (${MAX_CALLS} per run) reached`, backend: label };
      try {
        const res = await fetchImpl(`${host}/api/chat`, {
          method: "POST",
          headers: { "content-type": "application/json", ...(cloud ? { authorization: `Bearer ${env.OLLAMA_API_KEY}` } : {}) },
          body: JSON.stringify({ model, stream: false, format: "json", options: { temperature: 0 }, messages: prompt(ctx) }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!res.ok) return { ok: false, why: `HTTP ${res.status}`, backend: label };
        const body = await res.json();
        return { ...checkRuling(body?.message?.content, ctx.clause), backend: label };
      } catch (err) {
        return { ok: false, why: err.name === "TimeoutError" ? "timed out" : `request failed (${err.cause?.code ?? err.message})`, backend: label };
      }
    },
  };
}
