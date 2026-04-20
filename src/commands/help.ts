export const HELP_TEXT = `dbenv — run SQL against databases using credentials from your OS keychain

USAGE:
  dbenv "<SQL>"               run SQL via the connection from ./.dbenv
  dbenv < query.sql           run SQL from stdin
  dbenv                       open the usql REPL bound to ./.dbenv
  dbenv <subcommand> [args]

SUBCOMMANDS:
  add <name>                  register a connection (interactive)
  edit [name]                 edit metadata or update the password
  remove <name>               delete a connection (metadata + keychain)
  list                        list all connections
  current                     show the resolved connection for this directory
  test [name]                 run "select 1" against a connection
  doctor                      check usql / keychain / config health
  init -                      emit shell completions (eval "$(dbenv init -)")
  help                        show this help
  version                     show version

GLOBAL FLAGS:
  -h, --help                  show help
  -V, --version               show version

ENVIRONMENT:
  DBENV_PASSWORD_<NAME>       override the keychain password for <NAME> (CI escape hatch)
  DBENV_KEYCHAIN=memory       use an in-process mock keychain (for tests)
  XDG_CONFIG_HOME             overrides the config directory (default ~/.config)

SEE ALSO:
  https://github.com/ImSukh/dbenv
  https://github.com/xo/usql
`;

export function runHelp(): number {
  process.stdout.write(HELP_TEXT);
  return 0;
}
