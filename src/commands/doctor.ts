import { chmodSync, mkdirSync, renameSync, statSync, unlinkSync } from "node:fs";
import { loadConfig, configPath } from "../config.ts";
import { parseFlags } from "../dispatch.ts";
import { DbenvError } from "../errors.ts";
import { MIN_USQL_VERSION, usqlVersion } from "../usql.ts";

const USQL_PIN = "0.19.3";
const USQL_RELEASE_BASE = `https://github.com/xo/usql/releases/download/v${USQL_PIN}`;

export async function runDoctor(args: string[]): Promise<number> {
  const { flags } = parseFlags(args, [
    { name: "install-usql", value: false },
    { name: "json", value: false },
  ]);

  if (flags["install-usql"]) {
    return await installUsql();
  }

  let ok = true;
  const report: Record<string, unknown> = {};

  // usql
  const usqlV = await usqlVersion();
  report.usql_present = usqlV !== null;
  report.usql_version = usqlV;
  if (!usqlV) {
    ok = false;
    line("✗ usql not found in PATH");
    line(`  install: https://github.com/xo/usql/releases (or: dbenv doctor --install-usql)`);
  } else if (compareVersions(usqlV, MIN_USQL_VERSION) < 0) {
    ok = false;
    line(`✗ usql ${usqlV} is below minimum ${MIN_USQL_VERSION}`);
  } else {
    line(`✓ usql ${usqlV}`);
  }

  // keychain backend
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

  // config file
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
      // config doesn't exist yet — fine
    }
  } catch (e) {
    ok = false;
    line(`✗ failed to load config: ${(e as Error).message}`);
  }

  if (flags.json) {
    report.ok = ok;
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  }

  return ok ? 0 : 1;
}

async function installUsql(): Promise<number> {
  const plat = process.platform;
  const archRaw = process.arch;
  let assetOs: string;
  let archivePlatform: string;
  if (plat === "linux") {
    assetOs = "linux";
    archivePlatform = "tar.bz2";
  } else if (plat === "darwin") {
    assetOs = "darwin";
    archivePlatform = "tar.bz2";
  } else {
    throw new DbenvError(`--install-usql does not yet support ${plat}`);
  }
  const arch = archRaw === "arm64" ? "arm64" : archRaw === "x64" ? "amd64" : archRaw;
  const assetName = `usql-${USQL_PIN}-${assetOs}-${arch}.${archivePlatform}`;
  const url = `${USQL_RELEASE_BASE}/${assetName}`;

  const cacheDir = `${Bun.env.HOME ?? ""}/.cache/dbenv/bin`;
  mkdirSync(cacheDir, { recursive: true });
  const destBin = `${cacheDir}/usql`;

  process.stdout.write(`downloading ${url}\n`);
  const res = await fetch(url);
  if (!res.ok) throw new DbenvError(`download failed: HTTP ${res.status} ${res.statusText}`);

  const tmpArchive = `${cacheDir}/usql-download.${archivePlatform}`;
  await Bun.write(tmpArchive, await res.arrayBuffer());

  process.stdout.write(`extracting...\n`);
  const tarProc = Bun.spawn(["tar", "-xjf", tmpArchive, "-C", cacheDir, "usql"], {
    stdio: ["ignore", "inherit", "inherit"],
  });
  const tarCode = await tarProc.exited;
  if (tarCode !== 0) throw new DbenvError(`tar extract failed (exit ${tarCode})`);

  const extracted = `${cacheDir}/usql`;
  // tar writes to extracted name 'usql' directly; rename to ensure final name
  try { renameSync(extracted, destBin); } catch { /* same path */ }
  chmodSync(destBin, 0o755);

  // cleanup
  try { unlinkSync(tmpArchive); } catch { /* best-effort */ }

  process.stdout.write(`✓ installed usql ${USQL_PIN} to ${destBin}\n`);
  process.stdout.write(`add to PATH: export PATH="${cacheDir}:$PATH"\n`);
  return 0;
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
