/**
 * Normalizes captured text fields before validation and URL checks.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Parses captured numeric fields into integers for completion-gate validation.
 */
function normalizeInteger(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  const parsed = Number.parseInt(normalizeString(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Safely parses candidate conversation URLs and reports the failing field name.
 */
function parseUrl(value, fieldName) {
  try {
    return new URL(value);
  } catch {
    throw new Error(`\`${fieldName}\` must be a valid absolute URL.`);
  }
}

/**
 * Confirms that a captured URL points to a canonical OpenEvidence conversation.
 */
export function isCanonicalOpenEvidenceConversationUrl(value) {
  const trimmed = normalizeString(value);
  if (!trimmed) {
    return false;
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  return parsed.hostname === "www.openevidence.com" && /^\/ask\/[^/]+$/u.test(parsed.pathname);
}

/**
 * Validates the structured signal that an OpenEvidence response finished streaming.
 */
export function validateCompletionGate(completionGate, { expectedPageUrl = null } = {}) {
  if (!completionGate || typeof completionGate !== "object" || Array.isArray(completionGate)) {
    throw new Error("Capture JSON is missing a valid `completion_gate` object.");
  }

  const status = normalizeString(completionGate.status).toLowerCase();
  if (status !== "complete") {
    throw new Error("`completion_gate.status` must be `complete`.");
  }

  const completedAt = normalizeString(completionGate.completed_at);
  if (!completedAt) {
    throw new Error("`completion_gate.completed_at` is required.");
  }

  const pageUrl = normalizeString(completionGate.page_url);
  if (!pageUrl) {
    throw new Error("`completion_gate.page_url` is required.");
  }
  parseUrl(pageUrl, "completion_gate.page_url");

  if (!isCanonicalOpenEvidenceConversationUrl(pageUrl)) {
    throw new Error(
      "`completion_gate.page_url` must be a canonical OpenEvidence conversation URL like `https://www.openevidence.com/ask/<id>`.",
    );
  }

  const canonicalConversationUrl = completionGate.canonical_conversation_url === true;
  if (!canonicalConversationUrl) {
    throw new Error("`completion_gate.canonical_conversation_url` must be `true`.");
  }

  const copyTextReady = completionGate.copy_text_ready === true;
  if (!copyTextReady) {
    throw new Error("`completion_gate.copy_text_ready` must be `true`.");
  }

  const stablePollTarget = normalizeInteger(completionGate.stable_poll_target);
  const stablePollCount = normalizeInteger(completionGate.stable_poll_count);
  const pollIntervalMs = normalizeInteger(completionGate.poll_interval_ms);

  if (!Number.isInteger(stablePollTarget) || stablePollTarget <= 0) {
    throw new Error("`completion_gate.stable_poll_target` must be a positive integer.");
  }
  if (!Number.isInteger(stablePollCount) || stablePollCount < stablePollTarget) {
    throw new Error(
      "`completion_gate.stable_poll_count` must be an integer greater than or equal to `stable_poll_target`.",
    );
  }
  if (!Number.isInteger(pollIntervalMs) || pollIntervalMs <= 0) {
    throw new Error("`completion_gate.poll_interval_ms` must be a positive integer.");
  }

  const responseTextHash = normalizeString(completionGate.response_text_hash);
  if (!responseTextHash) {
    throw new Error("`completion_gate.response_text_hash` is required.");
  }

  const citationUrlHash = normalizeString(completionGate.citation_url_hash);
  if (!citationUrlHash) {
    throw new Error("`completion_gate.citation_url_hash` is required.");
  }

  if (expectedPageUrl) {
    const normalizedExpectedPageUrl = normalizeString(expectedPageUrl);
    if (normalizedExpectedPageUrl && normalizedExpectedPageUrl !== pageUrl) {
      throw new Error(
        "`completion_gate.page_url` does not match the capture `page_url` value supplied to the script.",
      );
    }
  }

  return {
    status: "complete",
    completed_at: completedAt,
    page_url: pageUrl,
    canonical_conversation_url: true,
    copy_text_ready: true,
    stable_poll_target: stablePollTarget,
    stable_poll_count: stablePollCount,
    poll_interval_ms: pollIntervalMs,
    response_text_hash: responseTextHash,
    citation_url_hash: citationUrlHash,
  };
}
