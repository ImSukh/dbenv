import { getBackend } from "./backends/registry.ts";
import type { Backend, ResolvedSecret } from "./backends/types.ts";
import type { Config, Connection } from "./config.ts";
import { loadConfig } from "./config.ts";
import type { DbenvFile } from "./dbenv-file.ts";
import { loadDbenvFile } from "./dbenv-file.ts";
import { DbenvError } from "./errors.ts";
import { readSecret } from "./keychain/index.ts";
import { promptPassword } from "./prompt.ts";

export interface ResolvedConnection {
  name: string;
  conn: Connection;
  backend: Backend;
  secret: ResolvedSecret;
  /** Convenience: secret.value when kind="password", null otherwise. */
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

  const backend = getBackend(conn.driver);
  const secret = await resolveSecret(name, backend, conn);
  const effective: DbenvFile = overrides ?? { connection: name };
  return {
    name,
    conn,
    backend,
    secret,
    password: secret.kind === "password" ? secret.value : null,
    overrides: effective,
  };
}

async function resolveSecret(
  name: string,
  backend: Backend,
  conn: Connection
): Promise<ResolvedSecret> {
  switch (backend.credentialKind.kind) {
    case "password": {
      const v = await readSecret(name);
      return v !== null ? { kind: "password", value: v } : { kind: "none" };
    }
    case "connection-string": {
      const v = await readSecret(name);
      return v !== null ? { kind: "connection-string", value: v } : { kind: "none" };
    }
    case "keyfile-path": {
      const fromConn = conn.params?.key_file;
      if (fromConn) return { kind: "keyfile-path", path: fromConn };
      const fromKeychain = await readSecret(name);
      return fromKeychain !== null
        ? { kind: "keyfile-path", path: fromKeychain }
        : { kind: "none" };
    }
    case "ambient":
      return { kind: "ambient" };
    case "none":
      return { kind: "none" };
  }
}

export interface InteractiveDeps {
  /** Whether stdin is a TTY (drives whether we can prompt). */
  isTty: boolean;
  /** Password prompt; defaults to the production `promptPassword`. */
  promptPassword: (message: string) => Promise<string>;
}

/**
 * Like {@link resolve}, but if the password lookup misses AND the backend
 * uses password auth AND stdin is a TTY, prompts the user sudo-style for
 * the password before returning. Non-TTY (CI/scripted) paths fall through
 * with a "none" secret so the caller still gets a clear failure rather
 * than silently hanging. Backends with ambient/none credentialKind never
 * prompt.
 */
export async function resolveInteractive(
  opts: ResolveOptions = {},
  deps?: InteractiveDeps
): Promise<ResolvedConnection> {
  const r = await resolve(opts);
  if (r.backend.credentialKind.kind !== "password") return r;
  if (r.secret.kind === "password") return r;

  const d = deps ?? {
    isTty: process.stdin.isTTY === true,
    promptPassword,
  };
  if (!d.isTty) return r;

  const pw = await d.promptPassword(`password for ${r.name}: `);
  return { ...r, secret: { kind: "password", value: pw }, password: pw };
}
