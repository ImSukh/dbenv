import { statSync } from "node:fs";
import { loadConfig, configPath } from "../config.ts";
import { parseFlags } from "../dispatch.ts";

const MIN_BUN = "1.2.21";

export async function runDoctor(args: string[]): Promise<number> {
  const { flags } = parseFlags(args, [{ name: "json", value: false }]);

  let ok = true;
  const report: Record<string, unknown> = {};

  const bunV = Bun.version;
  report.bun_version = bunV;
  if (compareVersions(bunV, MIN_BUN) < 0) {
    ok = false;
    line(`✗ bun ${bunV} is below minimum ${MIN_BUN} (Bun.sql with mysql support)`);
  } else {
    line(`✓ bun ${bunV}`);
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

  if (flags.json) {
    report.ok = ok;
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  }

  return ok ? 0 : 1;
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
