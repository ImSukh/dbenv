# dbenv

Run SQL against Postgres and MySQL using credentials from your OS keychain, scoped by a `.dbenv` file in the current directory. Built on [Bun's native SQL drivers](https://bun.com/docs/runtime/sql) — no external client required.

```sh
$ cd ~/work/api
$ cat .dbenv
prod-readonly
$ dbenv "select count(*) from users"
 count
-------
  1234
(1 row)
```

## How it works

- `dbenv add prod-readonly` — register a connection. Metadata (host, port, user, driver, db, sslmode) goes in `~/.config/dbenv/connections.toml`. The password goes in your OS keychain (libsecret on Linux, Keychain on macOS).
- Drop a `.dbenv` file in a project directory containing the connection name.
- From that directory, run `dbenv "<SQL>"` to execute, `dbenv < file.sql` for stdin, or `dbenv` on its own to open the dbenv REPL.

Under the hood, dbenv resolves `.dbenv` → connection metadata → password, opens a Bun.sql client, runs any `.dbenv` overrides (search_path, role) as setup statements, and executes your SQL.

## Supported drivers

- **postgres** (aliases: `postgresql`, `pg`)
- **mysql** (alias: `mariadb`)

Connections for other drivers (sqlite3, mssql, oracle, cockroachdb, clickhouse, snowflake) are rejected at config-load time. If you have legacy entries in `~/.config/dbenv/connections.toml`, run `dbenv remove <name>` or edit the file by hand.

## Install

- macOS: `brew install ImSukh/tap/dbenv`
- Linux / macOS generic: `curl -fsSL https://raw.githubusercontent.com/ImSukh/dbenv/main/scripts/install.sh | sh`
- From source: `bun install && bun run build` (requires [Bun](https://bun.sh) ≥ 1.2.21)

Verify: `dbenv doctor`

## Usage

```
dbenv "<SQL>"                 # run SQL against the connection from ./.dbenv
dbenv < query.sql             # SQL from stdin
dbenv                         # open dbenv REPL bound to ./.dbenv
dbenv add <name>              # register a new connection (interactive)
dbenv list                    # list registered connections
dbenv current                 # show the resolved connection for this directory
dbenv test [name]             # run `select 1` against a connection
dbenv edit [name]             # edit metadata / update password
dbenv remove <name>           # delete a connection (metadata + keychain)
dbenv doctor                  # health check (bun version, keychain backend, config)
dbenv init -                  # emit shell completions: eval "$(dbenv init -)"
```

### `.dbenv` file format

Plain — just the connection name:

```
prod-readonly
```

Or TOML, with optional overrides:

```toml
connection = "prod-readonly"
schema = "analytics"      # sets search_path on postgres / USE on mysql
role = "ro"               # postgres: SET ROLE on each session
search_path = "a, b, public"  # postgres only; verbatim, overrides 'schema'
```

## REPL

`dbenv` (no args, in a TTY) opens an interactive shell bound to the resolved connection. It uses one reserved Bun.sql connection so `SET`, temporary tables, and transactions persist across statements.

Multi-line statements are buffered until a top-level `;` (the parser respects strings, comments, and dollar quotes). Backslash meta-commands run on a single line.

```
db=> select id, name
db-> from users
db-> limit 3;
 id | name
----+-------
  1 | Alice
  2 | Bob
  3 | Eve
(3 rows)
db=> \dt
...
```

Meta-commands:

| command | action |
|---|---|
| `\q`, `\quit` | exit |
| `\?` | help |
| `\l` | list databases |
| `\d` | list tables in current schema |
| `\d <name>` | describe a relation |
| `\dt` | list tables |
| `\dn` | list schemas (postgres) / databases (mysql) |
| `\du` | list roles (postgres) / users (mysql) |
| `\timing on\|off` | toggle query timing |
| `\x on\|off` | toggle expanded display (placeholder) |

History is persisted at `${XDG_DATA_HOME:-~/.local/share}/dbenv/history`. Ctrl-C clears the current input buffer; Ctrl-D on an empty buffer exits.

## Credentials & CI

On Linux the keychain is `libsecret` (needs `secret-tool` + a D-Bus session + an unlocked collection). On macOS it's the built-in Keychain via `security`.

For CI, set `DBENV_PASSWORD_<NAME>=...` — it's read *before* the keychain, so headless environments work without touching D-Bus. Example:

```sh
DBENV_PASSWORD_CI=$PG_PASSWORD dbenv "select 1"
```

### TLS / sslmode (postgres)

Bun.sql maps `sslmode` to its `tls` option. Supported values: `disable`, `prefer`, `require`, `verify-ca`, `verify-full`. The legacy libpq value `allow` is rejected with a clear error.

Windows: use WSL for now. Native support is deferred.

## Development

Requires [Bun](https://bun.sh) ≥ 1.2.21.

```sh
bun install                         # install deps
bun run dev -- <args>               # run from source (no build) — e.g. bun run dev -- list
bun test                            # run the unit test suite
bun run typecheck                   # tsc --noEmit
bun run build                       # compile a single binary to dist/dbenv
./dist/dbenv <args>                 # exercise the built binary
```

Cross-compile targets are available via `bun run build:linux-x64`, `build:linux-arm64`, `build:darwin-x64`, `build:darwin-arm64`, or `bun run build:all` to produce all four.

To smoke-test against a real connection without polluting your real config, point dbenv at a throwaway config dir via `XDG_CONFIG_HOME`:

```sh
SCRATCH=$(mktemp -d)
XDG_CONFIG_HOME=$SCRATCH bun run dev -- add scratch
XDG_CONFIG_HOME=$SCRATCH bun run dev -- test scratch
```

## License

MIT. See [LICENSE](LICENSE).
