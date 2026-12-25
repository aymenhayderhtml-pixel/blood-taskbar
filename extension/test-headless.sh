#!/bin/bash
# Runs the extension in a private headless GNOME Shell and checks it. The live session is not touched.
# Usage: test-headless.sh [BAR_BINARY] [SCREENSHOT.png]    Without BAR_BINARY a GTK stand-in is used.
# KEEP=1 keeps the temporary folder (shell.log, bus.log, in.log: every line the bar received).
set -u
export PATH=/usr/bin:/bin
here=$(cd "$(dirname "$0")" && pwd)
if [ "${1:-}" != --inside ]; then
    bar=${1:+$(realpath "$1")} shot=${2:+$(realpath "$2")}
    T=$(mktemp -d) && mkdir -p "$T"/{home/Desktop,config,data,cache} && mkdir -m 0700 "$T/run" || exit 1
    env -i PATH="$PATH" LANG=C.UTF-8 T="$T" BAR="${bar:-$T/standin}" SHOT="${shot:-}" HOME="$T/home" \
        XDG_CONFIG_HOME="$T/config" XDG_DATA_HOME="$T/data" XDG_CACHE_HOME="$T/cache" \
        XDG_RUNTIME_DIR="$T/run" XDG_CURRENT_DESKTOP=ubuntu:GNOME XDG_SESSION_TYPE=wayland \
        GNOME_SHELL_SESSION_MODE=ubuntu \
        dbus-run-session -- "$here/test-headless.sh" --inside 2> "$T/bus.log"
    code=$?
    if [ -n "${KEEP:-}" ]; then echo "kept $T"; else rm -rf "$T"; fi
    exit $code
fi

uuid=blood-taskbar@local
ext=$XDG_DATA_HOME/gnome-shell/extensions/$uuid
mkdir -p "$ext" "$XDG_DATA_HOME/applications"
cp "$here"/{metadata.json,extension.js,bar.js} "$ext/"
mkfifo "$T/cmd"

# Logs the bar's input and lets the test add commands to its output. The exec keeps the bar as the
# direct child; the helpers must not hold its Wayland socket open.
cat > "$ext/taskbar" <<EOF
#!/bin/bash
echo "\$\$" >> "$T/pids"
( eval "exec \$WAYLAND_SOCKET<&-"; exec cat <> "$T/cmd" ) & 
exec "$BAR" < <(eval "exec \$WAYLAND_SOCKET<&-"; exec tee -a "$T/in.log")
EOF
cat > "$T/window" <<'EOF'
#!/usr/bin/gjs -m
import Gtk from 'gi://Gtk?version=4.0';
import GLib from 'gi://GLib';
const [id, title, w, h] = ARGV;
GLib.set_prgname(id);
Gtk.init();
const win = new Gtk.Window({title, default_width: +w, default_height: +h, decorated: +h > 100});
win.connect('close-request', () => loop.quit());
const loop = new GLib.MainLoop(null, false);
win.present();
loop.run();
EOF
cat > "$T/standin" <<EOF
#!/bin/bash
( eval "exec \$WAYLAND_SOCKET<&-"; exec cat > /dev/null ) <&0 &
exec "$T/window" blood.standin Bar 400 48
EOF
printf '[Desktop Entry]\nType=Application\nName=Test\nExec=%s test.win Launched 300 200\n' \
    "$T/window" > "$XDG_DATA_HOME/applications/test.win.desktop"
chmod +x "$ext/taskbar" "$T/window" "$T/standin"

gsettings set org.gnome.shell enabled-extensions "['$uuid']"
gsettings set org.gnome.shell favorite-apps "['test.win.desktop']"
gsettings set org.gnome.shell welcome-dialog-last-shown-version 999
gnome-shell --headless --wayland --no-x11 --unsafe-mode --virtual-monitor 1280x720 \
    --wayland-display blood-test > "$T/shell.log" 2>&1 &
shell=$!
trap 'kill $shell $(jobs -p) 2>/dev/null; pkill -f "$T/" ; wait 2>/dev/null' EXIT
export WAYLAND_DISPLAY=blood-test

