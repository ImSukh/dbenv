import { DbenvError } from "./errors.ts";

export type UsqlMode = "exec" | "stdin" | "repl";

export interface UsqlOptions {
  dsn: string;
  mode: UsqlMode;
  sql?: string;
  preScripts?: string[];
  /** If provided, injected into the spawned process env. */
  extraEnv?: Record<string, string>;
}

export const MIN_USQL_VERSION = "0.19.0";

export function requireUsqlBin(): string {
  const bin = Bun.which("usql");
  if (!bin) {
    throw new DbenvError(
      "usql not found in PATH. install: https://github.com/xo/usql   " +
        "(macOS: brew install xo/xo/usql; or run: dbenv doctor --install-usql)",
      { code: "E_NO_USQL", exitCode: 127 }
    );
  }
  return bin;
}

export async function runUsql(opts: UsqlOptions): Promise<number> {
  requireUsqlBin();
  const args = buildArgs(opts);
  const proc = Bun.spawn(["usql", ...args], {
    stdio: ["inherit", "inherit", "inherit"],
    env: { ...Bun.env, ...(opts.extraEnv ?? {}) },
  });
  return await proc.exited;
}

export function buildArgs(opts: UsqlOptions): string[] {
  const args: string[] = [opts.dsn];
  for (const s of opts.preScripts ?? []) {
    args.push("-c", s);
  }
  switch (opts.mode) {
    case "exec":
      if (opts.sql === undefined) throw new DbenvError("usql exec mode requires SQL");
      args.push("-c", opts.sql);
      break;
    case "stdin":
      args.push("-f", "/dev/stdin");
      break;
    case "repl":
      break;
  }
  return args;
}

export async function usqlVersion(): Promise<string | null> {
  if (!Bun.which("usql")) return null;
  const proc = Bun.spawn(["usql", "--version"], { stdio: ["ignore", "pipe", "pipe"] });
  const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  if (code !== 0) return null;
  const m = out.match(/(\d+\.\d+\.\d+)/);
  return m ? m[1]! : out.trim();
}
