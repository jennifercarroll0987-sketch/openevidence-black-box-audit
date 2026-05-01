import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const libDir = path.dirname(__filename);
const scriptsDir = path.resolve(libDir, "..");
const repoRoot = path.resolve(scriptsDir, "..");

export const defaultOpenEvidenceEnvPath = path.join(
  repoRoot,
  ".codex",
  "local",
  "openevidence.env",
);

export const defaultOpenEvidenceChromeProfileDir = path.join(
  repoRoot,
  ".codex",
  "chrome-profile",
  "openevidence",
);

/**
 * Checks whether the OpenEvidence credential file is available locally.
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
 * Removes simple surrounding quotes from `.env` values while preserving content.
 */
function stripQuotes(value) {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

/**
 * Parses the small `.env` format used for local OpenEvidence credentials.
 */
export function parseSimpleEnv(text) {
  const values = {};
  for (const rawLine of String(text).split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const separatorIndex = line.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }
    const key = line.slice(0, separatorIndex).trim();
    const rawValue = line.slice(separatorIndex + 1).trim();
    if (!key) {
      continue;
    }
    values[key] = stripQuotes(rawValue);
  }
  return values;
}

/**
 * Loads OpenEvidence login credentials and validates that required fields exist.
 */
export async function loadOpenEvidenceAuthConfig({
  envPath = defaultOpenEvidenceEnvPath,
} = {}) {
  const resolvedEnvPath = path.resolve(envPath);
  const exists = await pathExists(resolvedEnvPath);

  if (!exists) {
    return {
      envPath: resolvedEnvPath,
      exists: false,
      authMode: "unknown",
      usernamePresent: false,
      passwordPresent: false,
      totpSecretPresent: false,
      warnings: [
        "Local OpenEvidence credential file is missing.",
      ],
    };
  }

  const rawText = await fs.readFile(resolvedEnvPath, "utf8");
  const values = parseSimpleEnv(rawText);

  const authModeValue = String(values.OPENEVIDENCE_AUTH_MODE ?? "")
    .trim()
    .toLowerCase();
  const authMode = authModeValue || "unknown";
  const usernamePresent = Boolean(String(values.OPENEVIDENCE_USERNAME ?? "").trim());
  const passwordPresent = Boolean(String(values.OPENEVIDENCE_PASSWORD ?? "").trim());
  const totpSecretPresent = Boolean(
    String(values.OPENEVIDENCE_TOTP_SECRET ?? values.GOOGLE_TOTP_SECRET ?? "").trim(),
  );

  const warnings = [];
  if (!usernamePresent) {
    warnings.push("`OPENEVIDENCE_USERNAME` is missing.");
  }
  if (!passwordPresent) {
    warnings.push("`OPENEVIDENCE_PASSWORD` is missing.");
  }
  if (authMode === "unknown") {
    warnings.push(
      "`OPENEVIDENCE_AUTH_MODE` is not set. Use `google` for Google SSO accounts or `password` for direct OpenEvidence login.",
    );
  }

  return {
    envPath: resolvedEnvPath,
    exists,
    authMode,
    usernamePresent,
    passwordPresent,
    totpSecretPresent,
    warnings,
  };
}
