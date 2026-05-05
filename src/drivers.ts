import { DbenvError } from "./errors.ts";

export type SupportedDriver = "postgres" | "mysql";

export const SUPPORTED_DRIVERS: readonly SupportedDriver[] = ["postgres", "mysql"];

const ALIASES: Record<string, SupportedDriver> = {
  postgres: "postgres",
  postgresql: "postgres",
  pg: "postgres",
  mysql: "mysql",
  mariadb: "mysql",
};

export function normalizeDriver(raw: string): SupportedDriver {
  const key = raw.trim().toLowerCase();
  const norm = ALIASES[key];
  if (!norm) {
    throw new DbenvError(
      `driver '${raw}' is not supported. dbenv handles postgres and mysql only ` +
        `(aliases: postgresql, pg, mariadb). ` +
        `previously supported drivers (sqlite3, mssql, oracle, cockroachdb, clickhouse, snowflake) ` +
        `were dropped in v0.2 — use a dedicated client for those.`,
      { code: "E_UNSUPPORTED_DRIVER", exitCode: 2 }
    );
  }
  return norm;
}

export function assertSupported(raw: string): SupportedDriver {
  return normalizeDriver(raw);
}

export function defaultPort(driver: SupportedDriver): number {
  return driver === "postgres" ? 5432 : 3306;
}
