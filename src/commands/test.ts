import { parseFlags } from "../dispatch.ts";
import { isDbenvError } from "../errors.ts";
import { resolveInteractive } from "../resolve.ts";
import { exec } from "../sql.ts";

export async function runTest(args: string[]): Promise<number> {
  const { positional } = parseFlags(args, []);
  const nameOverride = positional[0];
  const r = await resolveInteractive({ nameOverride });

  const start = Bun.nanoseconds();
  try {
    await exec(r.conn, r.password, r.overrides, "select 1");
  } catch (e) {
    const elapsedMs = ((Bun.nanoseconds() - start) / 1_000_000).toFixed(1);
    const msg = isDbenvError(e) ? e.message : (e as Error).message;
    process.stderr.write(`✗ ${r.name} failed (${elapsedMs} ms): ${msg}\n`);
    return isDbenvError(e) ? e.exitCode : 1;
  }
  const elapsedMs = ((Bun.nanoseconds() - start) / 1_000_000).toFixed(1);
  process.stdout.write(`✓ ${r.name} ok (${elapsedMs} ms)\n`);
  return 0;
}
