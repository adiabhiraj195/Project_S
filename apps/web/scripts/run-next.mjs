import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const webDir = resolve(scriptDir, "..");
const repoRoot = resolve(webDir, "../..");
const rootEnvPath = resolve(repoRoot, ".env");

function loadRootWebEnv(envPath) {
  if (!existsSync(envPath)) {
    return;
  }

  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const line = trimmed.startsWith("export ") ? trimmed.slice("export ".length).trim() : trimmed;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }

    const key = line.slice(0, eqIndex).trim();
    if (!key.startsWith("NEXT_PUBLIC_") && key !== "WEB_PORT") {
      continue;
    }

    // Keep explicit caller overrides (e.g., Playwright E2E or shell env) intact.
    if (key in process.env) {
      continue;
    }

    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    process.env[key] = value;
  }
}

function ensureCleanNextCacheIfApiUrlChanged(subcommand) {
  if (subcommand !== "dev" && subcommand !== "build") {
    return;
  }

  const effectiveApiUrl = process.env["NEXT_PUBLIC_API_URL"] ?? "http://localhost:4000";
  const nextDir = resolve(webDir, ".next");
  const cacheDir = resolve(nextDir, "cache");
  const stampFile = resolve(cacheDir, ".api-url-stamp");

  if (existsSync(nextDir)) {
    const previousApiUrl = existsSync(stampFile) ? readFileSync(stampFile, "utf8").trim() : null;
    if (previousApiUrl !== effectiveApiUrl) {
      // NEXT_PUBLIC_API_URL is inlined at compile time; wipe stale chunks from other targets (e.g., E2E 4101).
      rmSync(nextDir, { recursive: true, force: true });
    }
  }

  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(stampFile, `${effectiveApiUrl}\n`, "utf8");
}

loadRootWebEnv(rootEnvPath);

const args = process.argv.slice(2);
const subcommand = args[0];

const hasPortFlag = args.some(
  (arg) => arg === "-p" || arg === "--port" || arg.startsWith("-p=") || arg.startsWith("--port="),
);

if ((subcommand === "dev" || subcommand === "start") && !hasPortFlag) {
  args.push("-p", process.env["WEB_PORT"] ?? "3000");
}

ensureCleanNextCacheIfApiUrlChanged(subcommand);

const nextBin = resolve(
  webDir,
  process.platform === "win32" ? "node_modules/.bin/next.cmd" : "node_modules/.bin/next",
);

const child = spawn(nextBin, args, {
  cwd: webDir,
  env: process.env,
  stdio: "inherit",
  shell: process.platform === "win32",
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (!child.killed) {
      child.kill(signal);
    }
  });
}

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  if (code === 0 && subcommand === "build") {
    const effectiveApiUrl = process.env["NEXT_PUBLIC_API_URL"] ?? "http://localhost:4000";
    const cacheDir = resolve(webDir, ".next", "cache");
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(resolve(cacheDir, ".api-url-stamp"), `${effectiveApiUrl}\n`, "utf8");
  }
  process.exit(code ?? 0);
});
