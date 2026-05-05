export type CompletionContext =
  | { kind: "meta"; prefix: string }
  | { kind: "table"; prefix: string }
  | { kind: "column"; identifier: string; prefix: string }
  | { kind: "keyword"; prefix: string };

/**
 * Tokens that signal "the next thing the user is typing should be a table name."
 * The trailing `([\w.]*)$` captures the partial table name (possibly empty,
 * possibly schema-qualified like `public.users`).
 */
const TABLE_AFTER_RE = /\b(?:FROM|JOIN|UPDATE|INTO|TABLE)\s+([\w.]*)$/i;

/** `\d <prefix>` and `\dt <prefix>` also expect a table name. */
const META_TABLE_RE = /^\s*\\(?:d|dt)\s+(\S*)$/;

/** `<ident>.<prefix>` at the cursor — column on a table or alias. */
const COLUMN_DOT_RE = /(\w+)\.(\w*)$/;

/**
 * SQL keywords that look like identifiers in `FROM <table> <kw>` position
 * but aren't aliases. Filter them out so `FROM users WHERE` doesn't register
 * `WHERE` as an alias for `users`.
 */
const NON_ALIAS_KEYWORDS = new Set([
  "where", "on", "using", "and", "or", "group", "order", "having",
  "limit", "offset", "left", "right", "inner", "outer", "full", "cross",
  "join", "natural", "set", "values", "returning", "select", "from",
  "as", "with", "union", "intersect", "except",
]);

/**
 * Classify the cursor context so the completer knows what to suggest.
 *
 * `line` should be the full buffered input including any prior continuation
 * lines, so context detection works across multi-line statements.
 */
export function classifyContext(line: string): CompletionContext {
  const trimmed = line.trimStart();
  if (trimmed.startsWith("\\") && !/\s/.test(trimmed)) {
    return { kind: "meta", prefix: trimmed };
  }

  const metaTable = line.match(META_TABLE_RE);
  if (metaTable) {
    return { kind: "table", prefix: metaTable[1] ?? "" };
  }

  // Table context: directly after FROM/JOIN/UPDATE/INTO/TABLE. Greedy [\w.]*
  // captures any schema-qualified prefix the user has typed so far (e.g. "public.us").
  const tableAfter = line.match(TABLE_AFTER_RE);
  if (tableAfter) {
    return { kind: "table", prefix: tableAfter[1] ?? "" };
  }

  // Column context: <ident>.<prefix>. This must come AFTER the table check
  // so `FROM public.us` doesn't get mis-classified as a column lookup.
  const col = line.match(COLUMN_DOT_RE);
  if (col) {
    return { kind: "column", identifier: col[1]!, prefix: col[2]! };
  }

  const tokenMatch = line.match(/(\S*)$/);
  return { kind: "keyword", prefix: tokenMatch?.[1] ?? "" };
}

/**
 * Scan a SQL buffer for `FROM <table>` and `JOIN <table>` clauses, returning
 * a map from alias (or table name) to the full table reference. Used by the
 * completer to resolve `u.<col>` after `FROM users u`.
 *
 * Keys are lowercased for case-insensitive lookup. Values preserve the
 * original case from the buffer (matching what's in the catalog).
 */
export function parseFromAliases(buffer: string): Map<string, string> {
  const map = new Map<string, string>();
  const re = /\b(?:FROM|JOIN)\s+([\w.]+)(?:\s+(?:AS\s+)?(\w+))?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(buffer)) !== null) {
    const table = m[1]!;
    const alias = m[2];
    map.set(table.toLowerCase(), table);
    if (alias && !NON_ALIAS_KEYWORDS.has(alias.toLowerCase())) {
      map.set(alias.toLowerCase(), table);
    }
  }
  return map;
}
