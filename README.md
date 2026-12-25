# Blood taskbar

A light taskbar for GNOME 50 on Wayland, written in Blood 0.0.23. `PLAN.md` explains the design.

    ./install.sh
    # log out and in once, so GNOME sees the new extension
    gnome-extensions enable blood-taskbar@local

The app "Blood Monitor" (press Super and type its name) turns the bar on, shows it and opens a small
window. The window shows CPU use and heat, RAM, storage with read and write speed, network and the five busiest
apps, read once a second while it is open. The button beside the cross expands it: graphs of
CPU, RAM and network, every CPU thread, RAM per app, swap and uptime.
Right-click the app for "Turn off the taskbar".

After the first login, `./install.sh` builds and restarts the bar with the new code: no new login.
Only a change to `extension/extension.js`, the small loader, needs one.

Undo with `gnome-extensions disable blood-taskbar@local`. The Ubuntu dock is hidden while the bar runs
and comes back afterwards; no settings are changed.

The bar hides when the mouse is not on it. Push the mouse against the left edge of the screen to bring
it back. In the overview and app grid it is always shown and replaces GNOME's own dash.

| Click | Left | Middle |
|---|---|---|
| Dots, at the bottom | App grid and search | Overview |
| Pinned app | Launch | New window |
| Window | Switch to it, or minimise it | Close |

Right-click an icon for its menu: windows, new window, pin or unpin, quit.

Pinned apps are the favourites of the GNOME dash.

Building needs Clang 16 or newer and the toolchain in `.toolchain/blood-0.0.23`, unpacked from the
[v0.0.23 release](https://github.com/anomalyco/blood/releases/tag/v0.0.23).

    ./b test                                         # unit tests
    extension/test-headless.sh out/taskbar shot.png  # whole bar in a private headless GNOME Shell
    extension/test-pointer.sh out/taskbar shots       # auto-hide, overview and app, with a virtual mouse
    # what the running bar is doing right now:
    gdbus call --session -d org.gnome.Shell -o /local/BloodTaskbar -m local.BloodTaskbar.State

## License

MIT, see `LICENSE`.
