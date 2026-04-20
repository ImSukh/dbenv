import { loadConfig } from "../config.ts";
import { loadDbenvFile } from "../dbenv-file.ts";
import { parseFlags } from "../dispatch.ts";

export async function runList(args: string[]): Promise<number> {
  const { flags } = parseFlags(args, [
    { name: "json", value: false },
    { name: "names", value: false },
  ]);

  const cfg = await loadConfig();
  const names = Object.keys(cfg.connections).sort();

  if (flags.names) {
    process.stdout.write(names.join("\n") + (names.length > 0 ? "\n" : ""));
    return 0;
  }

  if (flags.json) {
    process.stdout.write(JSON.stringify(cfg.connections, null, 2) + "\n");
    return 0;
  }

  if (names.length === 0) {
    process.stdout.write("no connections registered. add one: dbenv add <name>\n");
    return 0;
  }

  const current = (await loadDbenvFile(process.cwd()))?.connection;

  const rows: string[][] = [["", "NAME", "DRIVER", "HOST", "USER", "DATABASE"]];
  for (const n of names) {
    const c = cfg.connections[n]!;
    rows.push([
      n === current ? "*" : " ",
      n,
      c.driver,
      hostPort(c.host, c.port),
      c.user ?? "-",
      c.database ?? "-",
    ]);
  }
  process.stdout.write(renderTable(rows) + "\n");
  return 0;
}

function hostPort(host: string | undefined, port: number | undefined): string {
  if (!host) return "-";
  return port ? `${host}:${port}` : host;
}

function renderTable(rows: string[][]): string {
  if (rows.length === 0) return "";
  const widths: number[] = [];
  for (const row of rows) {
    for (let i = 0; i < row.length; i++) {
      const len = row[i]!.length;
      if (len > (widths[i] ?? 0)) widths[i] = len;
    }
  }
  return rows
    .map((row) => row.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join("  ").trimEnd())
    .join("\n");
}
