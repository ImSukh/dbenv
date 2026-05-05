import { loadConfig, saveConfig, validateConnectionName, type Connection } from "../config.ts";
import { parseFlags } from "../dispatch.ts";
import { defaultPort, normalizeDriver, SUPPORTED_DRIVERS } from "../drivers.ts";
import { DbenvError } from "../errors.ts";
import { activeKeychain, envVarFor } from "../keychain/index.ts";
import { prompt, promptPassword, readPasswordFromStdin } from "../prompt.ts";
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
    { name: "password-stdin", value: false },
    { name: "no-test", value: false },
    { name: "yes", short: ["y"], value: false },
  ]);

  if (flags["password-stdin"] && flags.password !== undefined) {
    throw new DbenvError(
      "--password and --password-stdin are mutually exclusive. " +
        "prefer --password-stdin (the --password flag exposes the secret in shell history)."
    );
  }

  let name = positional[0];
  if (!name) name = await prompt("connection name: ");
  if (!name) throw new DbenvError("connection name required");
  validateConnectionName(name);

  const cfg = await loadConfig();
  if (cfg.connections[name] && !flags.yes) {
    const overwrite = await prompt(`connection '${name}' already exists. overwrite? [y/N]: `);
    if (!/^y/i.test(overwrite)) return 1;
  }

  const driverRaw =
    (flags.driver as string | undefined) ??
    (await prompt(`driver [postgres] (${SUPPORTED_DRIVERS.join("|")}): `, "postgres"));
  const driver = normalizeDriver(driverRaw);
  const host = (flags.host as string | undefined) ?? (await prompt("host [localhost]: ", "localhost"));
  const portStr =
    (flags.port as string | undefined) ??
    (await prompt(`port [${defaultPort(driver)}]: `, String(defaultPort(driver))));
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
  if (sslmode === undefined && driver === "postgres") {
    sslmode = (await prompt("sslmode [require]: ", "require")) || "require";
  }

  let password: string;
  if (flags["password-stdin"]) {
    password = await readPasswordFromStdin();
  } else if (flags.password !== undefined) {
    process.stderr.write(
      "warning: --password <pw> exposes the secret in shell history. " +
        "use --password-stdin (echo 'pw' | dbenv add ... --password-stdin) instead.\n"
    );
    password = flags.password as string;
  } else {
    password = await promptPassword(`password for ${name}: `);
  }

  const conn: Connection = { driver };
  if (host) conn.host = host;
  if (port !== undefined) conn.port = port;
  if (user) conn.user = user;
  if (database) conn.database = database;
  if (sslmode) conn.sslmode = sslmode;

  cfg.connections[name] = conn;
  await saveConfig(cfg);
  process.stdout.write(`✓ saved metadata for '${name}'\n`);

  if (password && password.length > 0) {
    try {
      await activeKeychain().set(name, password);
      process.stdout.write(`✓ stored password in keychain\n`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      process.stderr.write(`! keychain unavailable (${msg})\n`);
      process.stderr.write(
        `  metadata is saved. set ${envVarFor(name)}=<password> to authenticate without the keychain.\n`
      );
      // Don't fail the whole command — metadata persisted, env-var path still works.
    }
  }

  if (!flags["no-test"]) {
    process.stdout.write(`testing connection...\n`);
    return await runTest([name]);
  }
  return 0;
}

