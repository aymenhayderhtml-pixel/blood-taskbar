#!/bin/bash
# Checks auto-hide and overview clicks with a virtual mouse at scale 1.5 in a private headless GNOME Shell.
# Usage: test-pointer.sh BAR_BINARY SCREENSHOT_FOLDER
here=$(cd "$(dirname "$0")" && pwd); bar=$(realpath "$1"); shots=$(realpath "$2")
T=$(mktemp -d); ext=$T/data/gnome-shell/extensions/blood-taskbar@local
mkdir -p "$T"/{home/Desktop,config,cache} "$ext"; mkdir -m 700 "$T/run"
cp "$here"/{extension.js,bar.js,metadata.json,../app/open.sh} "$ext/"; cp "$bar" "$ext/taskbar"
mkdir -p "$T/data/applications"
sed "s|^Icon=.*|Icon=$here/../app/blood-taskbar.svg|; s|^Exec=open.sh|Exec=\"$ext/open.sh\"|" "$here/../app/blood-taskbar.desktop" > "$T/data/applications/blood-taskbar.desktop"
env -i PATH=/usr/bin:/bin LANG=C.UTF-8 HOME="$T/home" XDG_CONFIG_HOME="$T/config" XDG_DATA_HOME="$T/data" \
    XDG_CACHE_HOME="$T/cache" XDG_RUNTIME_DIR="$T/run" XDG_CURRENT_DESKTOP=ubuntu:GNOME \
    GNOME_SHELL_SESSION_MODE=ubuntu T="$T" ext="$ext" here="$here" shots="$shots" dbus-run-session -- bash -c '
        gsettings set org.gnome.desktop.interface enable-hot-corners false
        gsettings set org.gnome.mutter experimental-features "[\"scale-monitor-framebuffer\"]"
        gsettings set org.gnome.shell enabled-extensions "[\"blood-taskbar@local\"]"
        gsettings set org.gnome.shell favorite-apps "[\"org.gnome.Nautilus.desktop\", \"firefox_firefox.desktop\"]"
        gnome-shell --headless --wayland --no-x11 --unsafe-mode --virtual-monitor 1920x1080 2> "$T/shell.log" & shell=$!
        sleep 7; timeout 100 python3 "$here/test-pointer.py" "$shots"; code=$?
        kill $shell; wait $shell; exit $code' 2> "$T/bus.log"
code=$?
grep -A5 "Blood Taskbar:\|JS ERROR" "$T/shell.log" && code=1; [ $code = 0 ] || grep -A12 Traceback "$T/bus.log"
fusermount3 -u "$T/run/doc" 2>/dev/null; fusermount3 -u "$T/run/gvfs" 2>/dev/null
sleep 1; mount | grep -q "$T" || rm -rf "$T"
exit $code
