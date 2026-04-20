import { DbenvError } from "./errors.ts";
import * as toml from "./toml.ts";

export interface DbenvFile {
  connection: string;
  schema?: string;
  role?: string;
  search_path?: string;
}

export async function loadDbenvFile(cwd: string): Promise<DbenvFile | null> {
  const path = `${cwd}/.dbenv`;
  const f = Bun.file(path);
  if (!(await f.exists())) return null;
  return parseDbenvText(await f.text(), path);
}

export function parseDbenvText(text: string, source = "<string>"): DbenvFile | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;

  const looksTomlish = /^[A-Za-z_][A-Za-z0-9_]*\s*=/m.test(trimmed);
  if (!looksTomlish) {
    const firstLine = trimmed.split("\n", 1)[0]!.trim();
    return { connection: firstLine };
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = toml.parse(trimmed);
  } catch (e) {
    throw new DbenvError(`${source}: invalid TOML: ${(e as Error).message}`);
  }
  const connection = parsed.connection;
  if (typeof connection !== "string" || connection.length === 0) {
    throw new DbenvError(`${source}: missing or non-string 'connection'`);
  }
  const out: DbenvFile = { connection };
  if (parsed.schema !== undefined) {
    if (typeof parsed.schema !== "string") throw new DbenvError(`${source}: 'schema' must be a string`);
    out.schema = parsed.schema;
  }
  if (parsed.role !== undefined) {
    if (typeof parsed.role !== "string") throw new DbenvError(`${source}: 'role' must be a string`);
    out.role = parsed.role;
  }
  if (parsed.search_path !== undefined) {
    if (typeof parsed.search_path !== "string") {
      throw new DbenvError(`${source}: 'search_path' must be a string`);
    }
    out.search_path = parsed.search_path;
  }
  return out;
}
