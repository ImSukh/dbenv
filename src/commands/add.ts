import { loadConfig, saveConfig, validateConnectionName, type Connection } from "../config.ts";
import { parseFlags } from "../dispatch.ts";
import { DbenvError } from "../errors.ts";
import { activeKeychain } from "../keychain/index.ts";
import { prompt, promptPassword } from "../prompt.ts";
import { runTest } from "./test.ts";

export async function runAdd(args: string[]): Promise<number> {
  const { positional, flags } = parseFlags(args, [
    { name: "driver" },
    { name: "host" },
    { name: "port" },
    { name: "user" },
    { name: "db" },
    { name: "database" },
    { name: "sslmode" },
    { name: "password" },
    { name: "no-test", value: false },
    { name: "yes", short: ["y"], value: false },
  ]);

  let name = positional[0];
  if (!name) name = await prompt("connection name: ");
  if (!name) throw new DbenvError("connection name required");
  validateConnectionName(name);

  const cfg = await loadConfig();
  if (cfg.connections[name] && !flags.yes) {
    const overwrite = await prompt(`connection '${name}' already exists. overwrite? [y/N]: `);
    if (!/^y/i.test(overwrite)) return 1;
  }

  const driver = (flags.driver as string | undefined) ?? (await prompt("driver [postgres]: ", "postgres"));
  const host = (flags.host as string | undefined) ?? (await prompt("host [localhost]: ", "localhost"));
  const portStr = (flags.port as string | undefined) ?? (await prompt("port [5432]: ", defaultPort(driver)));
  const port = portStr ? Number(portStr) : undefined;
  if (port !== undefined && !Number.isInteger(port)) {
    throw new DbenvError(`port must be an integer: got '${portStr}'`);
  }
  const user = (flags.user as string | undefined) ?? (await prompt("user: "));
  const database =
    (flags.database as string | undefined) ??
    (flags.db as string | undefined) ??
    (await prompt("database: "));

  let sslmode = flags.sslmode as string | undefined;
  if (sslmode === undefined && (driver === "postgres" || driver === "postgresql")) {
    sslmode = (await prompt("sslmode [require]: ", "require")) || "require";
  }

  const password =
    (flags.password as string | undefined) ??
    (await promptPassword(`password for ${name}: `));

  const conn: Connection = { driver };
  if (host) conn.host = host;
  if (port !== undefined) conn.port = port;
  if (user) conn.user = user;
  if (database) conn.database = database;
  if (sslmode) conn.sslmode = sslmode;

  cfg.connections[name] = conn;
  await saveConfig(cfg);
  if (password && password.length > 0) {
    await activeKeychain().set(name, password);
  }

  process.stdout.write(`✓ saved '${name}'\n`);
  if (!flags["no-test"]) {
    process.stdout.write(`testing connection...\n`);
    return await runTest([name]);
  }
  return 0;
}

function defaultPort(driver: string): string {
  switch (driver) {
    case "postgres":
    case "postgresql":
      return "5432";
    case "mysql":
    case "mariadb":
      return "3306";
    case "mssql":
    case "sqlserver":
      return "1433";
    default:
      return "";
  }
}
