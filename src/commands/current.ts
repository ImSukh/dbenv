import { parseFlags } from "../dispatch.ts";
import { resolve } from "../resolve.ts";

export async function runCurrent(args: string[]): Promise<number> {
  const { flags } = parseFlags(args, [
    { name: "dsn", value: false },
    { name: "unsafe-show-password", value: false },
    { name: "unsafe-show-secret", value: false },
    { name: "json", value: false },
  ]);

  const r = await resolve();
  const showSecret = !!(flags["unsafe-show-secret"] || flags["unsafe-show-password"]);
  const target = r.backend.formatConnectionTarget(r.conn, r.secret, { showSecret });

  if (flags.json) {
    process.stdout.write(
      JSON.stringify({ name: r.name, ...target.json }, null, 2) + "\n"
    );
    return 0;
  }

  if (flags.dsn) {
    process.stdout.write(target.dsn + "\n");
    return 0;
  }

  const hasSecret = r.secret.kind !== "none" && r.secret.kind !== "ambient";
  const secretIndicator = hasSecret ? "✓" : "✗";

  process.stdout.write(`name:      ${r.name}\n`);
  process.stdout.write(`driver:    ${r.conn.driver}\n`);
  if (r.conn.host) {
    process.stdout.write(
      `host:      ${r.conn.host}${r.conn.port ? `:${r.conn.port}` : ""}\n`
    );
  }
  if (r.conn.user) process.stdout.write(`user:      ${r.conn.user}\n`);
  if (r.conn.database) process.stdout.write(`database:  ${r.conn.database}\n`);
  if (r.conn.sslmode) process.stdout.write(`sslmode:   ${r.conn.sslmode}\n`);
  if (r.conn.params) {
    for (const [k, v] of Object.entries(r.conn.params)) {
      process.stdout.write(`${(k + ":").padEnd(11)}${v}\n`);
    }
  }
  if (r.overrides.schema) process.stdout.write(`schema:    ${r.overrides.schema}\n`);
  if (r.overrides.role) process.stdout.write(`role:      ${r.overrides.role}\n`);
  if (r.backend.credentialKind.kind === "ambient") {
    process.stdout.write(`auth:      ambient\n`);
  } else if (r.backend.credentialKind.kind === "none") {
    process.stdout.write(`auth:      none\n`);
  } else {
    process.stdout.write(`password:  ${secretIndicator} (keychain or env)\n`);
  }
  return 0;
}
