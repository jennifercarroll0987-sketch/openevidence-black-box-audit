import fs from "node:fs/promises";
import path from "node:path";
import {
  defaultOpenEvidenceEnvPath,
  parseSimpleEnv,
} from "./openevidence_auth.mjs";

export const defaultLocalSecretsEnvPath = defaultOpenEvidenceEnvPath;

const PLACEHOLDER_PATTERNS = [
  "your_",
  "replace",
  "changeme",
  "placeholder",
  "example",
  "insert",
  "<",
  ">",
];

/**
 * Checks whether a local secrets path exists without throwing when it is absent.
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
 * Converts a parsed secret value into a trimmed string for consistent validation.
 */
export function normalizeSecretValue(value) {
  return String(value ?? "").trim();
}

/**
 * Detects placeholder credentials so scripts fail before using template values.
 */
export function isLikelyPlaceholderSecret(value) {
  const normalized = normalizeSecretValue(value).toLowerCase();
  if (!normalized) {
    return false;
  }
  return PLACEHOLDER_PATTERNS.some((pattern) => normalized.includes(pattern));
}

/**
 * Reads the local `.env`-style credential file into a key/value object.
 */
export async function loadLocalSecrets({
  envPath = defaultLocalSecretsEnvPath,
} = {}) {
  const resolvedEnvPath = path.resolve(envPath);
  const exists = await pathExists(resolvedEnvPath);
  if (!exists) {
    return {
      envPath: resolvedEnvPath,
      exists: false,
      values: {},
    };
  }

  const rawText = await fs.readFile(resolvedEnvPath, "utf8");
  return {
    envPath: resolvedEnvPath,
    exists: true,
    values: parseSimpleEnv(rawText),
  };
}

/**
 * Reports whether a named secret is present, missing, or still a placeholder.
 */
export function getSecretStatus(values, key) {
  const secretValue = normalizeSecretValue(values?.[key]);
  return {
    key,
    present: secretValue.length > 0,
    likelyPlaceholder: isLikelyPlaceholderSecret(secretValue),
  };
}

/**
 * Builds a compact status map for several required or optional secrets.
 */
export function summarizeSecretStatuses(values, keys) {
  return Object.fromEntries(
    keys.map((key) => {
      const status = getSecretStatus(values, key);
      return [key, status];
    }),
  );
}

/**
 * Returns the first usable secret from a list of accepted environment aliases.
 */
export function resolveSecretAliases(values, keys) {
  const candidates = keys.map((key) => getSecretStatus(values, key));
  const matched = candidates.find((candidate) => candidate.present) ?? null;
  return {
    aliases: [...keys],
    matchedKey: matched?.key ?? null,
    present: candidates.some((candidate) => candidate.present),
    likelyPlaceholder: matched?.likelyPlaceholder ?? false,
    candidates,
  };
}

/**
 * Retrieves one required secret and throws a clear error if it cannot be used.
 */
export function requireSecret(values, key) {
  const secretValue = normalizeSecretValue(values?.[key]);
  if (!secretValue) {
    throw new Error(`Required secret \`${key}\` is missing from the local secrets file.`);
  }
  return secretValue;
}

/**
 * Retrieves the first usable required secret from several accepted alias names.
 */
export function requireFirstPresentSecret(values, keys) {
  for (const key of keys) {
    const secretValue = normalizeSecretValue(values?.[key]);
    if (secretValue) {
      return {
        key,
        value: secretValue,
      };
    }
  }
  throw new Error(
    `Required secret is missing from the local secrets file. Checked keys: ${keys.join(", ")}.`,
  );
}
