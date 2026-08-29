// lib/llm.js
//
// Minimal client for the Groq chat completions API.
// Zero npm dependencies. Node 18+ global fetch. ES module.
//
// Shared by the baseline and the agent so both stages use the same model,
// the same temperature and the same retry rules.

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Model id sent in the request body. Free tier on Groq. */
export const MODEL = "openai/gpt-oss-120b";

/** Deterministic sampling, so two runs of the same prompt are comparable. */
export const TEMPERATURE = 0;

/**
 * Hard ceiling on tokens the model may emit for one request.
 * Sent as max_completion_tokens.
 */
export const MAX_TOKENS = 4096;

/** A single HTTP request is aborted once it exceeds this. */
export const REQUEST_TIMEOUT_MS = 60_000;

/** Total attempts per call, including the first one. */
const MAX_ATTEMPTS = 3;

/** Delay before the first retry when the server advises nothing. Doubles. */
const RETRY_BASE_DELAY_MS = 1000;

/** No single wait may exceed this, so a run cannot hang on a long advisory. */
const MAX_RETRY_WAIT_MS = 90_000;

/**
 * Minimum gap between two outgoing requests. The free tier is capped on
 * tokens per minute as well as requests per minute, and ten contracts sent
 * back to back will trip the token limit long before the request limit.
 */
const REQUEST_DELAY_MS = 8000;

const API_URL = "https://api.groq.com/openai/v1/chat/completions";

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

class LlmError extends Error {
  constructor(
    message,
    { retryable = false, status = null, retryAfterMs = null } = {},
  ) {
    super(message);
    this.name = "LlmError";
    this.retryable = retryable;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/** Names the exact response field that was absent. Never retried. */
function missingField(field) {
  return new LlmError(`Groq response is missing the expected field: ${field}`, {
    retryable: false,
  });
}

// ---------------------------------------------------------------------------
// Key handling
// ---------------------------------------------------------------------------

/**
 * Reads the API key from the environment only. No file is read and no
 * dotenv loader is used, so the key cannot leak in from an unexpected place.
 * Throws naming the variable when it is unset; callers exit non-zero.
 */
export function getApiKey() {
  const key = process.env.LLM_API_KEY;
  if (typeof key !== "string" || key.trim() === "") {
    throw new LlmError(
      "LLM_API_KEY is not set. Export the environment variable LLM_API_KEY " +
        "with your Groq API key and run again.",
    );
  }
  return key.trim();
}

/**
 * Removes the key from any string before it can reach a log or a file.
 * It matches on the key value itself, not on where the key travels, so it
 * is unaffected by which header carries the credential.
 */
function redact(text, key) {
  const s = String(text);
  return key ? s.split(key).join("[REDACTED]") : s;
}

// ---------------------------------------------------------------------------
// Free tier pacing
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let nextRequestAllowedAt = 0;

async function pace() {
  const waitMs = nextRequestAllowedAt - Date.now();
  if (waitMs > 0) await sleep(waitMs);
}

/**
 * Reads a retry-after response header. Accepts a count of seconds and an
 * HTTP date. Returns milliseconds, or null when the header is absent or
 * cannot be understood, in which case the caller falls back to its backoff.
 */
function readRetryAfterMs(response) {
  const raw = response.headers.get("retry-after");
  if (raw === null) return null;

  const trimmed = raw.trim();
  if (trimmed === "") return null;

  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;

  const at = Date.parse(trimmed);
  if (!Number.isNaN(at)) return Math.max(0, at - Date.now());

  return null;
}

// ---------------------------------------------------------------------------
// One HTTP attempt
// ---------------------------------------------------------------------------

async function sendOnce(prompt, apiKey) {
  await pace();

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  let response;
  let bodyText;
  try {
    response = await fetch(API_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      // One plain user message. No system message, no response_format, no
      // JSON mode, no response schema, no tool calling, no streaming.
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: "user", content: prompt }],
        temperature: TEMPERATURE,
        max_completion_tokens: MAX_TOKENS,
        stream: false,
      }),
      signal: controller.signal,
    });
    bodyText = await response.text();
  } catch (err) {
    if (timedOut) {
      throw new LlmError(`request aborted after ${REQUEST_TIMEOUT_MS} ms`, {
        retryable: true,
      });
    }
    const detail = redact(
      err && err.message ? err.message : String(err),
      apiKey,
    );
    throw new LlmError(`network error: ${detail}`, { retryable: true });
  } finally {
    clearTimeout(timer);
    nextRequestAllowedAt = Date.now() + REQUEST_DELAY_MS;
  }

  if (!response.ok) {
    const detail = redact(bodyText, apiKey)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 500);
    // Retry only on rate limiting and server side faults. Never on 400 or 404.
    const retryable = response.status === 429 || response.status >= 500;
    throw new LlmError(
      `HTTP ${response.status} ${response.statusText}: ${detail}`,
      {
        retryable,
        status: response.status,
        retryAfterMs:
          response.status === 429 ? readRetryAfterMs(response) : null,
      },
    );
  }

  try {
    return JSON.parse(bodyText);
  } catch {
    throw new LlmError("response body was not valid JSON", {
      retryable: false,
    });
  }
}

// ---------------------------------------------------------------------------
// Response reading
// ---------------------------------------------------------------------------

function extract(data) {
  const choices = data ? data.choices : undefined;
  if (!Array.isArray(choices)) throw missingField("choices");
  if (choices.length === 0 || !choices[0]) throw missingField("choices[0]");

  const message = choices[0].message;
  if (!message) throw missingField("choices[0].message");

  const text = message.content;
  if (typeof text !== "string")
    throw missingField("choices[0].message.content");

  const usage = data.usage;
  if (!usage) throw missingField("usage");

  const promptTokens = usage.prompt_tokens;
  if (typeof promptTokens !== "number")
    throw missingField("usage.prompt_tokens");

  const outputTokens = usage.completion_tokens;
  if (typeof outputTokens !== "number")
    throw missingField("usage.completion_tokens");

  return { text, promptTokens, outputTokens };
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/**
 * Sends one prompt and returns the reply with its token counts.
 *
 * Retries only transport level failures: HTTP 429, HTTP 5xx, a network error
 * or a timeout. A malformed or unwelcome answer is never retried.
 *
 * @param {string} prompt
 * @returns {Promise<{ text: string, promptTokens: number, outputTokens: number }>}
 */
export async function complete(prompt) {
  if (typeof prompt !== "string" || prompt.length === 0) {
    throw new LlmError("complete(prompt) requires a non-empty prompt string.");
  }

  const apiKey = getApiKey();
  let lastError;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return extract(await sendOnce(prompt, apiKey));
    } catch (err) {
      lastError = err;
      const retryable = err instanceof LlmError && err.retryable;
      if (!retryable || attempt === MAX_ATTEMPTS) {
        if (retryable) {
          throw new LlmError(
            `${err.message} (gave up after ${MAX_ATTEMPTS} attempts)`,
            { retryable: true, status: err.status },
          );
        }
        throw err;
      }

      // A server advised wait wins over the growing delay. Either way the
      // wait is capped, so one long advisory cannot stall the whole run.
      const advised =
        typeof err.retryAfterMs === "number" ? err.retryAfterMs : null;
      const backoff = RETRY_BASE_DELAY_MS * 2 ** (attempt - 1);
      await sleep(
        Math.min(advised === null ? backoff : advised, MAX_RETRY_WAIT_MS),
      );
    }
  }

  throw lastError;
}
