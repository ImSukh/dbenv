import { DbenvError } from "../errors.ts";
import { bigqueryBackend } from "./bigquery.ts";
import { mysqlBackend } from "./mysql.ts";
import { postgresBackend } from "./postgres.ts";
import type { Backend, DriverId } from "./types.ts";

const REGISTRY = new Map<DriverId, Backend>();
const ALIAS_TO_ID = new Map<string, DriverId>();

function registerBackend(b: Backend): void {
  REGISTRY.set(b.id, b);
  ALIAS_TO_ID.set(b.id, b.id);
  for (const alias of b.aliases) ALIAS_TO_ID.set(alias.toLowerCase(), b.id);
}

registerBackend(postgresBackend);
registerBackend(mysqlBackend);
registerBackend(bigqueryBackend);

/** Look up a backend by id or alias. Throws DbenvError if unknown. */
export function getBackend(driver: string): Backend {
  const id = ALIAS_TO_ID.get(driver.trim().toLowerCase());
  const b = id ? REGISTRY.get(id) : undefined;
  if (!b) {
    const supported = [...REGISTRY.keys()].sort().join(", ");
    throw new DbenvError(
      `driver '${driver}' is not supported. dbenv handles: ${supported}. ` +
        `previously supported drivers (sqlite3, mssql, oracle, cockroachdb, clickhouse, snowflake) ` +
        `were dropped in v0.2 — use a dedicated client for those.`,
      { code: "E_UNSUPPORTED_DRIVER", exitCode: 2 }
    );
  }
  return b;
}

/** Try to look up a backend without throwing. */
export function tryGetBackend(driver: string): Backend | undefined {
  const id = ALIAS_TO_ID.get(driver.trim().toLowerCase());
  return id ? REGISTRY.get(id) : undefined;
}

/** Resolve a driver alias to its canonical id. Throws if unknown. */
export function normalizeDriver(raw: string): DriverId {
  return getBackend(raw).id;
}

/** All registered backend ids in insertion order. */
export function listBackends(): readonly Backend[] {
  return [...REGISTRY.values()];
}

/** Sorted list of canonical driver ids — for help text and add prompts. */
export function listDriverIds(): readonly DriverId[] {
  return [...REGISTRY.keys()].sort();
}
