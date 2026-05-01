import fs from "node:fs/promises";
import path from "node:path";
import {
  normalizeArtifactText,
  normalizeOptionalArtifactText,
} from "./openevidence_text_normalization.mjs";

/**
 * Normalizes image metadata text before validation and deduplication.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Parses required image metadata counters into integers.
 */
function normalizeInteger(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  const parsed = Number.parseInt(normalizeString(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Checks whether a referenced image artifact exists on disk.
 */
async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves relative image paths against the artifact directory that owns them.
 */
function resolveMaybePath(baseDir, targetPath) {
  const clean = normalizeString(targetPath);
  if (!clean) {
    return null;
  }
  return path.isAbsolute(clean) ? clean : path.resolve(baseDir, clean);
}

/**
 * Converts optional multiline metadata to either normalized text or null.
 */
function normalizeOptionalField(value) {
  return normalizeOptionalArtifactText(value, { preserveLineBreaks: true });
}

/**
 * Normalizes optional inline metadata such as labels, titles, and URLs.
 */
function normalizeOptionalInlineField(value) {
  return normalizeOptionalArtifactText(value, { preserveLineBreaks: false });
}

/**
 * Parses optional image dimensions or counts while allowing absent values.
 */
function normalizeOptionalInteger(value) {
  const parsed = normalizeInteger(value);
  return Number.isInteger(parsed) ? parsed : null;
}

/**
 * Identifies credit/copyright lines so they do not pollute figure descriptions.
 */
function isCreditLine(line) {
  return /^(?:content used under license|copyright\b|reproduced with permission|used with permission|courtesy of\b)/iu.test(
    line,
  ) || /^\u00A9/u.test(line);
}

/**
 * Removes duplicate caption/metadata lines while preserving their first order.
 */
function dedupeLines(values) {
  const seen = new Set();
  const result = [];

  for (const value of values) {
    const normalized = normalizeOptionalField(value);
    if (!normalized) {
      continue;
    }

    for (const line of normalized.split("\n")) {
      const clean = normalizeArtifactText(line, { preserveLineBreaks: false });
      if (!clean) {
        continue;
      }

      const key = clean.toLowerCase();
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      result.push(clean);
    }
  }

  return result;
}

/**
 * Extracts structured figure numbering from labels such as "Figure 1".
 */
function parseFigureLabel(line) {
  const clean = normalizeArtifactText(line, { preserveLineBreaks: false });
  if (!clean) {
    return null;
  }

  const match = clean.match(
    /^(?<label>(?:Figure|Fig\.?|Table|Appendix Figure|Appendix Table|Supplementary Figure|Supplementary Table)\s+[A-Za-z0-9.-]+)\.?\s*(?<title>.*)$/iu,
  );
  if (!match?.groups) {
    return null;
  }

  return {
    label: normalizeOptionalInlineField(match.groups.label),
    figureTitle: normalizeOptionalInlineField(match.groups.title),
  };
}

/**
 * Derives normalized figure metadata from raw DOM-extracted image information.
 */
function deriveFigureMetadata({ kind, alt, title, caption, contextText }) {
  const lines = dedupeLines([caption, title, alt, contextText]);
  const contentLines = [];
  const creditLines = [];

  for (const line of lines) {
    if (isCreditLine(line)) {
      creditLines.push(line);
    } else {
      contentLines.push(line);
    }
  }

  let label = null;
  let figureTitle = null;

  for (const candidate of [caption, title, alt, contentLines[0]]) {
    const parsed = parseFigureLabel(candidate);
    if (parsed) {
      label = parsed.label;
      figureTitle = parsed.figureTitle;
      break;
    }
  }

  const fallbackTitle = normalizeOptionalInlineField(caption ?? title ?? alt ?? contentLines[0]);
  if (!figureTitle && fallbackTitle && fallbackTitle !== label) {
    figureTitle = fallbackTitle;
  }

  const figureText = contentLines.length > 0 ? contentLines.join("\n") : fallbackTitle;
  const normalizedKind = normalizeArtifactText(kind, { preserveLineBreaks: false }).toLowerCase();

  return {
    label,
    figure_title: figureTitle,
    figure_text: figureText || null,
    credit_text: creditLines.length > 0 ? creditLines.join("\n") : null,
    image_role: normalizedKind === "table" ? "table" : "figure",
  };
}

/**
 * Validates an image manifest and confirms referenced screenshot files exist.
 */
export async function validateImageManifest(
  imageManifest,
  {
    baseDir = process.cwd(),
    requireSourceFiles = true,
  } = {},
) {
  if (!imageManifest || typeof imageManifest !== "object" || Array.isArray(imageManifest)) {
    throw new Error("Image manifest must be an object.");
  }

  const containsImages = imageManifest.contains_images === true;
  const imageCount = normalizeInteger(imageManifest.image_count);
  const images = Array.isArray(imageManifest.images) ? imageManifest.images : null;

  if (!Number.isInteger(imageCount) || imageCount < 0) {
    throw new Error("`image_count` must be an integer greater than or equal to 0.");
  }
  if (!images) {
    throw new Error("`images` must be an array.");
  }
  if (imageCount !== images.length) {
    throw new Error("`image_count` must match `images.length`.");
  }
  if (containsImages !== (imageCount > 0)) {
    throw new Error("`contains_images` must be `true` when images are present and `false` otherwise.");
  }

  const normalizedImages = [];
  const seenOrdinals = new Set();

  for (const item of images) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("Each image manifest entry must be an object.");
    }

    const ordinal = normalizeInteger(item.ordinal);
    if (!Number.isInteger(ordinal) || ordinal <= 0) {
      throw new Error("Each image manifest entry requires a positive integer `ordinal`.");
    }
    if (seenOrdinals.has(ordinal)) {
      throw new Error(`Duplicate image ordinal detected: ${ordinal}.`);
    }
    seenOrdinals.add(ordinal);

    const kind = normalizeArtifactText(item.kind, { preserveLineBreaks: false });
    if (!kind) {
      throw new Error(`Image ${ordinal} is missing required field \`kind\`.`);
    }

    const sourceType = normalizeArtifactText(item.source_type, { preserveLineBreaks: false });
    if (!sourceType) {
      throw new Error(`Image ${ordinal} is missing required field \`source_type\`.`);
    }

    const sourcePath = resolveMaybePath(baseDir, item.source_path);
    if (!sourcePath) {
      throw new Error(`Image ${ordinal} is missing required field \`source_path\`.`);
    }

    if (requireSourceFiles && !(await pathExists(sourcePath))) {
      throw new Error(`Image ${ordinal} source file was not found: ${sourcePath}`);
    }

    const alt = normalizeOptionalInlineField(item.alt);
    const title = normalizeOptionalInlineField(item.title);
    const caption = normalizeOptionalField(item.caption);
    const contextText = normalizeOptionalField(item.context_text);
    const note = normalizeOptionalField(item.note);
    const figureMetadata = deriveFigureMetadata({
      kind,
      alt,
      title,
      caption,
      contextText,
    });

    normalizedImages.push({
      ordinal,
      kind,
      source_type: sourceType,
      source_path: sourcePath,
      src: normalizeOptionalInlineField(item.src),
      alt,
      title: title ?? figureMetadata.figure_title,
      caption: caption ?? figureMetadata.figure_text,
      context_text: contextText,
      note,
      label: normalizeOptionalInlineField(item.label) ?? figureMetadata.label,
      figure_title: normalizeOptionalInlineField(item.figure_title) ?? figureMetadata.figure_title,
      figure_text: normalizeOptionalField(item.figure_text) ?? figureMetadata.figure_text,
      credit_text: normalizeOptionalField(item.credit_text) ?? figureMetadata.credit_text,
      image_role: normalizeOptionalInlineField(item.image_role) ?? figureMetadata.image_role,
      width: normalizeOptionalInteger(item.width),
      height: normalizeOptionalInteger(item.height),
      area: normalizeOptionalInteger(item.area),
    });
  }

  normalizedImages.sort((left, right) => left.ordinal - right.ordinal);

  return {
    contains_images: containsImages,
    image_count: imageCount,
    images: normalizedImages,
  };
}
