declare const DBENV_VERSION: string | undefined;

export const REPO = "ImSukh/dbenv";

/** Returns the build-time injected version, or null in source/dev mode. */
export function currentVersion(): string | null {
  if (typeof DBENV_VERSION === "undefined") return null;
  if (!DBENV_VERSION || DBENV_VERSION === "0.0.0") return null;
  return DBENV_VERSION;
}

/** True when running a `bun build --compile` single-file executable. */
export function isCompiledBinary(): boolean {
  return Bun.main.startsWith("/$bunfs");
}

/**
 * Compare two semver-ish strings. Returns negative/zero/positive like strcmp.
 * Strips a leading 'v'. Non-numeric segments collapse to 0.
 */
export function compareVersions(a: string, b: string): number {
  const norm = (s: string) =>
    s.replace(/^v/, "").split(".").map((p) => {
      const n = parseInt(p, 10);
      return Number.isFinite(n) ? n : 0;
    });
  const pa = norm(a);
  const pb = norm(b);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const ai = pa[i] ?? 0;
    const bi = pb[i] ?? 0;
    if (ai !== bi) return ai - bi;
  }
  return 0;
}

/** Fetch the latest published release tag from GitHub. Times out on slow networks. */
export async function fetchLatestTag(timeoutMs = 3000): Promise<string> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      signal: ctrl.signal,
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`);
    const body = (await res.json()) as { tag_name?: unknown };
    if (typeof body.tag_name !== "string" || body.tag_name.length === 0) {
      throw new Error("GitHub API: missing tag_name");
    }
    return body.tag_name;
  } finally {
    clearTimeout(t);
  }
}
