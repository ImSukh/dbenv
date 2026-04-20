export type Shell = "zsh" | "bash" | "fish" | "unknown";

export function detectShell(): Shell {
  const sh = Bun.env.SHELL ?? "";
  const base = sh.split("/").pop() ?? "";
  if (base === "zsh") return "zsh";
  if (base === "bash") return "bash";
  if (base === "fish") return "fish";
  return "unknown";
}

export function completionScript(shell: Shell): string {
  switch (shell) {
    case "zsh":
      return ZSH_COMPLETION;
    case "bash":
      return BASH_COMPLETION;
    case "fish":
      return FISH_COMPLETION;
    default:
      return `# dbenv: unable to detect shell from $SHELL. Supported: zsh, bash, fish.\n`;
  }
}

const SUBCOMMANDS = [
  "init",
  "add",
  "edit",
  "remove",
  "list",
  "current",
  "test",
  "doctor",
  "help",
  "version",
];

const ZSH_COMPLETION = `# dbenv zsh completion
_dbenv() {
  local -a subcmds
  subcmds=(${SUBCOMMANDS.map((c) => `'${c}'`).join(" ")})
  if (( CURRENT == 2 )); then
    _describe 'subcommand' subcmds
    return
  fi
  case "\${words[2]}" in
    add|edit|remove|test|current)
      local -a names
      names=(\${(f)"$(dbenv list --names 2>/dev/null)"})
      _describe 'connection' names
      ;;
  esac
}
compdef _dbenv dbenv
`;

const BASH_COMPLETION = `# dbenv bash completion
_dbenv() {
  local cur prev
  COMPREPLY=()
  cur="\${COMP_WORDS[COMP_CWORD]}"
  prev="\${COMP_WORDS[COMP_CWORD-1]}"
  if [ "$COMP_CWORD" -eq 1 ]; then
    COMPREPLY=( $(compgen -W "${SUBCOMMANDS.join(" ")}" -- "$cur") )
    return
  fi
  case "$prev" in
    add|edit|remove|test|current)
      local names
      names=$(dbenv list --names 2>/dev/null)
      COMPREPLY=( $(compgen -W "$names" -- "$cur") )
      ;;
  esac
}
complete -F _dbenv dbenv
`;

const FISH_COMPLETION = `# dbenv fish completion
complete -c dbenv -f
${SUBCOMMANDS.map((s) => `complete -c dbenv -n '__fish_use_subcommand' -a '${s}'`).join("\n")}
for sub in add edit remove test current
  complete -c dbenv -n "__fish_seen_subcommand_from $sub" -a '(dbenv list --names 2>/dev/null)'
end
`;
