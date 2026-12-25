#!/bin/sh
# Builds the bar and copies the extension for this user. If the bar is already in use, the new version starts at once.
set -e
cd "$(dirname "$(readlink -f "$0")")"
mkdir -p out
./b pkg fetch
./b build bar.main --release -o out/taskbar
dest="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/blood-taskbar@local"
mkdir -p "$dest"
cp extension/metadata.json extension/extension.js extension/bar.js app/open.sh "$dest/"
# rename, because a running binary cannot be overwritten
cp out/taskbar "$dest/taskbar.new"
mv "$dest/taskbar.new" "$dest/taskbar"
data="${XDG_DATA_HOME:-$HOME/.local/share}"
mkdir -p "$data/applications" "$data/icons/hicolor/scalable/apps"
# a full path, because GNOME can miss a new icon name until its icon cache is rebuilt
icon="$data/icons/hicolor/scalable/apps/blood-taskbar.svg"
sed "s|^Icon=.*|Icon=$icon|; s|^Exec=open.sh|Exec=\"$dest/open.sh\"|" app/blood-taskbar.desktop > "$data/applications/blood-taskbar.desktop"
cp app/blood-taskbar.svg "$icon"
id=blood-taskbar@local
if /usr/bin/gnome-extensions list --enabled 2>/dev/null | grep -qx "$id"; then
    /usr/bin/gnome-extensions disable "$id"
    sleep 1
    /usr/bin/gnome-extensions enable "$id"
    echo "Installed and restarted."
else
    echo "Installed. First time: log out and in once, then open the app Blood Taskbar."
fi
