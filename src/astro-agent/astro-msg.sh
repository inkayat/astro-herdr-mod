#!/bin/sh
# Astro Agent inbox. Written by the Astro Agent mod, which replaces edits. Needs sh, jq and hc.
#   draft                                                        make the private drafts folder; print a new draft's file path
#   send [--id <agent id>] --draft <draft name> [--] <agent name>  queue that draft (named by the last part of its path)
#   reply --draft <draft name> [--] <request id>                  answer a peer request from your own inbox
#   inbox | read <message id> | ack <message id>                 your own messages, in your agent's terminal
# Messages are files in ./inbox/<agent id>/queued, moved to ./inbox/<agent id>/acked when acknowledged.
# send and reply print `refused: <why>` (exit 2) when nothing was queued, else `queued <id> for <name>` and then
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
# Two contexts, and the command's PATH is never changed. hc and jq, the programs this command talks to, run as the
# caller runs them: in the caller's folder ($PWD, set by sh) with the caller's PATH, so a project's own tools and their
# helpers work and a tool the caller lacks stays missing.
caller=$PWD
in_caller() ( CDPATH= cd -- "$caller" || exit 127; exec "$@" )
hc() { in_caller hc "$@"; }
jq() { in_caller jq "$@"; }
have() ( unset -f "$1"; CDPATH= cd -- "$caller" && command -v "$1" >/dev/null 2>&1 )
# Storage happens in Astro's folder, entered once below, with the system's own file tools only: each comes from
# /usr/bin or /bin (macOS, Linux and WSL keep them there) and runs with just those folders as its PATH, so neither it
# nor anything it starts can pick a program from the caller's project or from Astro's folder. A tool missing there
# makes the command refuse; it is not looked for anywhere else. Every tool_ value is set here, never inherited.
system_path=/usr/bin:/bin
for tool in sed od tr date mkdir chmod find rm mv cat ls head; do
  found=''
  for dir in /usr/bin /bin; do
    if [ -f "$dir/$tool" ] && [ -x "$dir/$tool" ]; then found=$dir/$tool; break; fi
  done
  # Only the fixed tool name is part of the evaluated text; the path found stays in a variable.
  eval "tool_$tool=\$found"
  if [ -n "$found" ]; then eval "$tool() { PATH=\$system_path \"\$tool_$tool\" \"\$@\"; }"
  else eval "$tool() { printf 'astro-msg: $tool is not in /usr/bin or /bin\n' >&2; return 127; }"; fi
done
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

current_agent() {
  [ "$t_state" = live ] && [ "$t_address" = "$1" ] && is_name "$t_name" && is_id "$t_id"
}

self() { # <error function>
  have jq || "$1" "jq is not installed"
  is_local "${HC_TERMINAL_ID:-}" || "$1" "run this in your Astro Agent's terminal"
  look "$HC_TERMINAL_ID" || "$1" "cannot look up this terminal"
  current_agent "$HC_TERMINAL_ID" || "$1" "this terminal is not a live named Astro Agent"
}

mybox() {
  self fail
  printf '%s/%s' "$root" "$t_id"
}

message_file() { # <inbox folder> <message id>
  for state in queued acked; do
    path="$1/$state/$2"
    if [ -f "$path" ] && [ ! -h "$path" ]; then printf '%s\n' "$path"; return; fi
  done
  return 1
}

