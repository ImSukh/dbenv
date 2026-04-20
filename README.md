# dbenv

Run SQL against databases using credentials from your OS keychain, scoped by a `.dbenv` file in the current directory. Thin wrapper around [usql](https://github.com/xo/usql).

```sh
$ cd ~/work/api
$ cat .dbenv
prod-readonly
$ dbenv "select count(*) from users"
 count
-------
  1234
```

## How it works

- `dbenv add prod-readonly` — register a connection. Metadata (host, port, user, driver, db, sslmode) goes in `~/.config/dbenv/connections.toml`. The password goes in your OS keychain (libsecret on Linux, Keychain on macOS).
- Drop a `.dbenv` file in a project directory containing the connection name.
- From that directory, run `dbenv "<SQL>"` to execute, `dbenv < file.sql` for stdin, or `dbenv` on its own to open the usql REPL.

Under the hood, dbenv resolves `.dbenv` → connection metadata → password, builds a DSN, and execs `usql`. No shell prompt hook, no environment variables leaking to other tools.

## Install

1. Install `usql` (required):
   - macOS: `brew install xo/xo/usql`
   - Linux: [releases](https://github.com/xo/usql/releases), or `dbenv doctor --install-usql` (after installing dbenv) pins a known-good version into `~/.cache/dbenv/bin`.

2. Install `dbenv`:
   - macOS: `brew install ImSukh/tap/dbenv`
   - Linux / macOS generic: `curl -fsSL https://raw.githubusercontent.com/ImSukh/dbenv/main/scripts/install.sh | sh`
   - From source: `bun install && bun run build` (requires [Bun](https://bun.sh))

3. Verify: `dbenv doctor`

## Usage

```
dbenv "<SQL>"                 # run SQL against the connection from ./.dbenv
dbenv < query.sql             # SQL from stdin
dbenv                         # open usql REPL bound to ./.dbenv
dbenv add <name>              # register a new connection (interactive)
dbenv list                    # list registered connections
dbenv current                 # show the resolved connection for this directory
dbenv test [name]             # run `select 1` against a connection
dbenv edit [name]             # edit metadata / update password
dbenv remove <name>           # delete a connection (metadata + keychain)
dbenv doctor [--install-usql] # health check; optionally install pinned usql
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
schema = "analytics"      # sets search_path on postgres
```

## Credentials & CI

On Linux the keychain is `libsecret` (needs `secret-tool` + a D-Bus session + an unlocked collection). On macOS it's the built-in Keychain via `security`.

For CI, set `DBENV_PASSWORD_<NAME>=...` — it's read *before* the keychain, so headless environments work without touching D-Bus. Example:

```sh
DBENV_PASSWORD_CI=$PG_PASSWORD dbenv "select 1"
```

Windows: use WSL for now. Native support is deferred.

## License

MIT. See [LICENSE](LICENSE).
