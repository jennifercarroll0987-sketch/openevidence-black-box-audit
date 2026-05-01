import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const scriptsDir = path.dirname(__filename);
const repoRoot = path.resolve(scriptsDir, "..");

const rawArgs = process.argv.slice(2);
const options = {
  dryRun: rawArgs.includes("--dry-run"),
  json: rawArgs.includes("--json"),
  source: path.join(repoRoot, "Query Log.xlsx"),
  destDir: path.join(repoRoot, "backups"),
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--source" && rawArgs[index + 1]) {
    options.source = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--dest-dir" && rawArgs[index + 1]) {
    options.destDir = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  }
}

/**
 * Checks whether a workbook or directory path exists before backup operations.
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
 * Walks upward from a destination path to find the nearest existing parent folder.
 */
async function findNearestExistingParent(targetPath) {
  let current = path.resolve(targetPath);
  while (!(await pathExists(current))) {
    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
  return current;
}

/**
 * Verifies that the backup destination can be created and written to safely.
 */
async function probeDestinationDir(targetDir) {
  const resolvedDir = path.resolve(targetDir);
  const exists = await pathExists(resolvedDir);
  if (exists) {
    try {
      const stats = await fs.stat(resolvedDir);
      if (!stats.isDirectory()) {
        return {
          path: resolvedDir,
          exists: true,
          writable: false,
          creatable: false,
          error: "Destination path exists but is not a directory.",
        };
      }
      await fs.access(resolvedDir, fsConstants.W_OK);
      return {
        path: resolvedDir,
        exists: true,
        writable: true,
        creatable: true,
        error: null,
      };
    } catch (error) {
      return {
        path: resolvedDir,
        exists: true,
        writable: false,
        creatable: false,
        error: error.message,
      };
    }
  }

  const parent = await findNearestExistingParent(resolvedDir);
  if (!parent) {
    return {
      path: resolvedDir,
      exists: false,
      writable: false,
      creatable: false,
      error: "Could not find an existing parent directory for the destination.",
    };
  }

  try {
    await fs.access(parent, fsConstants.W_OK);
    return {
      path: resolvedDir,
      exists: false,
      writable: false,
      creatable: true,
      parent,
      error: null,
    };
  } catch (error) {
    return {
      path: resolvedDir,
      exists: false,
      writable: false,
      creatable: false,
      parent,
      error: error.message,
    };
  }
}

/**
 * Produces a sortable timestamp for uniquely named workbook backup files.
 */
function timestampForFilename(date = new Date()) {
  return date.toISOString().replaceAll(":", "-").replaceAll(".", "-");
}

/**
 * Derives the Excel lock-file path used to detect an open workbook.
 */
function lockFilePathFor(sourcePath) {
  return path.join(path.dirname(sourcePath), `~$${path.basename(sourcePath)}`);
}

/**
 * Builds the timestamped backup filename from the source workbook name.
 */
function makeBackupName(sourcePath, timestamp) {
  const extension = path.extname(sourcePath) || ".xlsx";
  const basename = path.basename(sourcePath, extension);
  return `${basename}.backup.${timestamp}${extension}`;
}

/**
 * Prints a human-readable summary of the backup result for command-line use.
 */
function printHumanSummary(result) {
  console.log("Workbook backup helper");
  console.log("");
  console.log(`Source:      ${result.sourcePath}`);
  console.log(`Destination: ${result.destDir}`);
  console.log(`Target:      ${result.targetPath}`);
  console.log(`Dry run:     ${result.dryRun}`);
  console.log(`Ready:       ${result.ready}`);
  console.log(
    `Dest status: ${
      result.destination.exists
        ? result.destination.writable
          ? "exists and writable"
          : `exists but not writable: ${result.destination.error ?? "unknown error"}`
        : result.destination.creatable
          ? `missing but creatable via ${result.destination.parent ?? "(unknown parent)"}`
          : `not creatable: ${result.destination.error ?? "unknown error"}`
    }`,
  );
  if (result.blockers.length > 0) {
    console.log(`Blockers:    ${result.blockers.join("; ")}`);
  }
  if (result.created) {
    console.log(`Created:     ${result.created}`);
  }
}

/**
 * Parses CLI options, creates a safe workbook backup, and reports its location.
 */
async function main() {
  const sourceExists = await pathExists(options.source);
  const sourceStats = sourceExists ? await fs.stat(options.source) : null;
  const lockFileExists = await pathExists(lockFilePathFor(options.source));
  const destination = await probeDestinationDir(options.destDir);
  const timestamp = timestampForFilename();
  const targetName = makeBackupName(options.source, timestamp);
  const targetPath = path.join(options.destDir, targetName);

  const blockers = [];
  if (!sourceExists) {
    blockers.push("Source workbook does not exist.");
  } else if (!sourceStats.isFile()) {
    blockers.push("Source path exists but is not a file.");
  }
  if (lockFileExists) {
    blockers.push("Excel lock file is present; close the workbook before creating a backup.");
  }
  if (!destination.writable && !destination.creatable) {
    blockers.push("Destination directory is not writable or creatable.");
  }
  if (await pathExists(targetPath)) {
    blockers.push("Target backup path already exists.");
  }

  const result = {
    generatedAt: new Date().toISOString(),
    sourcePath: options.source,
    destDir: options.destDir,
    targetPath,
    dryRun: options.dryRun,
    destination,
    ready: blockers.length === 0,
    blockers,
    created: null,
  };

  if (result.ready && !options.dryRun) {
    await fs.mkdir(options.destDir, { recursive: true });
    await fs.copyFile(options.source, targetPath);
    result.created = targetPath;
  }

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printHumanSummary(result);
  }

  if (!result.ready) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
