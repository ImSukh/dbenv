import { loadConfig, saveConfig } from "../config.ts";
import { parseFlags } from "../dispatch.ts";
import { DbenvError } from "../errors.ts";
import { activeKeychain } from "../keychain/index.ts";
import { prompt } from "../prompt.ts";

export async function runRemove(args: string[]): Promise<number> {
  const { positional, flags } = parseFlags(args, [{ name: "yes", short: ["y"], value: false }]);
  const name = positional[0];
  if (!name) throw new DbenvError("usage: dbenv remove <name>");

  const cfg = await loadConfig();
  if (!cfg.connections[name]) {
    process.stderr.write(`dbenv: connection '${name}' not found\n`);
    return 1;
  }

  if (!flags.yes) {
    const ans = await prompt(`remove connection '${name}'? [y/N]: `);
    if (!/^y/i.test(ans)) return 1;
  }

  delete cfg.connections[name];
  await saveConfig(cfg);

  try {
    await activeKeychain().delete(name);
  } catch (e) {
    process.stderr.write(`dbenv: warning: failed to delete keychain entry: ${(e as Error).message}\n`);
  }

  process.stdout.write(`✓ removed '${name}'\n`);
  return 0;
}
