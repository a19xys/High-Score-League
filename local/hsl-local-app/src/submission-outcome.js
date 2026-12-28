const MIN_RETRY_AFTER_MS = 5000;
const MAX_RETRY_AFTER_MS = 15 * 60 * 1000;
const RETRYABLE_HTTP_STATUSES = new Set([408, 425, 429]);
function parseRetryAfter(value, options = {}) {
  if (typeof value !== "string" || value.trim() === "") return null;
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const trimmed = value.trim();
  let delayMs;

  if (/^\d+$/.test(trimmed)) {
    delayMs = Number(trimmed) * 1000;
  } else {
    const timestamp = Date.parse(trimmed);
    if (!Number.isFinite(timestamp)) return null;
    delayMs = timestamp - nowMs;
  }

  if (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > MAX_RETRY_AFTER_MS) return null;
  return Math.max(MIN_RETRY_AFTER_MS, Math.min(MAX_RETRY_AFTER_MS, Math.round(delayMs)));
}

module.exports={parseRetryAfter,RETRYABLE_HTTP_STATUSES};
