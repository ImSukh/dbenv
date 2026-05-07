import type { Result } from "./backends/types.ts";

export type Row = Record<string, unknown>;

const MAX_COL_WIDTH = 80;
const MAX_BYTES_RENDERED = 32;

export function renderValue(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "t" : "f";
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : v.toString();
  if (typeof v === "string") return v;
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Uint8Array) return renderBytes(v);
  if (ArrayBuffer.isView(v)) return renderBytes(new Uint8Array((v as ArrayBufferView).buffer));
  if (v instanceof ArrayBuffer) return renderBytes(new Uint8Array(v));
  if (typeof v === "object") {
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  }
  return String(v);
}

function renderBytes(bytes: Uint8Array): string {
  const slice = bytes.subarray(0, MAX_BYTES_RENDERED);
  let hex = "";
  for (const b of slice) hex += b.toString(16).padStart(2, "0");
  return bytes.length > MAX_BYTES_RENDERED ? `\\x${hex}…` : `\\x${hex}`;
}

export function rowCountFooter(n: number): string {
  return `(${n} row${n === 1 ? "" : "s"})`;
}

export interface RenderOptions {
  maxColumnWidth?: number;
  /** If true, emit `Result` as a single JSON object instead of an ASCII table. */
  json?: boolean;
}

/**
 * Render a backend Result. SQL backends emit shape="rows" (existing tabular
 * output, identical to today). Non-tabular backends (future Mongo/Dynamo)
 * emit shape="documents" or "scalar".
 */
export function renderResult(result: Result, options: RenderOptions = {}): string {
  if (options.json) return renderJson(result);
  switch (result.shape) {
    case "rows":
      return renderTable(result.rows, result.columns, options);
    case "documents":
      return renderDocuments(result.documents ?? []);
    case "scalar": {
      const v = result.rows[0]?.[result.columns[0] ?? ""];
      return v === undefined ? "" : renderValue(v) + "\n";
    }
    case "empty":
      return rowCountFooter(0) + "\n";
  }
}

function renderJson(result: Result): string {
  const out: Record<string, unknown> = {
    columns: result.columns,
    rows: result.rows,
  };
  if (result.documents !== undefined) out.documents = result.documents;
  if (result.meta !== undefined && Object.keys(result.meta).length > 0) {
    out.meta = result.meta;
  }
  return JSON.stringify(out, jsonReplacer) + "\n";
}

/**
 * JSON.stringify replacer that handles types `JSON.stringify` doesn't natively
 * cover but row decoders may emit: bigint → string (lossless), Date → ISO,
 * Uint8Array/ArrayBuffer → base64, Map/Set → object/array.
 */
function jsonReplacer(_key: string, value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Uint8Array) return Buffer.from(value).toString("base64");
  if (value instanceof ArrayBuffer) {
    return Buffer.from(new Uint8Array(value)).toString("base64");
  }
  if (value instanceof Map) {
    const obj: Record<string, unknown> = {};
    for (const [k, v] of value.entries()) obj[String(k)] = v;
    return obj;
  }
  if (value instanceof Set) return [...value];
  return value;
}

function renderDocuments(docs: ReadonlyArray<Record<string, unknown>>): string {
  if (docs.length === 0) return rowCountFooter(0) + "\n";
  let out = "";
  docs.forEach((doc, i) => {
    out += `-[ record ${i + 1} ]${"-".repeat(40)}\n`;
    for (const [k, v] of Object.entries(doc)) {
      out += `${k} | ${renderValue(v)}\n`;
    }
  });
  out += rowCountFooter(docs.length) + "\n";
  return out;
}

export function renderTable(
  rows: ReadonlyArray<Row>,
  columns?: readonly string[],
  options: RenderOptions = {}
): string {
  const cap = options.maxColumnWidth ?? MAX_COL_WIDTH;
  const cols = columns && columns.length > 0
    ? [...columns]
    : rows.length > 0
      ? Object.keys(rows[0]!)
      : [];

  if (cols.length === 0) {
    return rowCountFooter(rows.length) + "\n";
  }

  const cells: string[][] = rows.map((row) => cols.map((c) => renderValue(row[c])));
  const widths = cols.map((name, i) => {
    let w = name.length;
    for (const r of cells) {
      const len = visualWidth(r[i] ?? "");
      if (len > w) w = len;
    }
    return Math.min(w, cap);
  });

  const numericByCol = cols.map((_, i) => isNumericColumn(cells.map((r) => r[i] ?? "")));

  let out = "";
  out += " " + cols.map((name, i) => centerPad(name, widths[i]!)).join(" | ") + "\n";
  out += widths.map((w) => "-".repeat(w + 2)).join("+") + "\n";

  for (const r of cells) {
    out += renderRow(r, widths, numericByCol) + "\n";
  }

  out += rowCountFooter(rows.length) + "\n";
  return out;
}

function renderRow(cells: string[], widths: number[], numeric: boolean[]): string {
  const wrapped = cells.map((cell, i) => wrapCell(cell, widths[i]!));
  const lineCount = Math.max(...wrapped.map((w) => w.length));
  const lines: string[] = [];
  for (let line = 0; line < lineCount; line++) {
    const parts = wrapped.map((w, i) => {
      const seg = w[line] ?? "";
      return numeric[i] ? leftPad(seg, widths[i]!) : rightPad(seg, widths[i]!);
    });
    lines.push(" " + parts.join(" | "));
  }
  return lines.join("\n");
}

function wrapCell(text: string, width: number): string[] {
  if (text.length === 0) return [""];
  const lines: string[] = [];
  for (const physical of text.split("\n")) {
    if (physical.length === 0) {
      lines.push("");
      continue;
    }
    for (let i = 0; i < physical.length; i += width) {
      lines.push(physical.slice(i, i + width));
    }
  }
  return lines;
}

function visualWidth(s: string): number {
  let max = 0;
  for (const line of s.split("\n")) {
    if (line.length > max) max = line.length;
  }
  return max;
}

function isNumericColumn(values: string[]): boolean {
  let hasValue = false;
  for (const v of values) {
    if (v === "") continue;
    if (!/^-?\d+(\.\d+)?$/.test(v)) return false;
    hasValue = true;
  }
  return hasValue;
}

function centerPad(s: string, width: number): string {
  if (s.length >= width) return s.slice(0, width);
  const total = width - s.length;
  const left = Math.floor(total / 2);
  return " ".repeat(left) + s + " ".repeat(total - left);
}

function rightPad(s: string, width: number): string {
  if (s.length >= width) return s;
  return s + " ".repeat(width - s.length);
}

function leftPad(s: string, width: number): string {
  if (s.length >= width) return s;
  return " ".repeat(width - s.length) + s;
}