failed=0
js() { # prints the JSON result of a JavaScript expression run inside the shell
    gdbus call --session -d org.gnome.Shell -o /org/gnome/Shell -m org.gnome.Shell.Eval \
        "(() => { const X = Main.extensionManager.lookup('$uuid'); const E = X?.stateObj?._bar;
          const W = t => global.display.list_all_windows().find(w => w.title === t);
          const Bar = () => global.display.list_all_windows().find(w => E._client?.owns_window(w));
          return $1; })()" 2>&1
}
check() { # NAME COMMAND...   waits up to 10 s for the command to succeed
    local name=$1; shift
    for _ in $(seq 50); do "$@" && { echo "ok    $name"; return; }; sleep 0.2; done
    echo "FAIL  $name"; failed=1
}
is() { [[ $(js "$1") == "(true, '$2')" ]]; }
got() { grep -qP -- "$1" "$T/in.log" 2>/dev/null; }
last() { [[ $(grep -P "^[WR]\t$1(\t|\$)" "$T/in.log" | tail -1) =~ $2 ]]; }
send() { printf "$1\n" > "$T/cmd"; }
work='(m => global.workspace_manager.get_active_workspace().get_work_area_for_monitor(m))(Main.layoutManager.primaryIndex)'

check "extension active" is 'X?.state' 1
check "window is a dock" is 'Bar()?.window_type === imports.gi.Meta.WindowType.DOCK' true
check "frame fills the left side below the panel" is '(r => [r.x, r.y, r.width, r.height].join())(Bar().get_frame_rect())' '"0,32,56,688"'
check "no space reserved, bar hidden" is "[($work).x, E._edge.width, Bar().get_compositor_private().translation_x].join()" '"0,1,-56"'
check "dock on all workspaces, no focus" is '[Bar().on_all_workspaces, Bar().has_focus()].join()' '"true,false"'
check "ubuntu-dock hidden" is 'E._dockWanted && !Main.layoutManager._trackedActors.some(a => a.actor.name === "dashtodockContainer")' true
check "S line" got '^S\t1280$'
check "D 0 line" got '^D\t0$'
check "F line" got '^F\ttest.win.desktop$'
js 'Main.layoutManager.emit("monitors-changed"), Bar().move_resize_frame(false, 50, 50, 600, 90)' >/dev/null
check "moved bar is put back" is '(r => [r.x, r.y, r.width, r.height].join())(Bar().get_frame_rect())' '"0,32,56,688"'
gsettings set org.gnome.desktop.interface color-scheme prefer-dark
check "D 1 line" got '^D\t1$'

"$T/window" test.win $'One\ttab' 300 200 &
"$T/window" unknown.app Two 300 200 &
check "W line, tab cleaned, desktop id" got '^W\t\d+\t[01]\t0\t0\ttest.win.desktop\tOne tab$'
check "W line, unknown app" got '^W\t\d+\t[01]\t0\t0\t\tTwo$'
one=$(grep -P '\tOne tab$' "$T/in.log" | tail -1 | cut -f2)
two=$(grep -P '\tTwo$' "$T/in.log" | tail -1 | cut -f2)
focus_two() { js 'Main.activateWindow(W("Two"))' >/dev/null; sleep 0.5; last "$two" $'^W\t[0-9]+\t1\t0'; }
check "both mapped" is 'W("One\ttab").mapped && W("Two").mapped' true
sleep 1 # a new window takes the focus
check "Two focused" focus_two
[ -n "$SHOT" ] && sleep 1 && gdbus call --session -d org.gnome.Shell.Screenshot -o /org/gnome/Shell/Screenshot \
    -m org.gnome.Shell.Screenshot.Screenshot false false "$SHOT"
