import { loadConfig, configPath, saveConfig } from "../config.ts";
import { parseFlags } from "../dispatch.ts";
import { normalizeDriver } from "../drivers.ts";
import { DbenvError } from "../errors.ts";
import { activeKeychain } from "../keychain/index.ts";
import { promptPassword, readPasswordFromStdin } from "../prompt.ts";

export async function runEdit(args: string[]): Promise<number> {
  const { positional, flags } = parseFlags(args, [
    { name: "password", value: false },
    { name: "password-stdin", value: false },
    { name: "host" },
    { name: "port" },
    { name: "user" },
    { name: "database" },
    { name: "db" },
    { name: "sslmode" },
    { name: "driver" },
  ]);

  if (flags.password && flags["password-stdin"]) {
    throw new DbenvError("--password and --password-stdin are mutually exclusive");
  }

  const name = positional[0];
  if (!name) {
    const editor = Bun.env.EDITOR ?? Bun.env.VISUAL ?? "vi";
    const proc = Bun.spawn([editor, configPath()], { stdio: ["inherit", "inherit", "inherit"] });
    return await proc.exited;
  }

  const cfg = await loadConfig();
  const conn = cfg.connections[name];
  if (!conn) throw new DbenvError(`connection '${name}' not found. register with: dbenv add ${name}`);

  let changed = false;
  if (flags.driver !== undefined) {
    conn.driver = normalizeDriver(flags.driver as string);
    changed = true;
  }
  if (flags.host !== undefined) {
    conn.host = flags.host as string;
    changed = true;
  }
  if (flags.port !== undefined) {
    const p = Number(flags.port);
    if (!Number.isInteger(p)) throw new DbenvError(`port must be an integer`);
    conn.port = p;
    changed = true;
  }
  if (flags.user !== undefined) {
    conn.user = flags.user as string;
    changed = true;
  }
  const db = (flags.database ?? flags.db) as string | undefined;
  if (db !== undefined) {
    conn.database = db;
    changed = true;
  }
  if (flags.sslmode !== undefined) {
    conn.sslmode = flags.sslmode as string;
    changed = true;
  }
  if (changed) {
    await saveConfig(cfg);
    process.stdout.write(`✓ updated metadata for '${name}'\n`);
  }

  const updatePassword = !!(flags.password || flags["password-stdin"]);
  if (updatePassword) {
    const pw = flags["password-stdin"]
      ? await readPasswordFromStdin()
      : await promptPassword(`new password for ${name}: `);
    await activeKeychain().set(name, pw);
    process.stdout.write(`✓ updated password for '${name}'\n`);
  }

  if (!changed && !updatePassword) {
    process.stderr.write(
      `dbenv: no changes. pass --password / --password-stdin or metadata flags (--host, --port, ...)\n`
    );
    return 1;
  }
  return 0;
}
