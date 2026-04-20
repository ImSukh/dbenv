import * as smol from "smol-toml";

export function parse(text: string): Record<string, unknown> {
  return smol.parse(text) as Record<string, unknown>;
}

export function stringify(value: Record<string, unknown>): string {
  return smol.stringify(value);
}
