import type { Connection } from "../config.ts";
import { DbenvError } from "../errors.ts";

export function assertString(name: string, field: string, v: unknown): string {
  if (typeof v !== "string") {
    throw new DbenvError(`connection '${name}': '${field}' must be a string`);
  }
  return v;
}

export function assertInt(name: string, field: string, v: unknown): number {
  if (typeof v !== "number" || !Number.isInteger(v)) {
    throw new DbenvError(`connection '${name}': '${field}' must be an integer`);
  }
  return v;
}

export function parseParams(
  name: string,
  v: unknown
): Record<string, string> | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "object" || v === null || Array.isArray(v)) {
    throw new DbenvError(`connection '${name}': 'params' must be a table`);
  }
  const params: Record<string, string> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (typeof val !== "string") {
      throw new DbenvError(`connection '${name}': params.${k} must be a string`);
    }
    params[k] = val;
  }
  return params;
}

/** Standard SQL/network field set: host, port, user, database, sslmode. */
export interface SqlNetworkFields {
  host?: string;
  port?: number;
  user?: string;
  database?: string;
  sslmode?: string;
}

export function parseSqlNetworkFields(
  name: string,
  e: Record<string, unknown>
): SqlNetworkFields {
  const out: SqlNetworkFields = {};
  if (e.host !== undefined) out.host = assertString(name, "host", e.host);
  if (e.port !== undefined) out.port = assertInt(name, "port", e.port);
  if (e.user !== undefined) out.user = assertString(name, "user", e.user);
  if (e.database !== undefined) out.database = assertString(name, "database", e.database);
  if (e.sslmode !== undefined) out.sslmode = assertString(name, "sslmode", e.sslmode);
  return out;
}

export function buildConnection(
  driver: string,
  fields: SqlNetworkFields,
  params?: Record<string, string>
): Connection {
  const conn: Connection = { driver };
  if (fields.host !== undefined) conn.host = fields.host;
  if (fields.port !== undefined) conn.port = fields.port;
  if (fields.user !== undefined) conn.user = fields.user;
  if (fields.database !== undefined) conn.database = fields.database;
  if (fields.sslmode !== undefined) conn.sslmode = fields.sslmode;
  if (params && Object.keys(params).length > 0) conn.params = params;
  return conn;
}
