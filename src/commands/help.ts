export const HELP_TEXT = `dbenv — run SQL against databases using credentials from your OS keychain

USAGE:
  dbenv "<SQL>"               run SQL via the connection from ./.dbenv
  dbenv < query.sql           run SQL from stdin
  dbenv                       open the dbenv REPL bound to ./.dbenv
  dbenv <subcommand> [args]

SUBCOMMANDS:
  add <name>                  register a connection (interactive)
  edit [name]                 edit metadata or update the password
  remove <name>               delete a connection (metadata + keychain)
  list                        list all connections
  current                     show the resolved connection for this directory
  test [name]                 run "select 1" against a connection
  doctor                      check runtime / keychain / config health (and updates)
  self-update                 download and replace the binary with the latest release
  init -                      emit shell completions (eval "$(dbenv init -)")
  help                        show this help
  version                     show version

DRIVERS:
  Supported: postgres, mysql (via Bun's built-in SQL drivers), bigquery (REST + gcloud auth).

PASSWORDS:
  add/edit prompt interactively by default. For non-interactive use, pipe to:
    --password-stdin      read one line from stdin
                          (echo "$PW" | dbenv add ... --password-stdin)

GLOBAL FLAGS:
  -h, --help                  show help
  -V, --version               show version
  --json                      emit query results / current as JSON

ENVIRONMENT:
  DBENV_PASSWORD_<NAME>       override the keychain password for <NAME> (CI escape hatch)
  DBENV_KEYCHAIN=memory       use an in-process mock keychain (for tests)
  XDG_CONFIG_HOME             overrides the config directory (default ~/.config)
  XDG_DATA_HOME               overrides the REPL history directory (default ~/.local/share)

SEE ALSO:
  https://github.com/ImSukh/dbenv
`;

export function runHelp(): number {
  process.stdout.write(HELP_TEXT);
  return 0;
}
