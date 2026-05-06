export const RESERVED_SUBCOMMANDS = new Set<string>([
  "init",
  "add",
  "edit",
  "remove",
  "rm",
  "list",
  "ls",
  "current",
  "test",
  "doctor",
  "self-update",
  "help",
  "version",
]);

const SQL_KEYWORDS =
  "select|insert|update|delete|with|create|drop|alter|truncate|begin|commit|rollback|explain|grant|revoke|show|use|set|values|call|merge|vacuum|analyze";

const SQL_LEAD_RE = new RegExp(`^\\s*(${SQL_KEYWORDS})\\b`, "i");

export type Classification =
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "repl" }
  | { kind: "stdin" }
  | { kind: "sql"; sql: string }
  | { kind: "subcommand"; name: string; args: string[] }
  | { kind: "error"; message: string };

export interface ClassifyInput {
  args: string[];
  stdinIsTty: boolean;
}

export function classify({ args, stdinIsTty }: ClassifyInput): Classification {
  if (args.length === 0) {
    return stdinIsTty ? { kind: "repl" } : { kind: "stdin" };
  }

  const first = args[0]!;
  if (first === "-h" || first === "--help") return { kind: "help" };
  if (first === "-V" || first === "--version") return { kind: "version" };

  const joined = args.join(" ");
  if (SQL_LEAD_RE.test(joined)) return { kind: "sql", sql: joined };

  const token = first.toLowerCase();
  if (RESERVED_SUBCOMMANDS.has(token)) {
    return { kind: "subcommand", name: token, args: args.slice(1) };
  }

  if (first.startsWith("-")) {
    return { kind: "error", message: `unknown global flag: ${first}` };
  }

  return { kind: "sql", sql: joined };
}

export interface FlagSpec {
  /** `--name` style. No leading dashes. Short aliases separated by `|`. Example: "name|n". */
  name: string;
  /** Collect subsequent value? Default true. false = boolean switch. */
  value?: boolean;
  /** Short aliases. Example: ["n"]. */
  short?: string[];
}

export interface ParsedFlags {
  flags: Record<string, string | boolean>;
  positional: string[];
  unknown: string[];
}

export function parseFlags(args: string[], specs: FlagSpec[]): ParsedFlags {
  const byName = new Map<string, FlagSpec>();
  for (const s of specs) {
    byName.set(s.name, s);
    for (const sh of s.short ?? []) byName.set(sh, s);
  }

  const flags: Record<string, string | boolean> = {};
  const positional: string[] = [];
  const unknown: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--") {
      positional.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const key = eq >= 0 ? a.slice(2, eq) : a.slice(2);
      const inline = eq >= 0 ? a.slice(eq + 1) : undefined;
      const spec = byName.get(key);
      if (!spec) {
        unknown.push(a);
        continue;
      }
      if (spec.value === false) {
        flags[spec.name] = true;
      } else if (inline !== undefined) {
        flags[spec.name] = inline;
      } else if (i + 1 < args.length) {
        flags[spec.name] = args[++i]!;
      } else {
        flags[spec.name] = "";
      }
    } else if (a.startsWith("-") && a.length > 1) {
      const key = a.slice(1);
      const spec = byName.get(key);
      if (!spec) {
        unknown.push(a);
        continue;
      }
      if (spec.value === false) {
        flags[spec.name] = true;
      } else if (i + 1 < args.length) {
        flags[spec.name] = args[++i]!;
      } else {
        flags[spec.name] = "";
      }
    } else {
      positional.push(a);
    }
  }

  return { flags, positional, unknown };
}
