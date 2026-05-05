import { chmodSync, mkdirSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { normalizeDriver, type SupportedDriver } from "./drivers.ts";
import { DbenvError } from "./errors.ts";
import * as toml from "./toml.ts";

export type Driver = SupportedDriver;

export interface Connection {
  driver: Driver;
  host?: string;
  port?: number;
  user?: string;
  database?: string;
  sslmode?: string;
  params?: Record<string, string>;
}

export interface Config {
  connections: Record<string, Connection>;
}

export function configPath(): string {
  const xdg = Bun.env.XDG_CONFIG_HOME;
  const home = Bun.env.HOME ?? "";
  const base = xdg && xdg.length > 0 ? xdg : `${home}/.config`;
  return `${base}/dbenv/connections.toml`;
}

export async function loadConfig(path: string = configPath()): Promise<Config> {
  const file = Bun.file(path);
  if (!(await file.exists())) return { connections: {} };
  const text = (await file.text()).trim();
  if (text.length === 0) return { connections: {} };
  let parsed: Record<string, unknown>;
  try {
    parsed = toml.parse(text);
  } catch (e) {
    throw new DbenvError(`failed to parse ${path}: ${(e as Error).message}`);
  }
  const raw = parsed.connections;
  if (raw === undefined) return { connections: {} };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new DbenvError(`${path}: [connections] must be a table`);
  }
  const connections: Record<string, Connection> = {};
  for (const [name, entry] of Object.entries(raw)) {
    connections[name] = normalizeConnection(name, entry);
  }
  return { connections };
}

export async function saveConfig(cfg: Config, path: string = configPath()): Promise<void> {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const serializable: Record<string, unknown> = { connections: {} };
  const out = serializable.connections as Record<string, unknown>;
  for (const [name, conn] of Object.entries(cfg.connections).sort(([a], [b]) => a.localeCompare(b))) {
    const entry: Record<string, unknown> = { driver: conn.driver };
    if (conn.host !== undefined) entry.host = conn.host;
    if (conn.port !== undefined) entry.port = conn.port;
    if (conn.user !== undefined) entry.user = conn.user;
    if (conn.database !== undefined) entry.database = conn.database;
    if (conn.sslmode !== undefined) entry.sslmode = conn.sslmode;
    if (conn.params !== undefined && Object.keys(conn.params).length > 0) entry.params = conn.params;
    out[name] = entry;
  }
  const body = toml.stringify(serializable);
  const tmp = `${path}.tmp.${process.pid}`;
  await Bun.write(tmp, body);
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

export function listNames(cfg: Config): string[] {
  return Object.keys(cfg.connections).sort();
}

export function validateConnectionName(name: string): void {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(name)) {
    throw new DbenvError(
      `invalid connection name '${name}': must match [a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}`
    );
  }
}

function normalizeConnection(name: string, entry: unknown): Connection {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    throw new DbenvError(`connection '${name}' must be a table`);
  }
  const e = entry as Record<string, unknown>;
  if (typeof e.driver !== "string") {
    throw new DbenvError(`connection '${name}': missing or non-string 'driver'`);
  }
  let driver: SupportedDriver;
  try {
    driver = normalizeDriver(e.driver);
  } catch (err) {
    throw new DbenvError(
      `connection '${name}': ${(err as Error).message} ` +
        `(remove with: dbenv remove ${name})`,
      { code: "E_UNSUPPORTED_DRIVER", exitCode: 2 }
    );
  }
  const conn: Connection = { driver };
  if (e.host !== undefined) conn.host = assertString(name, "host", e.host);
  if (e.port !== undefined) conn.port = assertInt(name, "port", e.port);
  if (e.user !== undefined) conn.user = assertString(name, "user", e.user);
  if (e.database !== undefined) conn.database = assertString(name, "database", e.database);
  if (e.sslmode !== undefined) conn.sslmode = assertString(name, "sslmode", e.sslmode);
  if (e.params !== undefined) {
    if (typeof e.params !== "object" || e.params === null || Array.isArray(e.params)) {
      throw new DbenvError(`connection '${name}': 'params' must be a table`);
    }
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(e.params as Record<string, unknown>)) {
      if (typeof v !== "string") {
        throw new DbenvError(`connection '${name}': params.${k} must be a string`);
      }
      params[k] = v;
    }
    conn.params = params;
  }
  return conn;
}

function assertString(name: string, field: string, v: unknown): string {
  if (typeof v !== "string") throw new DbenvError(`connection '${name}': '${field}' must be a string`);
  return v;
}

function assertInt(name: string, field: string, v: unknown): number {
  if (typeof v !== "number" || !Number.isInteger(v)) {
    throw new DbenvError(`connection '${name}': '${field}' must be an integer`);
  }
  return v;
}
