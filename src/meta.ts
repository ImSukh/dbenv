import type { SupportedDriver } from "./drivers.ts";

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

export type MetaResult =
  | { kind: "exit" }
  | { kind: "query"; sql: string }
  | { kind: "message"; text: string }
  | { kind: "error"; text: string }
  | { kind: "set"; option: "timing" | "expanded"; value: boolean }
  | { kind: "refresh" };

const HELP = `Meta-commands:
  \\q, \\quit             exit the REPL
  \\?                     this help
  \\l                     list databases
  \\d [name]              describe relation, or list tables if no name given
  \\dt                    list tables
  \\dn                    list schemas (postgres) / databases (mysql)
  \\du                    list roles (postgres) / users (mysql)
  \\refresh               reload the table catalog and reprint the banner
  \\timing on|off         toggle query timing
  \\x on|off              toggle expanded output
`;

export function dispatchMeta(driver: SupportedDriver, mc: MetaCommand): MetaResult {
  switch (mc.cmd) {
    case "\\q":
    case "\\quit":
      return { kind: "exit" };

    case "\\?":
      return { kind: "message", text: HELP };

    case "\\l":
      return { kind: "query", sql: catalogListDatabases(driver) };

    case "\\d": {
      const name = mc.args[0];
      if (name === undefined) return { kind: "query", sql: catalogListTables(driver) };
      return { kind: "query", sql: catalogDescribe(driver, name) };
    }

    case "\\dt":
      return { kind: "query", sql: catalogListTables(driver) };

    case "\\dn":
      return { kind: "query", sql: catalogListSchemas(driver) };

    case "\\du":
      return { kind: "query", sql: catalogListRoles(driver) };

    case "\\refresh":
      return { kind: "refresh" };

    case "\\timing":
      return parseToggle("timing", mc.args[0]);

    case "\\x":
      return parseToggle("expanded", mc.args[0]);

    default:
      return { kind: "error", text: `unknown meta-command: ${mc.cmd}. try \\?` };
  }
}

function parseToggle(option: "timing" | "expanded", arg: string | undefined): MetaResult {
  if (arg === undefined) {
    return { kind: "error", text: `\\${option} requires 'on' or 'off'` };
  }
  if (arg === "on") return { kind: "set", option, value: true };
  if (arg === "off") return { kind: "set", option, value: false };
  return { kind: "error", text: `\\${option}: expected on|off, got '${arg}'` };
}

function catalogListDatabases(driver: SupportedDriver): string {
  if (driver === "postgres") {
    return "SELECT datname AS name FROM pg_database WHERE datistemplate = false ORDER BY datname";
  }
  return "SHOW DATABASES";
}

function catalogListTables(driver: SupportedDriver): string {
  if (driver === "postgres") {
    return (
      "SELECT schemaname AS schema, tablename AS name FROM pg_tables " +
      "WHERE schemaname NOT IN ('pg_catalog','information_schema') " +
      "ORDER BY schemaname, tablename"
    );
  }
  return (
    "SELECT table_schema AS `schema`, table_name AS `name` FROM information_schema.tables " +
    "WHERE table_schema = DATABASE() ORDER BY table_name"
  );
}

function catalogListSchemas(driver: SupportedDriver): string {
  if (driver === "postgres") {
    return (
      "SELECT nspname AS name FROM pg_namespace " +
      "WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema' " +
      "ORDER BY nspname"
    );
  }
  return "SHOW DATABASES";
}

function catalogListRoles(driver: SupportedDriver): string {
  if (driver === "postgres") {
    return "SELECT rolname AS name, rolsuper AS super, rolcanlogin AS can_login FROM pg_roles ORDER BY rolname";
  }
  return "SELECT user, host FROM mysql.user ORDER BY user, host";
}

function catalogDescribe(driver: SupportedDriver, name: string): string {
  // Strip optional schema prefix for the simple case: schema.table
  const safe = name.replace(/[^A-Za-z0-9_$.]/g, "");
  if (driver === "postgres") {
    const [schema, rel] = safe.includes(".") ? safe.split(".", 2) : [null, safe];
    const schemaClause = schema
      ? `AND n.nspname = '${schema}'`
      : "AND n.nspname NOT IN ('pg_catalog','information_schema')";
    return (
      "SELECT a.attname AS column_name, " +
      "format_type(a.atttypid, a.atttypmod) AS type, " +
      "NOT a.attnotnull AS nullable " +
      "FROM pg_attribute a " +
      "JOIN pg_class c ON c.oid = a.attrelid " +
      "JOIN pg_namespace n ON n.oid = c.relnamespace " +
      `WHERE c.relname = '${rel}' ${schemaClause} ` +
      "AND a.attnum > 0 AND NOT a.attisdropped " +
      "ORDER BY a.attnum"
    );
  }
  return `DESCRIBE \`${safe}\``;
}
