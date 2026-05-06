import { getBackend, listDriverIds, normalizeDriver } from "../backends/registry.ts";
import type { Backend, AddPromptField } from "../backends/types.ts";
import { loadConfig, configPath, saveConfig, type Connection } from "../config.ts";
import { parseFlags, type FlagSpec } from "../dispatch.ts";
import { DbenvError } from "../errors.ts";
import { activeKeychain } from "../keychain/index.ts";
import { promptPassword, readPasswordFromStdin, prompt } from "../prompt.ts";

export async function runEdit(args: string[]): Promise<number> {
  const flagSpecs: FlagSpec[] = [
    { name: "password", value: false },
    { name: "password-stdin", value: false },
    { name: "secret-stdin", value: false },
    { name: "driver" },
    ...flagSpecsFromAllBackends(),
  ];
  const { positional, flags } = parseFlags(args, flagSpecs);

  if (flags.password && (flags["password-stdin"] || flags["secret-stdin"])) {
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

  const backend = getBackend(conn.driver);
  for (const field of backend.addPromptSpec.fields) {
    const v = flagValue(field, flags);
    if (v === undefined) continue;
    applyFieldUpdate(conn, field, v);
    changed = true;
  }

  if (changed) {
    await saveConfig(cfg);
    process.stdout.write(`✓ updated metadata for '${name}'\n`);
  }

  const updateSecret = !!(flags.password || flags["password-stdin"] || flags["secret-stdin"]);
  if (updateSecret) {
    await updateStoredSecret(backend, name, flags);
  }

  if (!changed && !updateSecret) {
    const flagNames = backend.addPromptSpec.fields
      .flatMap((f) => f.flags ?? [])
      .map((n) => `--${n}`)
      .join(", ");
    process.stderr.write(
      `dbenv: no changes. pass --password / --password-stdin or metadata flags (${flagNames})\n`
    );
    return 1;
  }
  return 0;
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

function applyFieldUpdate(conn: Connection, field: AddPromptField, value: string): void {
  if (field.key.startsWith("params.")) {
    const k = field.key.slice("params.".length);
    conn.params = conn.params ?? {};
    conn.params[k] = value;
    return;
  }
  if (field.key === "port") {
    const n = Number(value);
    if (!Number.isInteger(n)) throw new DbenvError(`port must be an integer: got '${value}'`);
    conn.port = n;
    return;
  }
  (conn as unknown as Record<string, unknown>)[field.key] = value;
}

async function updateStoredSecret(
  backend: Backend,
  name: string,
  flags: Record<string, string | boolean>
): Promise<void> {
  const spec = backend.addPromptSpec.secret;
  if (spec.mode === "skip") {
    process.stderr.write(
      `dbenv: ${backend.id} uses ambient/no auth — nothing to store in the keychain\n`
    );
    return;
  }

  const useStdin = !!(flags["password-stdin"] || flags["secret-stdin"]);
  const promptText = spec.prompt
    .replace("{name}", name)
    .replace(/^password for /, "new password for ");

  let value: string;
  if (spec.mode === "password" || spec.mode === "connection-string") {
    value = useStdin ? await readPasswordFromStdin() : await promptPassword(promptText);
  } else {
    value = useStdin ? (await readPasswordFromStdin()).trim() : await prompt(promptText);
  }

  await activeKeychain().set(name, value);
  process.stdout.write(`✓ updated secret for '${name}'\n`);
}

function flagSpecsFromAllBackends(): FlagSpec[] {
  const seen = new Set<string>();
  const out: FlagSpec[] = [];
  for (const id of listDriverIds()) {
    const b = getBackend(id);
    for (const f of b.addPromptSpec.fields) {
      for (const n of f.flags ?? []) {
        if (seen.has(n)) continue;
        seen.add(n);
        out.push({ name: n });
      }
      if (f.shortFlag && !seen.has(f.shortFlag)) {
        seen.add(f.shortFlag);
        out.push({ name: f.shortFlag });
      }
    }
  }
  return out;
}
