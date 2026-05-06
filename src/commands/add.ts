import { getBackend, listDriverIds } from "../backends/registry.ts";
import type { AddPromptField, AddPromptSpec, Backend } from "../backends/types.ts";
import { loadConfig, saveConfig, validateConnectionName, type Connection } from "../config.ts";
import { parseFlags, type FlagSpec } from "../dispatch.ts";
import { DbenvError } from "../errors.ts";
import { activeKeychain, envVarFor, envVarPasswordFor } from "../keychain/index.ts";
import { prompt, promptPassword, readPasswordFromStdin } from "../prompt.ts";
import { runTest } from "./test.ts";

export async function runAdd(args: string[]): Promise<number> {
  // Collect flag specs from every backend so parseFlags doesn't reject them.
  const universalFlagSpecs: FlagSpec[] = [
    { name: "driver" },
    { name: "password-stdin", value: false },
    { name: "secret-stdin", value: false },
    { name: "no-test", value: false },
    { name: "yes", short: ["y"], value: false },
  ];
  const flagSpecs = [...universalFlagSpecs, ...flagSpecsFromAllBackends()];

  const { positional, flags, unknown } = parseFlags(args, flagSpecs);

  if (unknown.includes("--password")) {
    throw new DbenvError(
      "--password <pw> was removed in v0.2 (it leaks the secret to shell history). " +
        "use --password-stdin instead: echo \"$PW\" | dbenv add ... --password-stdin"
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

  const supported = listDriverIds();
  const driverRaw =
    (flags.driver as string | undefined) ??
    (await prompt(`driver [postgres] (${supported.join("|")}): `, "postgres"));
  const backend = getBackend(driverRaw);

  const conn = await collectConnection(backend, flags);

  cfg.connections[name] = conn;
  await saveConfig(cfg);
  process.stdout.write(`✓ saved metadata for '${name}'\n`);

  await collectAndStoreSecret(backend, name, flags);

  if (!flags["no-test"]) {
    process.stdout.write(`testing connection...\n`);
    return await runTest([name]);
  }
  return 0;
}

function flagSpecsFromAllBackends(): FlagSpec[] {
  const seen = new Set<string>();
  const out: FlagSpec[] = [];
  // Iterate all known backends so any --flag declared by any backend is accepted
  // here; the per-backend prompt loop later only uses flags relevant to its spec.
  for (const id of listDriverIds()) {
    const b = getBackend(id);
    for (const f of b.addPromptSpec.fields) {
      for (const name of f.flags ?? []) {
        if (seen.has(name)) continue;
        seen.add(name);
        out.push({ name });
      }
      if (f.shortFlag && !seen.has(f.shortFlag)) {
        seen.add(f.shortFlag);
        // Short flags aren't routed via 'short' aliases here because each flag is
        // its own spec; consumers read whichever name matched.
        out.push({ name: f.shortFlag });
      }
    }
  }
  return out;
}

function flagValue(field: AddPromptField, flags: Record<string, string | boolean>): string | undefined {
  for (const name of field.flags ?? []) {
    const v = flags[name];
    if (typeof v === "string") return v;
  }
  if (field.shortFlag) {
    const v = flags[field.shortFlag];
    if (typeof v === "string") return v;
  }
  return undefined;
}

async function collectConnection(
  backend: Backend,
  flags: Record<string, string | boolean>
): Promise<Connection> {
  const partial: Partial<Connection> = { driver: backend.id };
  const params: Record<string, string> = {};

  for (const field of backend.addPromptSpec.fields) {
    let v = flagValue(field, flags);
    if (v === undefined && !field.flagOnly) {
      const def =
        typeof field.default === "function"
          ? field.default({ conn: partial })
          : field.default;
      v = await prompt(field.prompt, def);
    }
    if (v === undefined || v === "") {
      if (field.required) {
        throw new DbenvError(`${field.key} is required for ${backend.id} connections`);
      }
      continue;
    }

    if (field.key.startsWith("params.")) {
      params[field.key.slice("params.".length)] = v;
      continue;
    }

    if (field.key === "port") {
      const n = Number(v);
      if (!Number.isInteger(n)) {
        throw new DbenvError(`port must be an integer: got '${v}'`);
      }
      partial.port = n;
      continue;
    }

    // Standard string fields land directly.
    (partial as Record<string, unknown>)[field.key] = v;
  }

  if (Object.keys(params).length > 0) partial.params = params;
  // Ask the backend to validate the assembled entry.
  const raw: Record<string, unknown> = { driver: backend.id };
  if (partial.host !== undefined) raw.host = partial.host;
  if (partial.port !== undefined) raw.port = partial.port;
  if (partial.user !== undefined) raw.user = partial.user;
  if (partial.database !== undefined) raw.database = partial.database;
  if (partial.sslmode !== undefined) raw.sslmode = partial.sslmode;
  if (partial.params !== undefined) raw.params = partial.params;
  return backend.validate("(new)", raw);
}

async function collectAndStoreSecret(
  backend: Backend,
  name: string,
  flags: Record<string, string | boolean>
): Promise<void> {
  const spec = backend.addPromptSpec.secret;
  if (spec.mode === "skip") return;

  const useStdin = !!(flags["password-stdin"] || flags["secret-stdin"]);

  let value: string;
  if (spec.mode === "password" || spec.mode === "connection-string") {
    if (spec.mode === "connection-string" && spec.viaStdinOnly && !useStdin) {
      throw new DbenvError(
        `${backend.id} connection strings must be supplied via --secret-stdin (they contain credentials).`
      );
    }
    const promptText = spec.prompt.replace("{name}", name);
    value = useStdin ? await readPasswordFromStdin() : await promptPassword(promptText);
  } else {
    // keyfile-path: the prompt collects a filesystem path, not a secret.
    const promptText = spec.prompt.replace("{name}", name);
    value = useStdin ? (await readPasswordFromStdin()).trim() : await prompt(promptText);
  }

  if (!value || value.length === 0) return;

  try {
    await activeKeychain().set(name, value);
    process.stdout.write(`✓ stored ${secretLabel(spec.mode)} in keychain\n`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    process.stderr.write(`! keychain unavailable (${msg})\n`);
    process.stderr.write(
      `  metadata is saved. set ${envVarFor(name)} (or legacy ${envVarPasswordFor(name)}) ` +
        `to authenticate without the keychain.\n`
    );
  }
}

function secretLabel(mode: string): string {
  if (mode === "password") return "password";
  if (mode === "connection-string") return "connection string";
  if (mode === "keyfile-path") return "keyfile path";
  return "secret";
}
