import { statSync } from "node:fs";
import { tryGetBackend } from "../backends/registry.ts";
import { loadConfig, configPath } from "../config.ts";
import { parseFlags } from "../dispatch.ts";
import {
  compareVersions as cmpVer,
  currentVersion,
  fetchLatestTag,
  isCompiledBinary,
} from "../version-check.ts";

const MIN_BUN = "1.2.21";

export async function runDoctor(args: string[]): Promise<number> {
  const { flags } = parseFlags(args, [
    { name: "json", value: false },
    { name: "offline", value: false },
  ]);

  let ok = true;
  const report: Record<string, unknown> = {};

  // `bun build --compile` bundles dbenv's entry script into a virtual filesystem
  // rooted at `/$bunfs/`, so `Bun.main` starts with that prefix in compiled mode.
  // In that mode the Bun runtime is bundled into the dbenv binary itself — end
  // users don't need to install Bun separately, so reporting it as a dependency
  // is misleading. The version check only runs in source mode (bun run dev /
  // bun run build) where Bun is a real prerequisite.
  const isCompiled = isCompiledBinary();
  const bunV = Bun.version;
  report.bun_version = bunV;
  report.compiled_binary = isCompiled;
  if (isCompiled) {
    line(`✓ dbenv (compiled binary, bundled bun ${bunV})`);
  } else if (compareVersions(bunV, MIN_BUN) < 0) {
    ok = false;
    line(`✗ bun ${bunV} is below minimum ${MIN_BUN} (Bun.sql with mysql support)`);
  } else {
    line(`✓ bun ${bunV} (source mode)`);
  }

  const platform = process.platform;
  report.platform = platform;
  if (platform === "linux") {
    const has = !!Bun.which("secret-tool");
    report.keychain_backend = "libsecret";
    report.keychain_tool_present = has;
    if (has) {
      line("✓ secret-tool (libsecret) available");
    } else {
      ok = false;
      line("✗ secret-tool not found. install: apt install libsecret-tools / dnf install libsecret");
    }
  } else if (platform === "darwin") {
    const has = !!Bun.which("security");
    report.keychain_backend = "security";
    report.keychain_tool_present = has;
    if (has) line("✓ security (macOS Keychain) available");
    else {
      ok = false;
      line("✗ 'security' CLI not found (unexpected on macOS)");
    }
  } else {
    line(`! keychain backend for platform '${platform}' is not implemented`);
  }

  const cfgPath = configPath();
  report.config_path = cfgPath;
  try {
    const cfg = await loadConfig();
    const count = Object.keys(cfg.connections).length;
    report.connections_count = count;
    line(`✓ config loaded: ${cfgPath} (${count} connection${count === 1 ? "" : "s"})`);
    try {
      const st = statSync(cfgPath);
      const mode = st.mode & 0o777;
      report.config_mode = mode.toString(8);
      if (mode !== 0o600) {
        line(`! config perms are ${mode.toString(8)}, recommended 600`);
      }
    } catch {
      /* config doesn't exist yet — fine */
    }
  } catch (e) {
    ok = false;
    line(`✗ failed to load config: ${(e as Error).message}`);
  }

  // Per-backend health checks: only run for backends that actually appear in
  // the user's connections.toml so users with only postgres aren't bothered
  // about gcloud, etc.
  const backendsInUse = await collectBackendsInUse();
  const backendChecks: Record<string, unknown> = {};
  for (const backend of backendsInUse) {
    if (!backend.doctor) continue;
    try {
      const checks = await backend.doctor();
      const driverChecks: Record<string, boolean> = {};
      for (const c of checks) {
        line(c.line);
        driverChecks[c.name] = c.ok;
        if (!c.ok) ok = false;
      }
      backendChecks[backend.id] = driverChecks;
    } catch (e) {
      ok = false;
      line(`✗ ${backend.id} doctor failed: ${(e as Error).message}`);
    }
  }
  if (Object.keys(backendChecks).length > 0) report.backends = backendChecks;

  // Update check: compiled binary only, opt-out via --offline. Informational —
  // being out of date isn't a failure.
  const cur = currentVersion();
  if (isCompiled && cur !== null && !flags.offline) {
    try {
      const latestTag = await fetchLatestTag(3000);
      const latest = latestTag.replace(/^v/, "");
      report.installed_version = cur;
      report.latest_version = latest;
      if (cmpVer(latest, cur) > 0) {
        line(`! update available: ${latestTag} (current: v${cur}). run: dbenv self-update`);
      } else {
        line(`✓ up to date (v${cur})`);
      }
    } catch (e) {
      line(`! could not check for updates: ${(e as Error).message}`);
    }
  }

  if (flags.json) {
    report.ok = ok;
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  }

  return ok ? 0 : 1;
}

async function collectBackendsInUse() {
  try {
    const cfg = await loadConfig();
    const seen = new Set<string>();
    const backends = [];
    for (const conn of Object.values(cfg.connections)) {
      if (seen.has(conn.driver)) continue;
      seen.add(conn.driver);
      const b = tryGetBackend(conn.driver);
      if (b) backends.push(b);
    }
    return backends;
  } catch {
    return [];
  }
}

function line(s: string): void {
  process.stdout.write(s + "\n");
}

function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const ai = pa[i] ?? 0;
    const bi = pb[i] ?? 0;
    if (ai !== bi) return ai - bi;
  }
  return 0;
}
