import { chmodSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { parseFlags } from "../dispatch.ts";
import { DbenvError } from "../errors.ts";
import {
  compareVersions,
  currentVersion,
  fetchLatestTag,
  isCompiledBinary,
  REPO,
} from "../version-check.ts";

interface Platform {
  asset: string;
}

function detectPlatform(): Platform {
  const os = process.platform;
  const arch = process.arch;
  if (os !== "linux" && os !== "darwin") {
    throw new DbenvError(`self-update: unsupported OS '${os}'`);
  }
  if (arch !== "x64" && arch !== "arm64") {
    throw new DbenvError(`self-update: unsupported architecture '${arch}'`);
  }
  if (os === "darwin" && arch === "x64") {
    throw new DbenvError(
      "self-update: darwin-x64 prebuilt binaries are temporarily unavailable. " +
        `build from source: git clone https://github.com/${REPO}.git && cd dbenv && bun install && bun run build`
    );
  }
  return { asset: `dbenv-${os}-${arch}` };
}

export async function runSelfUpdate(args: string[]): Promise<number> {
  const { flags } = parseFlags(args, [
    { name: "version" },
    { name: "check", value: false },
    { name: "yes", short: ["y"], value: false },
  ]);

  if (!isCompiledBinary()) {
    throw new DbenvError(
      "self-update is only available for the compiled binary. " +
        "for source installs, run: git pull && bun run build"
    );
  }

  const current = currentVersion();
  if (current === null) {
    throw new DbenvError(
      "self-update: this binary has no embedded version. install via the install script."
    );
  }

  let targetTag: string;
  try {
    targetTag = (flags.version as string | undefined) ?? (await fetchLatestTag(5000));
  } catch (e) {
    throw new DbenvError(`self-update: ${(e as Error).message}`);
  }
  const targetVersion = targetTag.replace(/^v/, "");

  const cmp = compareVersions(targetVersion, current);

  if (flags.check) {
    if (cmp > 0) {
      process.stdout.write(`! update available: ${targetTag} (current: v${current})\n`);
      return 0;
    }
    process.stdout.write(`✓ up to date (v${current})\n`);
    return 0;
  }

  if (cmp === 0 && !flags.version) {
    process.stdout.write(`✓ already up to date (v${current})\n`);
    return 0;
  }

  const platform = detectPlatform();
  const exe = process.execPath;

  process.stdout.write(`current: v${current}\n`);
  process.stdout.write(`target:  ${targetTag}\n`);
  process.stdout.write(`→ downloading ${platform.asset}...\n`);

  const binUrl = `https://github.com/${REPO}/releases/download/${targetTag}/${platform.asset}`;
  const shaUrl = `${binUrl}.sha256`;

  const [binRes, shaRes] = await Promise.all([fetch(binUrl), fetch(shaUrl)]);
  if (!binRes.ok) {
    throw new DbenvError(
      `self-update: download ${binUrl} failed (HTTP ${binRes.status})`
    );
  }
  if (!shaRes.ok) {
    throw new DbenvError(
      `self-update: download ${shaUrl} failed (HTTP ${shaRes.status})`
    );
  }
  const expected = (await shaRes.text()).trim().split(/\s+/)[0] ?? "";

  const buffer = await binRes.arrayBuffer();
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(new Uint8Array(buffer));
  const actual = hasher.digest("hex");
  if (expected !== actual) {
    throw new DbenvError(
      `self-update: checksum mismatch (expected ${expected}, got ${actual})`
    );
  }

  // Write to a sibling tmp path, chmod, then rename atomically over the running
  // binary. On Linux/macOS the rename swaps inodes; the running process keeps
  // executing the old text via its already-mapped inode.
  const tmp = `${exe}.update.${process.pid}`;
  await Bun.write(tmp, buffer);
  chmodSync(tmp, 0o755);
  try {
    renameSync(tmp, exe);
  } catch (e) {
    const err = e as Error & { code?: string };
    // Cleanup tmp on failure.
    try {
      Bun.spawnSync(["rm", "-f", tmp]);
    } catch {
      /* best effort */
    }
    if (err.code === "EACCES" || err.code === "EPERM") {
      throw new DbenvError(
        `self-update: ${exe} is not writable (${err.code}). ` +
          `re-run with sudo, or re-install via:\n` +
          `  curl -fsSL https://raw.githubusercontent.com/${REPO}/main/scripts/install.sh | sh`
      );
    }
    throw new DbenvError(`self-update: rename failed: ${err.message}`);
  }

  process.stdout.write(`✓ updated to ${targetTag} → ${exe}\n`);
  return 0;
}

/** Used by `dbenv current` / shell completions to know the install dir. */
export function installDir(): string {
  return dirname(process.execPath);
}