# A fixed, content-free notice, only to the same live agent. Whichever launcher it runs, herdr-core's own status words
# (idle, working, done, blocked, error) decide whether it may go; a provider's app name is never checked.
notify() { # <address> <agent id> <name>
  address=$1 id=$2 name=$3
  look "$address" || { printf 'not notified: %s stopped\n' "$name"; exit 10; }
  if [ "$t_state" != live ] || [ "$t_address" != "$address" ] || [ "$t_id" != "$id" ]; then printf 'not notified: %s is no longer the same agent\n' "$name"; exit 10; fi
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

reply_target() { # <request id>
  request=$1
  is_msg "$request" || refuse "give a valid request id"
  self refuse
  from="$t_name $t_id"
  source=$(message_file "$root/$t_id" "$request") || refuse "no message $request in your inbox"
  # Only the envelope before the blank separator has routing metadata. Never route on a display name or body.
  { IFS= read -r stored_id && IFS= read -r ignored && IFS= read -r ignored && IFS= read -r ignored &&
    IFS=' ' read -r kind origin origin_id && IFS= read -r separator; } < "$source" || refuse "not a peer request"
  [ "$stored_id" = "id: $request" ] && [ "$kind" = peer-request: ] && [ -z "$separator" ] &&
    is_local "$origin" && is_id "$origin_id" || refuse "not a peer request"
  look "$origin" && current_agent "$origin" && [ "$t_id" = "$origin_id" ] || refuse "the originating Astro Agent is no longer running"
  to=$t_name id=$t_id address=$t_address
  metadata="peer-reply: $request"
}

outgoing() {
  bound='' expect='' draft=''
  while [ $# -gt 0 ]; do
    case $1 in
      # Given --id binds the send to that agent, even when its value is empty (then refused below).
      --id) [ "$command" = send ] || refuse "reply takes a request id, not a recipient id"
        [ $# -ge 2 ] || refuse "--id needs a value"; bound=1 expect=$2; shift 2 ;;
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
  if [ "$command" = reply ]; then
    [ $# -eq 1 ] || refuse "usage: astro-msg reply --draft <draft name> <request id>"
  else
    [ $# -eq 1 ] || refuse "usage: astro-msg send [--id <agent id>] --draft <draft name> <agent name>"
    to=$1
    is_name "$to" || refuse "not an agent name: $to"
    [ -z "$bound" ] || is_id "$expect" || refuse "not an Astro agent id"
  fi
  [ -n "$(tr -d '[:space:]' < "$file")" ] || refuse "the message is empty"
  metadata=''
  if [ "$command" = reply ]; then
    reply_target "$1"
  else
    have jq || refuse "jq is not installed"
    look "$to" || refuse "no running agent is named $to"
    [ "$t_state" = live ] || refuse "$to is not running"
    { [ "$t_name" = "$to" ] && is_local "$t_address"; } || refuse "$to is not running here"
    is_id "$t_id" || refuse "$to is not a named Astro Agent"
    [ -z "$bound" ] || [ "$t_id" = "$expect" ] || refuse "the name $to now belongs to a different agent; choose it again"
    id=$t_id address=$t_address
    from=person
    if [ -n "${HC_TERMINAL_ID:-}" ]; then
      from=terminal
      if is_local "$HC_TERMINAL_ID" && look "$HC_TERMINAL_ID" && current_agent "$HC_TERMINAL_ID"; then
        from="$t_name $t_id"
        metadata="peer-request: $t_address $t_id"
      fi
    fi
  fi
  box="$root/$id"
  mkdir -p "$box/tmp" "$box/queued" "$box/acked" || refuse "cannot create the inbox of $to"
  msg="$(date +%s)-$$-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')"
  is_msg "$msg" || refuse "cannot make a message id"
  { printf 'id: %s\nfrom: %s\nto: %s %s\nat: %s\n' "$msg" "$from" "$to" "$id" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    if [ -n "$metadata" ]; then printf '%s\n' "$metadata"; fi
    printf '\n'
    cat "$file"; } > "$box/tmp/$msg" || refuse "cannot write the message"
  # One rename on the same file system: the message appears in queued whole or not at all.
  mv "$box/tmp/$msg" "$box/queued/$msg" || refuse "cannot queue the message"
  printf 'queued %s for %s\n' "$msg" "$to"
  notify "$address" "$id" "$to"
}

[ $# -ge 1 ] || fail "usage: astro-msg draft|send|reply|inbox|read|ack"
command=$1; shift
case $command in
  draft)
    mkdir -p "$drafts" && own_drafts && chmod 700 "$drafts" || fail "cannot make Astro's private drafts folder"
    # No timer: each new draft first removes unsent drafts older than a day; until then they stay in this private folder.
    # find starts rm itself, so it gets the system rm set above; with either tool missing, nothing is swept.
    if [ -n "$tool_find" ] && [ -n "$tool_rm" ]; then find "$drafts" -type f -mmin +1440 -exec "$tool_rm" -f {} + 2>/dev/null; fi
    msg="$(date +%s)-$$-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')"
    is_msg "$msg" || fail "cannot make a draft name"
    # The new draft's path as the caller spelled this folder: the same folder this command now works in.
    printf '%s/%s/%s\n' "$here" "$drafts" "$msg" ;;
  send | reply) outgoing "$@" ;;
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
    file=$(message_file "$box" "$1") || fail "no message $1 in your inbox"
    cat "$file" ;;
  ack)
    [ $# -eq 1 ] && is_msg "$1" || fail "usage: astro-msg ack <message id>"
    box=$(mybox) || exit 1
    [ -f "$box/queued/$1" ] || fail "no queued message $1 in your inbox"
    mv "$box/queued/$1" "$box/acked/$1" || fail "cannot acknowledge $1"
    printf 'acknowledged %s\n' "$1" ;;
  *) fail "unknown command $command" ;;
esac
