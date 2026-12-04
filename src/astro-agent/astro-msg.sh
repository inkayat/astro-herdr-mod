#!/bin/sh
# Astro Agent inbox. Written by the Astro Agent mod, which replaces edits.
#   send [--id <agent id>] [--body <text>] [--] <agent name>   queue a message (stdin unless --body)
#   inbox | read <message id> | ack <message id>                your own messages, in your agent's terminal
# Messages are files in ./inbox/<agent id>/queued, moved to ./inbox/<agent id>/acked when acknowledged.
set -u
umask 077
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P) || exit 1
root="$here/inbox"
notice='Astro inbox: you have a new message. Use your astro-inbox skill to read and acknowledge it.'

fail() { printf 'astro-msg: %s\n' "$*" >&2; exit "${status:-1}"; }
matches() { printf '%s\n' "$1" | grep -Eq "$2"; }
is_id() { matches "$1" '^aa-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'; }
is_msg() { matches "$1" '^[0-9]{10,}-[0-9]+-[0-9a-f]{8}$'; }
is_name() { matches "$1" '^[a-z0-9][a-z0-9._-]{0,31}$'; }
# One field of `hc get --json`. Empty when the shape is not what herdr-core 0.1.23 prints, so callers fail closed.
pick() { printf '%s\n' "$1" | sed -n "s/$2/\1/p" | head -n 1; }
agent_id() { pick "$1" '.*[{,]"astro-agent":"\(aa-[0-9a-f-]*\)".*'; }
live() { matches "$1" '[{,]"state":"live"[,}]'; }

mybox() {
  [ -n "${HC_TERMINAL_ID:-}" ] || fail "run this in your Astro Agent's terminal"
  me=$(hc get --json -- "$HC_TERMINAL_ID" 2>/dev/null) || fail "cannot look up this terminal"
  id=$(agent_id "$me")
  is_id "$id" || fail "this terminal is not a named Astro Agent"
  printf '%s/%s' "$root" "$id"
}

notify() { # <address> <agent id> <name>
  status=10 address=$1 id=$2 name=$3
  json=$(hc get --json -- "$address" 2>/dev/null) || fail "queued; not notified: $name stopped"
  { live "$json" && [ "$(agent_id "$json")" = "$id" ]; } || fail "queued; not notified: $name is no longer the same agent"
  [ "$(pick "$json" '.*"status":{[^}]*"app":"\([a-z0-9._-]*\)".*')" = claude-code ] || fail "queued; not notified: $name does not report as Claude Code"
  state=$(pick "$json" '.*"status":{[^}]*"state":"\([a-z]*\)".*')
  case $state in
    idle|working) out=$(hc send --json --if "$state" -- "$address" "$notice" 2>&1) ;;
    # --if takes only idle or working; the notice holds no message text, and herdr-core still refuses a blocked agent.
    done) out=$(hc send --json -- "$address" "$notice" 2>&1) ;;
    *) fail "queued; not notified: $name is ${state:-not reporting a status}" ;;
  esac || fail "queued; not notified: $out"
  printf 'notified %s\n' "$name"
}
send() {
  expect='' body='' given=''
  while [ $# -gt 0 ]; do
    case $1 in
      --id) [ $# -ge 2 ] || fail "--id needs a value"; expect=$2; shift 2 ;;
      --body) [ $# -ge 2 ] || fail "--body needs a value"; body=$2; given=1; shift 2 ;;
      --) shift; break ;;
      -*) fail "unknown option $1" ;;
      *) break ;;
    esac
  done
  [ $# -eq 1 ] || fail "usage: astro-msg send <agent name>, with the message on stdin"
  to=$1
  is_name "$to" || fail "not an agent name: $to"
  [ -n "$given" ] || body=$(cat)
  [ -n "$(printf '%s' "$body" | tr -d '[:space:]')" ] || fail "the message is empty"
  json=$(hc get --json -- "$to" 2>/dev/null) || fail "no running agent is named $to"
  live "$json" || fail "$to is not running"
  id=$(agent_id "$json")
  is_id "$id" || fail "$to is not a named Astro Agent"
  [ -z "$expect" ] || [ "$id" = "$expect" ] || fail "the name $to now belongs to a different agent; choose it again"
  address=$(pick "$json" '^{"address":"\([^"]*\)".*')
  [ -n "$address" ] || fail "cannot read the address of $to"
  # The sender is who ran this: a person (no terminal), else the agent in this terminal. It is not authenticated.
  from=person
  if [ -n "${HC_TERMINAL_ID:-}" ]; then
    from=terminal
    sender=$(hc get --json -- "$HC_TERMINAL_ID" 2>/dev/null) || sender=''
    sid=$(agent_id "$sender")
    sname=$(pick "$sender" '.*"labels":{[^}]*},"name":"\([a-z0-9._-]*\)".*')
    if is_id "$sid" && [ -n "$sname" ]; then from="$sname $sid"; fi
  fi
  box="$root/$id"
  mkdir -p "$box/tmp" "$box/queued" "$box/acked" || fail "cannot create the inbox of $to"
  msg="$(date +%s)-$$-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')"
  is_msg "$msg" || fail "cannot make a message id"
  { printf 'id: %s\nfrom: %s\nto: %s %s\nat: %s\n\n' "$msg" "$from" "$to" "$id" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf '%s\n' "$body"; } > "$box/tmp/$msg" || fail "cannot write the message"
  # One rename on the same file system: the message appears in queued whole or not at all.
  mv "$box/tmp/$msg" "$box/queued/$msg" || fail "cannot queue the message"
  printf 'queued %s for %s\n' "$msg" "$to"
  notify "$address" "$id" "$to"
}

[ $# -ge 1 ] || fail "usage: astro-msg send|inbox|read|ack"
command=$1; shift
case $command in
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
    for state in queued acked; do [ -f "$box/$state/$1" ] && exec cat "$box/$state/$1"; done
    fail "no message $1 in your inbox" ;;
  ack)
    [ $# -eq 1 ] && is_msg "$1" || fail "usage: astro-msg ack <message id>"
    box=$(mybox) || exit 1
    [ -f "$box/queued/$1" ] || fail "no queued message $1 in your inbox"
    mv "$box/queued/$1" "$box/acked/$1" || fail "cannot acknowledge $1"
    printf 'acknowledged %s\n' "$1" ;;
  *) fail "unknown command $command" ;;
esac
