#!/usr/bin/env bun
import { mkdirSync } from "node:fs";

const version = (await Bun.file("package.json").json()).version as string;

const targets = [
  { target: "bun-linux-x64", out: "dbenv-linux-x64" },
  { target: "bun-linux-arm64", out: "dbenv-linux-arm64" },
  { target: "bun-darwin-x64", out: "dbenv-darwin-x64" },
  { target: "bun-darwin-arm64", out: "dbenv-darwin-arm64" },
];

mkdirSync("dist", { recursive: true });

for (const t of targets) {
  process.stdout.write(`→ building ${t.out}\n`);
  const proc = Bun.spawn(
    [
      "bun",
      "build",
      "src/index.ts",
      "--compile",
      `--target=${t.target}`,
      "--minify",
      `--define`,
      `DBENV_VERSION='"${version}"'`,
      "--outfile",
      `dist/${t.out}`,
    ],
    { stdio: ["inherit", "inherit", "inherit"] }
  );
  const code = await proc.exited;
  if (code !== 0) {
    process.stderr.write(`✗ build failed for ${t.target} (exit ${code})\n`);
    process.exit(code);
  }
}

process.stdout.write(`✓ built ${targets.length} binaries in dist/\n`);
