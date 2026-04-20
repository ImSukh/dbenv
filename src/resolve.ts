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

  const cfg = opts.config ?? (await loadConfig());
  const conn = cfg.connections[name];
  if (!conn) {
    throw new DbenvError(
      `connection '${name}' not registered. see: dbenv list   (register: dbenv add ${name})`
    );
  }

  const password = await readPassword(name);
  const effective: DbenvFile = overrides ?? { connection: name };
  return { name, conn, password, overrides: effective };
}
