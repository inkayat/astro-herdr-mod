#!/bin/sh
# Astro Agent inbox. Written by the Astro Agent mod, which replaces edits. Needs sh, jq and hc.
#   draft                                                        make the private drafts folder; print a new draft's file path
#   send [--id <agent id>] --draft <draft name> [--] <agent name>  queue that draft (named by the last part of its path)
#   inbox | read <message id> | ack <message id>                 your own messages, in your agent's terminal
# Messages are files in ./inbox/<agent id>/queued, moved to ./inbox/<agent id>/acked when acknowledged.
# send prints `refused: <why>` (exit 2) when nothing was queued, else `queued <id> for <name>` and then
# `notified <name>` (exit 0), `not notified: <why>` (exit 10) or `notice unconfirmed: <why>` (exit 11).
set -u
umask 077
# The command works inside the folder it was started from. It changes into that folder once, following the same
# links the system followed to open this file (cd -P), and from then on uses only relative paths: no folder name is
# captured, shortened or rebuilt. The folder's spelling comes from $0 by parameter expansion, which keeps every byte.
case $0 in
  */*) here=${0%/*} ;;
  *) printf 'astro-msg: run it by its path, for example sh ./astro-msg\n' >&2; exit 1 ;;
esac
# Commands are found as the caller would find them. Before the cd below, each tool this command runs is looked up along
# the caller's PATH, where relative and empty entries mean the caller's folder ($PWD, set by sh), and is then called by
# the path found. No folder name goes back into PATH, where a colon in it would split it. After the cd, PATH keeps only
# its absolute entries, for the programs those tools start themselves.
if [ -n "${PATH+set}" ]; then
  for tool in hc jq sed od tr date mkdir chmod find rm mv cat ls head; do
    rest="$PATH:"
    while [ -n "$rest" ]; do
      entry=${rest%%:*} rest=${rest#*:}
      case $entry in /*) dir=$entry ;; '') dir=$PWD ;; *) dir=$PWD/$entry ;; esac
      if [ -f "$dir/$tool" ] && [ -x "$dir/$tool" ]; then
        # Only the fixed tool name is part of the evaluated text; the path found stays in a variable.
        eval "tool_$tool=\$dir/$tool; $tool() { \"\$tool_$tool\" \"\$@\"; }"
        break
      fi
    done
  done
  rest="$PATH:" path=''
  while [ -n "$rest" ]; do
    entry=${rest%%:*} rest=${rest#*:}
    case $entry in /*) path="$path${path:+:}$entry" ;; esac
  done
  PATH=$path
fi
CDPATH= cd -P -- "${here:-/}" || exit 1
root=inbox
drafts=drafts
notice='Astro inbox: you have a new message. Follow your Astro inbox instructions to read and acknowledge it.'
hex='[0-9a-f]'
# The drafts folder is Astro's own only as a real directory, not a link to another one.
own_drafts() { [ -d "$drafts" ] && [ ! -h "$drafts" ]; }

fail() { printf 'astro-msg: %s\n' "$*" >&2; exit 1; }
refuse() { printf 'refused: %s\n' "$*"; exit 2; }
# Whole-token checks: case patterns match the entire argument, and none of these classes admit a line break.
digits() { case $1 in '' | *[!0-9]*) return 1 ;; esac; }
is_id() { case $1 in aa-$hex$hex$hex$hex$hex$hex$hex$hex-$hex$hex$hex$hex-$hex$hex$hex$hex-$hex$hex$hex$hex-$hex$hex$hex$hex$hex$hex$hex$hex$hex$hex$hex$hex) ;; *) return 1 ;; esac; }
is_msg() {
  case $1 in *-*-$hex$hex$hex$hex$hex$hex$hex$hex) ;; *) return 1 ;; esac
  rest=${1#*-}
  digits "${1%%-*}" && [ ${#1} -ge 21 ] && digits "${rest%-*}"
}
# herdr-core's name rule (0.1.23); like Astro, also refuse t+digit names, which look like terminal addresses.
is_name() {
  case $1 in '' | *[!a-z0-9._-]* | [!a-z0-9]* | t[0-9]*) return 1 ;; esac
  [ ${#1} -le 32 ]
}
is_local() { case $1 in t[0-9]*) case $1 in *[!0-9a-z]*) return 1 ;; esac ;; *) return 1 ;; esac; }

# One terminal from `hc get --json`, read with jq: state, address, name, Astro id and herdr-core's status word.
# A value that is not a string, or that holds a control character, reads as empty and so fails every check.
look() {
  json=$(hc get --json -- "$1" 2>/dev/null) || return 1
  fields=$(printf '%s' "$json" | jq -r '[.state, .address, .name, .labels["astro-agent"], .status.state]
    | map(if type == "string" and (explode | all(. > 31 and . != 127)) then . else "" end) | join("\u001f")' 2>/dev/null) || return 1
  sep=$(printf '\037')
  IFS=$sep read -r t_state t_address t_name t_id t_status <<EOF
$fields
EOF
}

mybox() {
  command -v jq >/dev/null 2>&1 || fail "jq is not installed"
  is_local "${HC_TERMINAL_ID:-}" || fail "run this in your Astro Agent's terminal"
  look "$HC_TERMINAL_ID" || fail "cannot look up this terminal"
  is_id "$t_id" || fail "this terminal is not a named Astro Agent"
  printf '%s/%s' "$root" "$t_id"
}

# A fixed, content-free notice, only to the same live agent. Whichever launcher it runs, herdr-core's own status words
# (idle, working, done, blocked, error) decide whether it may go; a provider's app name is never checked.
notify() { # <address> <agent id> <name>
  address=$1 id=$2 name=$3
  look "$address" || { printf 'not notified: %s stopped\n' "$name"; exit 10; }
  if [ "$t_state" != live ] || [ "$t_id" != "$id" ]; then printf 'not notified: %s is no longer the same agent\n' "$name"; exit 10; fi
  [ -n "$t_status" ] || { printf 'not notified: %s is not reporting a status\n' "$name"; exit 10; }
  case $t_status in
    idle | working) set -- --if "$t_status" ;;
    # --if takes only idle or working; the notice holds no message text, and herdr-core still refuses a blocked agent.
    done) set -- ;;
    *) printf 'not notified: %s is %s\n' "$name" "$t_status"; exit 10 ;;
  esac
  if out=$(hc send --json "$@" -- "$address" "$notice" 2>&1); then printf 'notified %s\n' "$name"; exit 0; fi
  # herdr-core reports these before it types anything; anything else may come after the notice went in.
  kind=$(printf '%s' "$out" | jq -r '.error.kind // empty' 2>/dev/null)
  why=$(printf '%s' "$out" | jq -r '.error.message // empty' 2>/dev/null)
  case $kind in
    blocked | status_mismatch | not_found | finished) printf 'not notified: %s\n' "$why"; exit 10 ;;
  esac
  printf 'notice unconfirmed: %s\n' "$(printf '%s' "${why:-$out}" | tr '\n' ' ' | sed 's/ *$//')"
  exit 11
}

send() {
  bound='' expect='' draft=''
  while [ $# -gt 0 ]; do
    case $1 in
      # Given --id binds the send to that agent, even when its value is empty (then refused below).
      --id) [ $# -ge 2 ] || refuse "--id needs a value"; bound=1 expect=$2; shift 2 ;;
      --draft) [ $# -ge 2 ] || refuse "--draft needs a value"; draft=$2; shift 2 ;;
      --) shift; break ;;
      -*) refuse "unknown option $1" ;;
      *) break ;;
    esac
  done
  # A draft is named, not given by path: only the file of that name in Astro's own drafts folder is read, and removed on every outcome.
  is_msg "$draft" || refuse "give the draft name: the last part of the path astro-msg draft printed"
  own_drafts || refuse "Astro's drafts folder is missing or not its own"
  file="$drafts/$draft"
  { [ -f "$file" ] && [ ! -h "$file" ]; } || refuse "no draft named $draft"
  trap 'rm -f "$file"' EXIT
  [ $# -eq 1 ] || refuse "usage: astro-msg send [--id <agent id>] --draft <draft name> <agent name>"
  to=$1
  is_name "$to" || refuse "not an agent name: $to"
  [ -z "$bound" ] || is_id "$expect" || refuse "not an Astro agent id"
  [ -n "$(tr -d '[:space:]' < "$file")" ] || refuse "the message is empty"
  command -v jq >/dev/null 2>&1 || refuse "jq is not installed"
  look "$to" || refuse "no running agent is named $to"
  [ "$t_state" = live ] || refuse "$to is not running"
  { [ "$t_name" = "$to" ] && is_local "$t_address"; } || refuse "$to is not running here"
  is_id "$t_id" || refuse "$to is not a named Astro Agent"
  [ -z "$bound" ] || [ "$t_id" = "$expect" ] || refuse "the name $to now belongs to a different agent; choose it again"
  id=$t_id address=$t_address
  # The sender is who ran this: a person (no terminal), else the agent in this terminal. It is not authenticated.
  from=person
  if [ -n "${HC_TERMINAL_ID:-}" ]; then
    from=terminal
    if is_local "$HC_TERMINAL_ID" && look "$HC_TERMINAL_ID" && is_id "$t_id" && is_name "$t_name"; then from="$t_name $t_id"; fi
  fi
  box="$root/$id"
  mkdir -p "$box/tmp" "$box/queued" "$box/acked" || refuse "cannot create the inbox of $to"
  msg="$(date +%s)-$$-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')"
  is_msg "$msg" || refuse "cannot make a message id"
  { printf 'id: %s\nfrom: %s\nto: %s %s\nat: %s\n\n' "$msg" "$from" "$to" "$id" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    cat "$file"; } > "$box/tmp/$msg" || refuse "cannot write the message"
  # One rename on the same file system: the message appears in queued whole or not at all.
  mv "$box/tmp/$msg" "$box/queued/$msg" || refuse "cannot queue the message"
  printf 'queued %s for %s\n' "$msg" "$to"
  notify "$address" "$id" "$to"
}

[ $# -ge 1 ] || fail "usage: astro-msg draft|send|inbox|read|ack"
command=$1; shift
case $command in
  draft)
    mkdir -p "$drafts" && own_drafts && chmod 700 "$drafts" || fail "cannot make Astro's private drafts folder"
    # No timer: each new draft first removes unsent drafts older than a day; until then they stay in this private folder.
    find "$drafts" -type f -mmin +1440 -exec "${tool_rm:-rm}" -f {} + 2>/dev/null
    msg="$(date +%s)-$$-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')"
    is_msg "$msg" || fail "cannot make a draft name"
    # The new draft's path as the caller spelled this folder: the same folder this command now works in.
    printf '%s/%s/%s\n' "$here" "$drafts" "$msg" ;;
  send) send "$@" ;;
  inbox)
    box=$(mybox) || exit 1
    [ -d "$box/queued" ] || exit 0
    # Oldest first: a message keeps the time it was written through its rename into queued.
    ls -1tr "$box/queued" | while IFS= read -r msg; do
      is_msg "$msg" && printf '%s %s\n' "$msg" "$(sed -n 's/^from: //p' "$box/queued/$msg" | head -n 1)"
    done ;;
  read)
    [ $# -eq 1 ] && is_msg "$1" || fail "usage: astro-msg read <message id>"
    box=$(mybox) || exit 1
    for state in queued acked; do [ -f "$box/$state/$1" ] && { cat "$box/$state/$1"; exit; }; done
    fail "no message $1 in your inbox" ;;
  ack)
    [ $# -eq 1 ] && is_msg "$1" || fail "usage: astro-msg ack <message id>"
    box=$(mybox) || exit 1
    [ -f "$box/queued/$1" ] || fail "no queued message $1 in your inbox"
    mv "$box/queued/$1" "$box/acked/$1" || fail "cannot acknowledge $1"
    printf 'acknowledged %s\n' "$1" ;;
  *) fail "unknown command $command" ;;
esac
