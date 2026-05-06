import { DbenvError } from "../errors.ts";

/** Default SQL keyword set for tab completion. Covers psql/mysql usage. */
export const SQL_KEYWORDS: readonly string[] = [
  "select", "from", "where", "and", "or", "not", "in", "is", "null",
  "insert", "into", "values", "update", "set", "delete",
  "create", "table", "index", "view", "drop", "alter", "add", "column",
  "join", "left", "right", "inner", "outer", "on", "using",
  "group", "by", "order", "limit", "offset", "having", "distinct",
  "case", "when", "then", "else", "end",
  "begin", "commit", "rollback", "savepoint",
  "with", "as", "union", "all", "intersect", "except",
  "primary", "key", "foreign", "references", "unique", "default",
  "true", "false", "asc", "desc", "between", "like", "ilike",
  "explain", "analyze", "show", "use",
];

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_$]*$/;

export function quoteIdentPg(ident: string): string {
  if (!IDENT_RE.test(ident)) {
    throw new DbenvError(
      `invalid SQL identifier '${ident}': must match [A-Za-z_][A-Za-z0-9_$]*`
    );
  }
  return `"${ident}"`;
}

export function quoteIdentMysql(ident: string): string {
  if (!IDENT_RE.test(ident)) {
    throw new DbenvError(
      `invalid SQL identifier '${ident}': must match [A-Za-z_][A-Za-z0-9_$]*`
    );
  }
  return "`" + ident + "`";
}

export interface SplitResult {
  statements: string[];
  trailing: string;
}

/**
 * Split a SQL buffer into statements at top-level semicolons. Respects
 * single/double/backtick strings, line + block comments, and postgres
 * dollar quotes (tagged and untagged). Postgres-flavored superset is
 * harmless for mysql since mysql doesn't use `$$`.
 */
export function splitStatements(text: string): SplitResult {
  const statements: string[] = [];
  let start = 0;
  let i = 0;
  type State = "default" | "sq" | "dq" | "bt" | "lc" | "bc";
  let state: State = "default";
  let dollarTag: string | null = null;

  while (i < text.length) {
    const c = text[i]!;
    const next = text[i + 1];

    if (dollarTag !== null) {
      const close = `$${dollarTag}$`;
      if (text.startsWith(close, i)) {
        i += close.length;
        dollarTag = null;
        continue;
      }
      i++;
      continue;
    }

    if (state === "sq") {
      if (c === "'") {
        if (next === "'") {
          i += 2;
          continue;
        }
        state = "default";
      }
      i++;
      continue;
    }
    if (state === "dq") {
      if (c === '"') {
        if (next === '"') {
          i += 2;
          continue;
        }
        state = "default";
      }
      i++;
      continue;
    }
    if (state === "bt") {
      if (c === "`") state = "default";
      i++;
      continue;
    }
    if (state === "lc") {
      if (c === "\n") state = "default";
      i++;
      continue;
    }
    if (state === "bc") {
      if (c === "*" && next === "/") {
        state = "default";
        i += 2;
        continue;
      }
      i++;
      continue;
    }

    // default state
    if (c === "'") {
      state = "sq";
      i++;
      continue;
    }
    if (c === '"') {
      state = "dq";
      i++;
      continue;
    }
    if (c === "`") {
      state = "bt";
      i++;
      continue;
    }
    if (c === "-" && next === "-") {
      state = "lc";
      i += 2;
      continue;
    }
    if (c === "/" && next === "*") {
      state = "bc";
      i += 2;
      continue;
    }
    if (c === "$") {
      const m = text.slice(i).match(/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/);
      if (m) {
        dollarTag = m[1] ?? "";
        i += m[0].length;
        continue;
      }
    }
    if (c === ";") {
      statements.push(text.slice(start, i + 1));
      i++;
      start = i;
      continue;
    }
    i++;
  }

  return { statements, trailing: text.slice(start) };
}

export function isStatementComplete(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return false;
  const { statements, trailing } = splitStatements(text);
  return statements.length > 0 && trailing.trim().length === 0;
}

// Re-export completion helpers so SQL backends can reference them via sqlDefaults.
export { classifyContext, parseFromAliases } from "../completion.ts";
