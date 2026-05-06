import { normalizeDriver, tryGetBackend } from "./backends/registry.ts";
import type { DriverId } from "./backends/types.ts";
import { DbenvError } from "./errors.ts";
import * as toml from "./toml.ts";

/** Standard fields recognized at the top level of an inline `.dbenv` block. */
const STANDARD_FIELDS = new Set([
  "connection",
  "schema",
  "role",
  "search_path",
  "driver",
  "host",
  "port",
  "user",
  "database",
  "sslmode",
  "params",
]);

export interface DbenvFile {
  connection: string;
  // .dbenv overrides applied on top of a connections.toml lookup.
  schema?: string;
  role?: string;
  search_path?: string;
  // Optional inline connection definition. When `driver` is set, the .dbenv
  // is treated as self-contained and the connections.toml lookup is skipped.
  driver?: DriverId;
  host?: string;
  port?: number;
  user?: string;
  database?: string;
  sslmode?: string;
  params?: Record<string, string>;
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

  if (parsed.driver !== undefined) {
    if (typeof parsed.driver !== "string") throw new DbenvError(`${source}: 'driver' must be a string`);
    if (!tryGetBackend(parsed.driver)) {
      throw new DbenvError(`${source}: driver '${parsed.driver}' is not supported`);
    }
    try {
      out.driver = normalizeDriver(parsed.driver);
    } catch (e) {
      throw new DbenvError(`${source}: ${(e as Error).message}`);
    }
  }
  if (parsed.host !== undefined) {
    if (typeof parsed.host !== "string") throw new DbenvError(`${source}: 'host' must be a string`);
    out.host = parsed.host;
  }
  if (parsed.port !== undefined) {
    if (typeof parsed.port !== "number" || !Number.isInteger(parsed.port)) {
      throw new DbenvError(`${source}: 'port' must be an integer`);
    }
    out.port = parsed.port;
  }
  if (parsed.user !== undefined) {
    if (typeof parsed.user !== "string") throw new DbenvError(`${source}: 'user' must be a string`);
    out.user = parsed.user;
  }
  if (parsed.database !== undefined) {
    if (typeof parsed.database !== "string") throw new DbenvError(`${source}: 'database' must be a string`);
    out.database = parsed.database;
  }
  if (parsed.sslmode !== undefined) {
    if (typeof parsed.sslmode !== "string") throw new DbenvError(`${source}: 'sslmode' must be a string`);
    out.sslmode = parsed.sslmode;
  }

  // Backend-specific keys: explicit `params` table OR top-level keys we don't recognize.
  // Top-level pass-through keeps inline `.dbenv` ergonomic for new backends without
  // needing a `[params]` section. String-typed values only.
  const params: Record<string, string> = {};
  if (parsed.params !== undefined) {
    if (typeof parsed.params !== "object" || parsed.params === null || Array.isArray(parsed.params)) {
      throw new DbenvError(`${source}: 'params' must be a table`);
    }
    for (const [k, v] of Object.entries(parsed.params as Record<string, unknown>)) {
      if (typeof v !== "string") throw new DbenvError(`${source}: params.${k} must be a string`);
      params[k] = v;
    }
  }
  for (const [k, v] of Object.entries(parsed)) {
    if (STANDARD_FIELDS.has(k)) continue;
    if (typeof v !== "string") {
      throw new DbenvError(
        `${source}: unrecognized key '${k}' must be a string ` +
          `(backend-specific keys are passed into params)`
      );
    }
    params[k] = v;
  }
  if (Object.keys(params).length > 0) out.params = params;

  return out;
}
