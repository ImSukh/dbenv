import type { Connection } from "../config.ts";
import { parseFlags } from "../dispatch.ts";
import { resolve } from "../resolve.ts";

export async function runCurrent(args: string[]): Promise<number> {
  const { flags } = parseFlags(args, [
    { name: "dsn", value: false },
    { name: "unsafe-show-password", value: false },
    { name: "json", value: false },
  ]);

  const r = await resolve();

  if (flags.json) {
    const dsnString = describeTarget(r.conn, r.password, !!flags["unsafe-show-password"]);
    process.stdout.write(
      JSON.stringify(
        {
          name: r.name,
          driver: r.conn.driver,
          host: r.conn.host ?? null,
          port: r.conn.port ?? null,
          user: r.conn.user ?? null,
          database: r.conn.database ?? null,
          has_password: r.password !== null,
          dsn: dsnString,
        },
        null,
        2
      ) + "\n"
    );
    return 0;
  }

  if (flags.dsn) {
    process.stdout.write(
      describeTarget(r.conn, r.password, !!flags["unsafe-show-password"]) + "\n"
    );
    return 0;
  }

  const pwFlag = r.password !== null ? "✓" : "✗";
  process.stdout.write(`name:      ${r.name}\n`);
  process.stdout.write(`driver:    ${r.conn.driver}\n`);
  if (r.conn.host) process.stdout.write(`host:      ${r.conn.host}${r.conn.port ? `:${r.conn.port}` : ""}\n`);
  if (r.conn.user) process.stdout.write(`user:      ${r.conn.user}\n`);
  if (r.conn.database) process.stdout.write(`database:  ${r.conn.database}\n`);
  if (r.conn.sslmode) process.stdout.write(`sslmode:   ${r.conn.sslmode}\n`);
  if (r.overrides.schema) process.stdout.write(`schema:    ${r.overrides.schema}\n`);
  if (r.overrides.role) process.stdout.write(`role:      ${r.overrides.role}\n`);
  process.stdout.write(`password:  ${pwFlag} (keychain or env)\n`);
  return 0;
}

function describeTarget(conn: Connection, password: string | null, showPassword: boolean): string {
  const scheme = conn.driver === "postgres" ? "postgres" : "mysql";
  const user = conn.user ?? "";
  const host = conn.host ?? "localhost";
  const port = conn.port ? `:${conn.port}` : "";
  const db = conn.database ? `/${encodeURIComponent(conn.database)}` : "";
  const pwPart = password !== null && password.length > 0
    ? `:${showPassword ? encodeURIComponent(password) : "***"}`
    : "";
  const auth = user.length > 0 ? `${encodeURIComponent(user)}${pwPart}@` : "";
  const params = new URLSearchParams();
  if (conn.driver === "postgres" && conn.sslmode) params.set("sslmode", conn.sslmode);
  if (conn.params) for (const [k, v] of Object.entries(conn.params)) params.set(k, v);
  const qs = params.toString();
  const tail = qs.length > 0 ? `?${qs}` : "";
  return `${scheme}://${auth}${host}${port}${db}${tail}`;
}
