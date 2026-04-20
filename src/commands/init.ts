import { completionScript, detectShell } from "../shell.ts";
import { parseFlags } from "../dispatch.ts";

export async function runInit(args: string[]): Promise<number> {
  const { positional, flags } = parseFlags(args, [
    { name: "shell", short: ["s"] },
  ]);

  // `dbenv init -` → stdout shell completion
  if (positional[0] === "-" || flags.shell) {
    const shellName = (flags.shell as string | undefined) ?? detectShell();
    process.stdout.write(completionScript(shellName as ReturnType<typeof detectShell>));
    return 0;
  }

  // `dbenv init` → write a starter .dbenv in cwd
  const cwd = process.cwd();
  const dbenvPath = `${cwd}/.dbenv`;
  if (await Bun.file(dbenvPath).exists()) {
    process.stderr.write(`dbenv: ${dbenvPath} already exists\n`);
    return 1;
  }
  const name = positional[0] ?? "default";
  await Bun.write(dbenvPath, `${name}\n`);
  process.stdout.write(`wrote ${dbenvPath} (connection: ${name})\n`);
  process.stdout.write(`register the connection with: dbenv add ${name}\n`);
  return 0;
}
