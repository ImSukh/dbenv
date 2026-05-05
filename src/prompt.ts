/** Prompt the user for a line of input. Returns fallback if stdin is empty/closed. */
export async function prompt(message: string, fallback = ""): Promise<string> {
  process.stderr.write(message);
  const line = await readLine();
  return line.length > 0 ? line : fallback;
}

/**
 * Prompt for a password. Uses `stty -echo` when available (portable on Unix);
 * falls back to visible input when stty is missing or stdin is not a TTY.
 */
export async function promptPassword(message: string): Promise<string> {
  process.stderr.write(message);
  const stdin = process.stdin;
  const isTty = typeof stdin.isTTY === "boolean" ? stdin.isTTY : false;
  const stty = isTty ? Bun.which("stty") : null;

  if (stty) {
    await runSilent(["stty", "-echo"]);
    try {
      const line = await readLine();
      process.stderr.write("\n");
      return line;
    } finally {
      await runSilent(["stty", "echo"]);
    }
  }
  return await readLine();
}

/**
 * Read one line from stdin without echo manipulation. Used for `--password-stdin`
 * flows where the caller is piping a secret in (echo "pw" | dbenv ... --password-stdin).
 * Strips a trailing CR+LF or LF.
 */
export async function readPasswordFromStdin(): Promise<string> {
  return await readLine();
}

async function runSilent(cmd: string[]): Promise<void> {
  const proc = Bun.spawn(cmd, { stdio: ["inherit", "ignore", "ignore"] });
  await proc.exited;
}

async function readLine(): Promise<string> {
  const decoder = new TextDecoder();
  let buf = "";
  const reader = Bun.stdin.stream().getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const nl = buf.indexOf("\n");
      if (nl >= 0) return buf.slice(0, nl).replace(/\r$/, "");
    }
  } finally {
    reader.releaseLock();
  }
  return buf.replace(/\r?\n$/, "");
}
