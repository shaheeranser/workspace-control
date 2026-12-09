#!/usr/bin/env bash
set -euo pipefail

project=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
data=${XDG_DATA_HOME:-$HOME/.local/share}
state=${XDG_STATE_HOME:-$HOME/.local/state}/workspace-control
schemas="$data/gnome-shell/extensions/workspace-control@ricing.local/schemas"
schema=org.gnome.shell.extensions.workspace-control
handler=workspace-control-browser.desktop
mime_types=(x-scheme-handler/http x-scheme-handler/https)
helper="$data/workspace-control/open-url"

if [[ ${1:-} == --restore ]]; then
    [[ -f $state/browser-defaults ]] || { echo "No saved browser defaults." >&2; exit 1; }
    mapfile -t previous < "$state/browser-defaults"
    for i in "${!mime_types[@]}"; do
        if [[ $(xdg-mime query default "${mime_types[i]}") == "$handler" ]]; then
            xdg-mime default "${previous[i]}" "${mime_types[i]}"
        fi
    done
    gsettings --schemadir "$schemas" set "$schema" browser-router-pending false
    gsettings --schemadir "$schemas" reset "$schema" browser-command
    exit
fi

if [[ $# != 1 || $1 = -* ]]; then
    echo "Usage: $0 CHROMIUM_EXECUTABLE | --restore" >&2
    exit 2
fi

executable=$(command -v -- "$1")
[[ $executable == /* && -x $executable ]]
[[ -f $schemas/gschemas.compiled ]] || { echo "Install Workspace Control 4 first." >&2; exit 1; }

umask 077
mkdir -p "$state" "$data/workspace-control" "$data/applications"
if [[ ! -e $state/browser-defaults ]]; then
    previous=()
    for mime in "${mime_types[@]}"; do
        current=$(xdg-mime query default "$mime")
        [[ -n $current && $current != "$handler" ]] || {
            echo "Choose an existing browser default before enabling Workspace Control routing." >&2
            exit 1
        }
        previous+=("$current")
    done
    printf '%s\n' "${previous[@]}" > "$state/browser-defaults"
fi

install -m 755 "$project/scripts/workspace-control-open-url" "$helper"
escaped=${helper//\\/\\\\}
escaped=${escaped//\"/\\\"}
escaped=${escaped//\$/\\\$}
escaped=${escaped//\`/\\\`}
cat > "$data/applications/$handler" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Workspace Browser
Exec="$escaped" %u
Icon=web-browser
Terminal=false
Categories=Network;WebBrowser;
MimeType=x-scheme-handler/http;x-scheme-handler/https;
DESKTOP

gsettings --schemadir "$schemas" set "$schema" browser-router-pending true
gsettings --schemadir "$schemas" set "$schema" browser-command "$executable"
echo "Workspace browser routing will activate when Workspace Control loads."
