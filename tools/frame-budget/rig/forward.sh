#!/usr/bin/env bash
# Forwards a rig's Chrome debugging port (9222) to this Mac, through Session Manager, so the harness
# attaches with `--remote <port>`. Runs until stopped (Ctrl-C): leave it in its own terminal, one per
# rig. A forward is not for ever: the session ends on its own after some tens of minutes, and one
# opened in the seconds after a machine's agent comes online can hang open without ever passing a
# connection. So this keeps watch: the session is opened again whenever it ends, and killed and
# opened again when Chrome has not answered through it for 30 s. A sample in flight when that
# happens is lost, and the chain (`chain.mjs`) puts that job back on the queue.
#
# `aws ssm start-session` does the forwarding through a child, `session-manager-plugin`, which
# outlives it when `aws` alone is killed (about 30 MB each; one rig once left 24 behind). So each
# session runs in a process group of its own, and the whole group is stopped: when the session is
# opened again, and when this script ends for any reason.
#
#   engine/tools/frame-budget/rig/forward.sh <instance id> [local port, 9333 by default]
set -uo pipefail

if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then
  echo "usage: $0 <instance id> [local port]" >&2
  exit 2
fi

instance="$1"
port="${2:-9333}"
# Seconds without an answer from Chrome through the forward before it is opened again.
quiet_limit=30

say() { echo "$(date '+%H:%M:%S') forward ${port}: $*" >&2; }

session=""
# Stops the session's whole process group: TERM, then KILL for whatever is still there 2 s on.
stop_session() {
  [ -n "$session" ] || return 0
  kill -TERM -- "-$session" 2>/dev/null
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    kill -0 -- "-$session" 2>/dev/null || break
    sleep 0.2
  done
  kill -KILL -- "-$session" 2>/dev/null
  wait "$session" 2>/dev/null
  session=""
}
cleanup() {
  # A second signal must not cut the stopping short.
  trap '' INT TERM HUP
  trap - EXIT
  stop_session
  exit 0
}
trap cleanup EXIT INT TERM HUP

while :; do
  started=$(date +%s)
  # Job control for this one launch gives the session a process group of its own, whose id is its pid:
  # `aws` and its plugin are stopped together by signalling the group, even after `aws` has exited and
  # left the plugin. Off again at once, so that a Ctrl-C still reaches this script and its own commands.
  # A group in the background may not read the terminal, so the session is given no input.
  set -m
  aws ssm start-session --region us-east-1 --target "$instance" \
    --document-name AWS-StartPortForwardingSession \
    --parameters "portNumber=9222,localPortNumber=${port}" < /dev/null &
  session=$!
  set +m
  quiet=0
  while kill -0 "$session" 2>/dev/null; do
    sleep 5
    if curl -s --max-time 4 "http://127.0.0.1:${port}/json/version" >/dev/null; then
      quiet=0
    else
      quiet=$((quiet + 5))
      if [ "$quiet" -ge "$quiet_limit" ]; then
        say "no answer from Chrome for ${quiet} s: opening the session again"
        break
      fi
    fi
  done
  stop_session
  say "session ended after $(( $(date +%s) - started )) s; opening it again in 5 s"
  sleep 5
done
