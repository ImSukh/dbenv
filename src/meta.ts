import type { Backend, MetaResolution } from "./backends/types.ts";

export interface MetaCommand {
  cmd: string;
  args: string[];
}

export function parseMetaCommand(line: string): MetaCommand | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("\\")) return null;
  const parts = trimmed.split(/\s+/);
  return { cmd: parts[0]!, args: parts.slice(1) };
}

export type MetaResult = MetaResolution;

const HELP_HEADER = `Meta-commands:
  \\q, \\quit             exit the REPL
  \\?                     this help
  \\refresh               reload the table catalog and reprint the banner
  \\timing on|off         toggle query timing
  \\x on|off              toggle expanded output
`;

const SQL_META_HELP = `  \\l                     list databases
  \\d [name]              describe relation, or list tables if no name given
  \\dt                    list tables
  \\dn                    list schemas (postgres) / databases (mysql)
  \\du                    list roles (postgres) / users (mysql)
`;

export function dispatchMeta(backend: Backend, mc: MetaCommand): MetaResult {
  switch (mc.cmd) {
    case "\\q":
    case "\\quit":
      return { kind: "exit" };

    case "\\?":
      return { kind: "message", text: helpFor(backend) };

    case "\\refresh":
      return { kind: "refresh" };

    case "\\timing":
      return parseToggle("timing", mc.args[0]);

    case "\\x":
      return parseToggle("expanded", mc.args[0]);
  }

  const handler = backend.metaCommands?.[mc.cmd];
  if (handler) return handler(mc.args);

  return { kind: "error", text: `unknown meta-command: ${mc.cmd}. try \\?` };
}

function helpFor(backend: Backend): string {
  if (!backend.metaCommands || Object.keys(backend.metaCommands).length === 0) {
    return HELP_HEADER;
  }
  return HELP_HEADER + SQL_META_HELP;
}

function parseToggle(
  option: "timing" | "expanded",
  arg: string | undefined
): MetaResult {
  if (arg === undefined) {
    return { kind: "error", text: `\\${option} requires 'on' or 'off'` };
  }
  if (arg === "on") return { kind: "set", option, value: true };
  if (arg === "off") return { kind: "set", option, value: false };
  return { kind: "error", text: `\\${option}: expected on|off, got '${arg}'` };
}
