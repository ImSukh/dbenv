import type { Config, Connection } from "./config.ts";
import { loadConfig } from "./config.ts";
import type { DbenvFile } from "./dbenv-file.ts";
import { loadDbenvFile } from "./dbenv-file.ts";
import { DbenvError } from "./errors.ts";
import { readPassword } from "./keychain/index.ts";

export interface ResolvedConnection {
  name: string;
  conn: Connection;
  password: string | null;
  overrides: DbenvFile;
}

export interface ResolveOptions {
  cwd?: string;
  /** Explicit connection name (bypasses .dbenv). */
  nameOverride?: string;
  /** Preloaded config (avoids re-reading the file in tests). */
  config?: Config;
}

export async function resolve(opts: ResolveOptions = {}): Promise<ResolvedConnection> {
  const cwd = opts.cwd ?? process.cwd();
  let overrides: DbenvFile | null = null;
  let name = opts.nameOverride;

  if (!name) {
    overrides = await loadDbenvFile(cwd);
    if (!overrides) {
      throw new DbenvError(`no .dbenv in ${cwd}. create one: echo <connection-name> > .dbenv`);
    }
    name = overrides.connection;
  }

  let conn: Connection;
  if (overrides && overrides.driver !== undefined) {
    // .dbenv carries an inline connection definition — skip connections.toml lookup.
    conn = { driver: overrides.driver };
    if (overrides.host !== undefined) conn.host = overrides.host;
    if (overrides.port !== undefined) conn.port = overrides.port;
    if (overrides.user !== undefined) conn.user = overrides.user;
    if (overrides.database !== undefined) conn.database = overrides.database;
    if (overrides.sslmode !== undefined) conn.sslmode = overrides.sslmode;
    if (overrides.params !== undefined) conn.params = overrides.params;
  } else {
    const cfg = opts.config ?? (await loadConfig());
    const found = cfg.connections[name];
    if (!found) {
      throw new DbenvError(
        `connection '${name}' not registered. see: dbenv list   (register: dbenv add ${name})`
      );
    }
    conn = found;
  }

  const password = await readPassword(name);
  const effective: DbenvFile = overrides ?? { connection: name };
  return { name, conn, password, overrides: effective };
}
