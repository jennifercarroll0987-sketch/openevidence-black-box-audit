import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  defaultOpenEvidenceChromeProfileDir,
  loadOpenEvidenceAuthConfig,
} from "./lib/openevidence_auth.mjs";

const __filename = fileURLToPath(import.meta.url);
const scriptsDir = path.dirname(__filename);
const repoRoot = path.resolve(scriptsDir, "..");

const rawArgs = process.argv.slice(2);
const argSet = new Set(rawArgs);

const options = {
  json: argSet.has("--json"),
  dryRun: argSet.has("--dry-run"),
  port: 9222,
  url: "https://www.openevidence.com/",
  profileDir: defaultOpenEvidenceChromeProfileDir,
  chromePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--port" && rawArgs[index + 1]) {
    options.port = Number.parseInt(rawArgs[index + 1], 10);
    index += 1;
  } else if (arg === "--url" && rawArgs[index + 1]) {
    options.url = String(rawArgs[index + 1]).trim();
    index += 1;
  } else if (arg === "--profile-dir" && rawArgs[index + 1]) {
    options.profileDir = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--chrome-path" && rawArgs[index + 1]) {
    options.chromePath = String(rawArgs[index + 1]).trim();
    index += 1;
  }
}

/**
 * Checks whether the configured Chrome executable exists.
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
 * Tests whether Chrome's remote-debugging port is already accepting connections.
 */
function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    socket.once("connect", () => {
      socket.end();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

/**
 * Prints browser-launch status and the DevTools endpoint for the operator.
 */
function printHuman(result) {
  console.log("OpenEvidence browser bootstrap");
  console.log("");
  console.log(`Chrome path:     ${result.chromePath}`);
  console.log(`Profile dir:     ${result.profileDir}`);
  console.log(`Debug URL:       ${result.browserUrl}`);
  console.log(`Already running: ${String(result.alreadyRunning)}`);
  console.log(`Auth mode:       ${result.auth.authMode}`);
  console.log("");
  console.log("Next step:");
  console.log(
    "Complete Google or OpenEvidence login manually in the opened Chrome window, then reload Codex so the secondary MCP server can attach to that browser.",
  );
}

/**
 * Starts or reuses a Chrome instance configured for scripted OpenEvidence collection.
 */
async function main() {
  if (!Number.isInteger(options.port) || options.port <= 0 || options.port > 65535) {
    throw new Error("`--port` must be an integer between 1 and 65535.");
  }

  const chromePath = options.chromePath;
  if (!(await pathExists(chromePath))) {
    throw new Error(`Chrome executable was not found: ${chromePath}`);
  }

  const auth = await loadOpenEvidenceAuthConfig();
  await fs.mkdir(options.profileDir, { recursive: true });

  const browserUrl = `http://127.0.0.1:${options.port}`;
  const alreadyRunning = await isPortOpen(options.port);

  if (!alreadyRunning && !options.dryRun) {
    const chromeArgs = [
      `--remote-debugging-port=${options.port}`,
      `--user-data-dir=${options.profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      options.url,
    ];

    const child = spawn(chromePath, chromeArgs, {
      cwd: repoRoot,
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    });
    child.unref();
  }

  const result = {
    generatedAt: new Date().toISOString(),
    chromePath,
    profileDir: options.profileDir,
    browserUrl,
    alreadyRunning,
    launched: !alreadyRunning && !options.dryRun,
    dryRun: options.dryRun,
    auth: {
      envPath: auth.envPath,
      authMode: auth.authMode,
      usernamePresent: auth.usernamePresent,
      passwordPresent: auth.passwordPresent,
      warnings: auth.warnings,
    },
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printHuman(result);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
