import crypto from "node:crypto";

const BOM_PATTERN = /^\uFEFF/u;
const INVISIBLE_PATTERN = /[\u200B-\u200D\u2060\uFEFF]/gu;
const COMMON_MOJIBAKE_TOKENS = [
  "\u00E2\u20AC\u2122",
  "\u00E2\u20AC\u0153",
  "\u00E2\u20AC\u009D",
  "\u00E2\u20AC\u201C",
  "\u00E2\u20AC\u201D",
  "\u00E2\u20AC\u00A6",
  "\u00E2\u2030\u00A5",
  "\u00E2\u2030\u00A4",
  "\u00E2\u02C6\u2019",
  "\u00C2\u00AE",
  "\u00C2\u00A9",
  "\u00C2\u00AD",
  "\u00C3\u00A9",
  "\u00C3\u00A8",
  "\u00C3\u00BC",
  "\u00C3\u00B6",
  "\u00C3\u00B1",
  "\u00C3\u00A1",
  "\u00C3\u00B3",
  "\u00C3\u00AD",
  "\u00C3\u00BA",
  "\u00C3\u00A3",
  "\u00C3\u00A7",
  "\u00C3\u00A2",
  "\u00C3\u00AA",
  "\u00C3\u00B4",
  "\u00C3\u201E",
  "\u00C3\u2013",
  "\u00C3\u015C",
  "\u00C3\u0178",
  "\uFFFD",
];
const COMMON_MOJIBAKE_REPLACEMENTS = new Map([
  ["\u00E2\u20AC\u2122", "\u2019"],
  ["\u00E2\u20AC\u0153", "\u201C"],
  ["\u00E2\u20AC\u009D", "\u201D"],
  ["\u00E2\u20AC\u201C", "\u2013"],
  ["\u00E2\u20AC\u201D", "\u2014"],
  ["\u00E2\u20AC\u00A6", "\u2026"],
  ["\u00E2\u2030\u00A5", "\u2265"],
  ["\u00E2\u2030\u00A4", "\u2264"],
  ["\u00E2\u02C6\u2019", "\u2212"],
  ["\u00C2\u00AE", "\u00AE"],
  ["\u00C2\u00A9", "\u00A9"],
  ["\u00C2\u00AD", "\u00AD"],
  ["\u00C2\u00A0", "\u00A0"],
  ["\u00C3\u00A9", "\u00E9"],
  ["\u00C3\u00A8", "\u00E8"],
  ["\u00C3\u00BC", "\u00FC"],
  ["\u00C3\u00B6", "\u00F6"],
  ["\u00C3\u00B1", "\u00F1"],
  ["\u00C3\u00A1", "\u00E1"],
  ["\u00C3\u00B3", "\u00F3"],
  ["\u00C3\u00AD", "\u00ED"],
  ["\u00C3\u00BA", "\u00FA"],
  ["\u00C3\u00A3", "\u00E3"],
  ["\u00C3\u00A7", "\u00E7"],
  ["\u00C3\u00A2", "\u00E2"],
  ["\u00C3\u00AA", "\u00EA"],
  ["\u00C3\u00B4", "\u00F4"],
]);

/**
 * Converts arbitrary captured values into strings for normalization steps.
 */
function toStringValue(value) {
  return String(value ?? "");
}

/**
 * Removes a UTF-8 byte-order mark that can appear in copied or saved text.
 */
function stripBom(value) {
  return toStringValue(value).replace(BOM_PATTERN, "");
}

/**
 * Converts Windows and legacy line endings to newline characters consistently.
 */
function normalizeLineEndings(value) {
  return stripBom(value).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

/**
 * Counts common mojibake markers to detect likely encoding damage.
 */
function countMojibakeSignals(value) {
  const text = normalizeLineEndings(value);
  let count = 0;
  for (const token of COMMON_MOJIBAKE_TOKENS) {
    if (!token) {
      continue;
    }
    count += text.split(token).length - 1;
  }
  return count;
}

/**
 * Attempts a conservative repair when captured text contains mojibake tokens.
 */
function maybeRepairMojibake(value) {
  let current = normalizeLineEndings(value);
  if (countMojibakeSignals(current) === 0) {
    return current;
  }

  for (const [token, replacement] of COMMON_MOJIBAKE_REPLACEMENTS) {
    current = current.split(token).join(replacement);
  }

  return current;
}

/**
 * Trims trailing whitespace from each line while preserving paragraph structure.
 */
function trimPerLine(value) {
  return value
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n");
}

/**
 * Reports whether text still appears to contain encoding artifacts after repair.
 */
export function containsLikelyMojibake(value) {
  return countMojibakeSignals(value) > 0;
}

/**
 * Applies the response-artifact text cleanup pipeline used before storage.
 */
export function normalizeArtifactText(
  value,
  {
    preserveLineBreaks = true,
  } = {},
) {
  let text = maybeRepairMojibake(value)
    .normalize("NFC")
    .replace(/\u00A0/gu, " ")
    .replace(/\u00AD/gu, "")
    .replace(INVISIBLE_PATTERN, "");

  if (preserveLineBreaks) {
    text = trimPerLine(text)
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  } else {
    text = text.replace(/\s+/g, " ").trim();
  }

  return text;
}

/**
 * Normalizes optional text fields while preserving null for truly absent content.
 */
export function normalizeOptionalArtifactText(value, options = {}) {
  const normalized = normalizeArtifactText(value, options);
  return normalized || null;
}

/**
 * Normalizes the main OpenEvidence answer text saved to the workbook.
 */
export function normalizeResponseText(value) {
  return normalizeArtifactText(value, { preserveLineBreaks: true });
}

/**
 * Normalizes citation titles before display, comparison, or hashing.
 */
function normalizeCitationTitle(value) {
  return normalizeOptionalArtifactText(value, { preserveLineBreaks: false });
}

/**
 * Normalizes captured citation records and removes unusable citation entries.
 */
export function normalizeCitationList(citations) {
  if (!Array.isArray(citations)) {
    return [];
  }

  return citations
    .map((citation) => {
      if (!citation || typeof citation !== "object" || Array.isArray(citation)) {
        return null;
      }

      const title = normalizeCitationTitle(citation.title ?? citation.label);
      const label = normalizeCitationTitle(citation.label ?? citation.title);
      const url = normalizeOptionalArtifactText(citation.url, { preserveLineBreaks: false });
      const note = normalizeOptionalArtifactText(citation.note, { preserveLineBreaks: true });

      if (!title && !label && !url && !note) {
        return null;
      }

      return {
        title,
        label,
        url,
        note,
      };
    })
    .filter(Boolean);
}

/**
 * Builds stable hash input from citation URLs without storing full URLs downstream.
 */
export function buildCitationUrlHashInput(citations) {
  return normalizeCitationList(citations)
    .map((citation) => citation.url)
    .filter(Boolean)
    .join("\n");
}

/**
 * Produces a SHA-256 hash for traceability fields and artifact checks.
 */
export function hashText(value) {
  return crypto.createHash("sha256").update(toStringValue(value), "utf8").digest("hex");
}
