#!/bin/bash
set -euo pipefail
umask 077

script_dir="$(cd "$(dirname "$0")" && pwd)"
label="com.dsh-mesh.web"
port="3080"
profile="web"
dsh_home="${DSH_HOME:-$HOME/.dsh}"
plist_dir="$HOME/Library/LaunchAgents"
domain="gui/$(id -u)"
working_directory="$HOME"
readiness_timeout="45"
extra_patch=""

usage() {
  echo "usage: $0 [--label LABEL] [--port PORT] [--dsh-home PATH] [--plist-dir PATH] [--domain DOMAIN] [--working-directory PATH] [--readiness-timeout SECONDS] [--extra-patch FILE]" >&2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --label) label="$2"; shift 2 ;;
    --port) port="$2"; shift 2 ;;
    --dsh-home) dsh_home="$2"; shift 2 ;;
    --plist-dir) plist_dir="$2"; shift 2 ;;
    --domain) domain="$2"; shift 2 ;;
    --working-directory) working_directory="$2"; shift 2 ;;
    --readiness-timeout) readiness_timeout="$2"; shift 2 ;;
    --extra-patch) extra_patch="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) usage; exit 2 ;;
  esac
done

[[ "$label" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "invalid label: $label" >&2; exit 2; }
[[ "$port" =~ ^[0-9]+$ ]] && (( port >= 1 && port <= 65535 )) || { echo "invalid port: $port" >&2; exit 2; }
[[ "$readiness_timeout" =~ ^[0-9]+$ ]] || { echo "invalid readiness timeout: $readiness_timeout" >&2; exit 2; }
[[ -z "$extra_patch" || -f "$extra_patch" ]] || { echo "extra patch not found: $extra_patch" >&2; exit 2; }

dsh_bin="$(command -v dsh || true)"
[[ -n "$dsh_bin" ]] || { echo "dsh is not on PATH" >&2; exit 1; }
dsh_version="$($dsh_bin --version 2>/dev/null)"
[[ "$dsh_version" == "0.1.0-rc.7" ]] || { echo "expected dsh 0.1.0-rc.7, found $dsh_version" >&2; exit 1; }

rendered_patch="$(mktemp -t dsh-mesh-patch)"
trap 'rm -f "$rendered_patch"' EXIT
cat "$script_dir/cordis.patch.yml" > "$rendered_patch"
if [[ -n "$extra_patch" ]]; then
  printf '\n# --- machine-local rows from %s ---\n' "$extra_patch" >> "$rendered_patch"
  cat "$extra_patch" >> "$rendered_patch"
fi

logs_dir="$dsh_home/logs"
profile_dir="$dsh_home/profiles/$profile"
patch_path="$profile_dir/cordis.patch.yml"
patch_backup="$profile_dir/cordis.patch.yml.before-dsh-mesh"
patch_owner="$profile_dir/.dsh-mesh-service-owner"
plist_path="$plist_dir/$label.plist"
plist_backup="$plist_path.before-dsh-mesh-install"
stdout_log="$logs_dir/$label.stdout.log"
stderr_log="$logs_dir/$label.stderr.log"
mkdir -p "$plist_dir" "$logs_dir" "$profile_dir"
chmod 700 "$logs_dir" "$profile_dir"
claimed_patch=0
mutation_started=0
prior_loaded=0
if launchctl print "$domain/$label" >/dev/null 2>&1; then prior_loaded=1; fi
[[ ! -e "$plist_backup" ]] || { echo "refusing to overwrite pending plist backup: $plist_backup" >&2; exit 1; }

rollback() {
  (( mutation_started )) || return 0
  if launchctl print "$domain/$label" >/dev/null 2>&1; then
    launchctl bootout "$domain/$label" >/dev/null 2>&1 || true
  fi
  [[ ! -f "$plist_path" ]] || rm "$plist_path"
  if [[ -f "$plist_backup" ]]; then
    mv "$plist_backup" "$plist_path"
    if (( prior_loaded )); then
      launchctl bootstrap "$domain" "$plist_path" >/dev/null 2>&1 || true
      launchctl kickstart -k "$domain/$label" >/dev/null 2>&1 || true
    fi
  fi
  if (( claimed_patch )) && { [[ ! -e "$patch_path" ]] || cmp -s "$rendered_patch" "$patch_path"; }; then
    [[ ! -f "$patch_path" ]] || rm "$patch_path"
    if [[ -f "$patch_backup" ]]; then mv "$patch_backup" "$patch_path"; fi
    [[ ! -f "$patch_owner" ]] || rm "$patch_owner"
  fi
}
trap 'status=$?; rm -f "$rendered_patch"; if (( status != 0 )); then rollback; fi' EXIT

needs_claim=0
if [[ -f "$patch_owner" ]]; then
  owner="$(<"$patch_owner")"
  [[ "$owner" == "$label" ]] || { echo "profile patch is owned by launchd label $owner; use a distinct DSH_HOME" >&2; exit 1; }
  if [[ -f "$patch_path" ]] && ! cmp -s "$rendered_patch" "$patch_path"; then
    echo "owned profile patch was modified; refusing to overwrite: $patch_path" >&2
    exit 1
  fi
else
  [[ ! -e "$patch_backup" ]] || { echo "refusing to overwrite existing profile patch backup: $patch_backup" >&2; exit 1; }
  needs_claim=1
fi
mutation_started=1
if (( needs_claim )); then
  claimed_patch=1
  if [[ -f "$patch_path" ]]; then mv "$patch_path" "$patch_backup"; fi
  printf '%s\n' "$label" > "$patch_owner"
  chmod 600 "$patch_owner"
fi
cp "$rendered_patch" "$patch_path"
chmod 600 "$patch_path"

if [[ -f "$plist_path" ]]; then cp "$plist_path" "$plist_backup"; fi

xml_escape() {
  local value="$1"
  value="${value//&/&amp;}"
  value="${value//</&lt;}"
  value="${value//>/&gt;}"
  value="${value//\"/&quot;}"
  printf '%s' "$value"
}

sed_escape() {
  printf '%s' "$1" | sed 's/[&|\\]/\\&/g'
}

launch_path="$(dirname "$dsh_bin"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
sed \
  -e "s|__LABEL__|$(sed_escape "$(xml_escape "$label")")|g" \
  -e "s|__DSH_BIN__|$(sed_escape "$(xml_escape "$dsh_bin")")|g" \
  -e "s|__PORT__|$port|g" \
  -e "s|__DSH_HOME__|$(sed_escape "$(xml_escape "$dsh_home")")|g" \
  -e "s|__PATH__|$(sed_escape "$(xml_escape "$launch_path")")|g" \
  -e "s|__WORKING_DIRECTORY__|$(sed_escape "$(xml_escape "$working_directory")")|g" \
  -e "s|__STDOUT_LOG__|$(sed_escape "$(xml_escape "$stdout_log")")|g" \
  -e "s|__STDERR_LOG__|$(sed_escape "$(xml_escape "$stderr_log")")|g" \
  "$script_dir/com.dsh-mesh.web.plist.template" > "$plist_path"
chmod 600 "$plist_path"
plutil -lint "$plist_path" >/dev/null

if launchctl print "$domain/$label" >/dev/null 2>&1; then
  launchctl bootout "$domain/$label"
fi
launchctl bootstrap "$domain" "$plist_path"
launchctl kickstart -k "$domain/$label"

deadline=$((SECONDS + readiness_timeout))
ready=""
while (( SECONDS < deadline )); do
  response="$(curl -fsS --max-time 2 -X POST "http://127.0.0.1:$port/api/host.describe" \
    -H 'content-type: application/json' \
    -d '{"type":"client-request","rpcId":"service-ready","method":"host.describe","payload":{}}' 2>/dev/null || true)"
  if [[ "$response" == *'"type":"server-response"'* && "$response" == *'"ok":true'* ]]; then
    ready="$response"
    break
  fi
  sleep 1
done

if [[ -z "$ready" ]]; then
  echo "dsh did not become ready on 127.0.0.1:$port within ${readiness_timeout}s" >&2
  echo "launchd service: $domain/$label" >&2
  echo "logs: $stdout_log and $stderr_log" >&2
  exit 1
fi

echo "installed: $domain/$label"
echo "plist: $plist_path"
echo "profile patch: $patch_path"
echo "logs: $stdout_log and $stderr_log"
echo "ready: $ready"
[[ ! -f "$plist_backup" ]] || rm "$plist_backup"
trap - EXIT
