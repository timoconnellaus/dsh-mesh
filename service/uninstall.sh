#!/bin/bash
set -euo pipefail

label="com.dsh-mesh.web"
plist_dir="$HOME/Library/LaunchAgents"
domain="gui/$(id -u)"
dsh_home="${DSH_HOME:-$HOME/.dsh}"

usage() {
  echo "usage: $0 [--label LABEL] [--plist-dir PATH] [--domain DOMAIN] [--dsh-home PATH]" >&2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --label) label="$2"; shift 2 ;;
    --plist-dir) plist_dir="$2"; shift 2 ;;
    --domain) domain="$2"; shift 2 ;;
    --dsh-home) dsh_home="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) usage; exit 2 ;;
  esac
done

[[ "$label" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "invalid label: $label" >&2; exit 2; }
plist_path="$plist_dir/$label.plist"
patch_path="$dsh_home/profiles/web/cordis.patch.yml"
patch_backup="$dsh_home/profiles/web/cordis.patch.yml.before-dsh-mesh"
patch_owner="$dsh_home/profiles/web/.dsh-mesh-service-owner"

if launchctl print "$domain/$label" >/dev/null 2>&1; then
  launchctl bootout "$domain/$label"
fi
if [[ -f "$plist_path" ]]; then
  rm "$plist_path"
fi
owner=""
if [[ -f "$patch_owner" ]]; then owner="$(<"$patch_owner")"; fi
if [[ "$owner" == "$label" && -f "$patch_path" ]] && cmp -s "$(cd "$(dirname "$0")" && pwd)/cordis.patch.yml" "$patch_path"; then
  rm "$patch_path"
  rm "$patch_owner"
  if [[ -f "$patch_backup" ]]; then
    mv "$patch_backup" "$patch_path"
    echo "restored profile patch: $patch_path"
  else
    echo "removed profile patch: $patch_path"
  fi
fi

echo "uninstalled: $domain/$label"
echo "removed: $plist_path"
echo "logs were retained for diagnosis"
