export type CompletionContext =
  | { kind: "meta"; prefix: string }
  | { kind: "table"; prefix: string }
  | { kind: "keyword"; prefix: string };

/**
 * Tokens that signal "the next thing the user is typing should be a table name."
 * The trailing `(\S*)$` captures whatever partial table name has been typed so far
 * (possibly empty when the user just typed `FROM ` and a space).
 */
const TABLE_AFTER_RE = /\b(?:FROM|JOIN|UPDATE|INTO|TABLE)\s+(\S*)$/i;

/** `\d <prefix>` and `\dt <prefix>` also expect a table name. */
const META_TABLE_RE = /^\s*\\(?:d|dt)\s+(\S*)$/;

/**
 * Classify the cursor context so the completer knows what to suggest.
 *
 * - `meta`: the user is typing a backslash command itself (no spaces yet) — suggest meta-commands.
 * - `table`: the user is typing in a position where a table name belongs.
 * - `keyword`: anything else — fall back to the SQL keyword list.
 *
 * `line` should be the full buffered input including any prior continuation lines,
 * so context detection works across multi-line statements.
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

  const tableMatch = line.match(TABLE_AFTER_RE);
  if (tableMatch) {
    return { kind: "table", prefix: tableMatch[1] ?? "" };
  }

  const tokenMatch = line.match(/(\S*)$/);
  return { kind: "keyword", prefix: tokenMatch?.[1] ?? "" };
}