send "A\t$two"; check "A minimises the focused window" last "$two" $'^W\t[0-9]+\t0\t1'
send "A\t$two"; check "A activates it again" last "$two" $'^W\t[0-9]+\t1\t0'
send "A\t$one"; check "A activates another window" last "$one" $'^W\t[0-9]+\t1\t0'
js 'Main.activateWindow(W("Two")), W("Two").change_workspace_by_index(1, true), Main.activateWindow(W("One\\ttab"))' >/dev/null
check "not in front on another workspace" last "$two" $'^W\t[0-9]+\t0\t0'
send "A\t$two"; check "A goes to its workspace" last "$two" $'^W\t[0-9]+\t1\t0'
check "and shows it" is 'global.workspace_manager.get_active_workspace_index()' 1
send "C\t$two"; check "C closes, R line" last "$two" '^R'
send "N\ttest.win.desktop"; check "N opens a window" got '\ttest.win.desktop\tLaunched$'
js 'W("Launched").delete(0)' >/dev/null
send "C\t$one"; check "all closed" is 'E._sent.size' 3
: > "$T/in.log"
send "L\ttest.win.desktop"; check "L launches" got '\ttest.win.desktop\tLaunched$'
send "M\ttest.win.desktop\t24"; check "M opens the app's menu" is '[E._menu.isOpen, E._menu._app.id].join()' '"true,test.win.desktop"'
js 'E._menu._toggleFavoriteItem.activate(null)' >/dev/null; check "unpin" got '^F\t$'
send "M\t$(grep -P '\tLaunched$' "$T/in.log" | tail -1 | cut -f2)\t24"; check "M for a window" is '[E._menu.isOpen, E._menu._quitItem.visible].join()' '"true,true"'
js 'E._menu._toggleFavoriteItem.activate(null)' >/dev/null; check "pin" got '^F\ttest.win.desktop$'
send O; check "O opens the overview" is 'Main.overview.visible' true
send O; check "O closes it" is 'Main.overview.visible' false
send G; check "G opens the app grid" is 'Main.overview.dash.showAppsButton.checked' true
send O; check "overview closed" is 'Main.overview.visible' false
check "GNOME dash hidden" is '[Main.overview.dash.visible, Main.overview.dash.height].join()' '"false,0"'
send O; check "bar is mirrored in the overview" is '[E._edge.width, E._edge.get_n_children()].join()' '"56,1"'
[ -n "$SHOT" ] && sleep 1 && gdbus call --session -d org.gnome.Shell.Screenshot -o /org/gnome/Shell/Screenshot \
    -m org.gnome.Shell.Screenshot.Screenshot false false "${SHOT%.png}-overview.png"
js 'E._tap(670, 272)' >/dev/null; check "T line" got '^T\t670\t272$'
send O; check "mirror removed" is '[E._edge.width, E._edge.get_n_children()].join()' '"1,0"'
send "A\t99999999\nA\tx\nZ\nL\t../x\n\xff\xfe"
check "bad input is refused" grep -q 'not in the protocol: "Z"' "$T/shell.log"
check "extension still active" is 'X.state' 1

# A stopped bar: 24000 fake R lines must neither block the shell nor pile up.
pid=$(tail -1 "$T/pids"); kill -STOP "$pid"; pkill -STOP -P "$pid"
for i in $(seq 60); do
    js "(() => { for (let n = 0; n < 400; n++) E._sent.set(${i}0000 + n, ''); E._queueSync(); })()" >/dev/null
done
check "stalled bar holds one batch" is 'E._writing' true
check "shell still answers" is '1 + 1' 2
pkill -CONT -P "$pid"; kill -CONT "$pid"
check "bar catches up" is 'E._writing' false

kill -9 "$pid"
check "bar restarted" is 'Bar()?.get_frame_rect().x' 0
check "restart is a new process" test "$(tail -1 "$T/pids")" != "$pid"

pid=$(tail -1 "$T/pids")
gsettings set org.gnome.shell enabled-extensions "[]"
check "disabled" is 'X.state' 2
check "cleaned up" is "!E._edge && !E._syncId && !E._restartId && !E._proc" true
check "bar killed" bash -c "! kill -0 $pid 2>/dev/null"
check "ubuntu-dock back" is 'Main.layoutManager._trackedActors.some(a => a.actor.name === "dashtodockContainer")' true

check "GNOME dash back" is 'Main.overview.dash.height > 0' true
check "shell done disabling" is 'Main.extensionManager._enabledExtensions.includes(X.uuid)' false
printf '#!/bin/sh\nexit 1\n' > "$ext/taskbar"
gsettings set org.gnome.shell enabled-extensions "['$uuid']"
check "enabled again" is 'E._enabled' true
sleep 12
check "gives up after 5 failures" grep -q 'giving up' "$T/shell.log"
check "and cleans up" is '!E._enabled && !E._edge' true
echo "--- shell log lines that name the extension or an error"
grep -n "Blood\|blood-taskbar\|JS ERROR\|CRITICAL" "$T/shell.log" | head -40
exit $failed
