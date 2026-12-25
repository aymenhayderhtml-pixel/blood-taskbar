#!/bin/sh
# Runs when the app Blood Taskbar is opened: turns the bar on, shows it and opens the settings window.
/usr/bin/gnome-extensions enable blood-taskbar@local
mkdir -p "${XDG_CONFIG_HOME:-$HOME/.config}/blood-taskbar"
# the bar needs a moment when it was off
for _ in 1 2 3 4 5 6 7 8 9; do
    /usr/bin/gdbus call --session -d org.gnome.Shell -o /local/BloodTaskbar -m local.BloodTaskbar.Show && break
    sleep 0.3
done
case $(/usr/bin/gsettings get org.gnome.desktop.interface color-scheme) in *dark*) look=dark ;; *) look=light ;; esac
exec "$(dirname "$0")/taskbar" window "$look"
