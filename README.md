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

Or TOML, with optional overrides on top of a `connections.toml` lookup:

```toml
connection = "prod-readonly"
schema = "analytics"      # sets search_path on postgres / USE on mysql
role = "ro"               # postgres: SET ROLE on each session
search_path = "a, b, public"  # postgres only; verbatim, overrides 'schema'
```

Or fully self-contained — when `driver` is set, `connections.toml` is **not** consulted. Useful for committing a project-shipped test DB:

```toml
connection = "dbenv-test"
driver = "postgres"
host = "127.0.0.1"
port = 55432
user = "dbenv"
database = "dbenv"
sslmode = "disable"
# password still comes from $DBENV_PASSWORD_DBENV_TEST or the keychain entry "dbenv-test"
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

### Setting a password without leaking to shell history

`add` and `edit` prompt interactively by default. For non-interactive scripted use, prefer `--password-stdin` over passing the password as a CLI argument:

```sh
# good — password never appears on the command line
echo "$DB_PASSWORD" | dbenv add prod --driver postgres --host db --user ro --db app --password-stdin --no-test --yes

# bad — password lands in ~/.bash_history and in `ps` output
dbenv add prod ... --password "$DB_PASSWORD"
```

The legacy `--password <pw>` flag still works but emits a deprecation warning at runtime.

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

### Local test database

A `docker-compose.yml` ships in the project root, and the project's `.dbenv` is fully self-contained — no `dbenv add` step needed.

```sh
docker compose up -d                                              # postgres on 127.0.0.1:55432
export DBENV_PASSWORD_DBENV_TEST=dbenv                            # password (env-var path)
bun run dev -- "select now()"                                     # exec
bun run dev -- test                                               # ✓ smoke test
bun run dev --                                                    # REPL
docker compose down -v                                            # tear down + drop volume
```

Because `.dbenv` declares `driver`, `host`, `port`, etc. inline, dbenv ignores `~/.config/dbenv/connections.toml` entirely for this directory. The only thing that has to come from outside the repo is the password (since secrets shouldn't be committed) — which you can provide via `DBENV_PASSWORD_DBENV_TEST` (env var) or `dbenv edit dbenv-test --password` (keychain, where available).

### Throwaway-config smoke test

To smoke-test against a different connection without touching your real config, point dbenv at a throwaway config dir via `XDG_CONFIG_HOME`:

```sh
SCRATCH=$(mktemp -d)
XDG_CONFIG_HOME=$SCRATCH bun run dev -- add scratch
XDG_CONFIG_HOME=$SCRATCH bun run dev -- test scratch
```

## License

MIT. See [LICENSE](LICENSE).
