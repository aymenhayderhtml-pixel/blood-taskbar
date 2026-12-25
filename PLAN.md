# Blood taskbar for GNOME Wayland

Toolchain: Blood 0.0.23, run through `./b`. The bar is one native process with no toolkit, no GPU and
no library except libc. Budget: under 20 MB RSS, zero wake-ups while idle, no child processes.

## Why there is a small GNOME extension

GNOME's compositor (Mutter) has no layer-shell and no window-list protocol, so no outside program can
be a taskbar on its own. `extension/` is the smallest possible bridge, in JavaScript because GNOME
loads nothing else. It starts the bar, docks its window, slides it in and out and passes window events.
Everything else is Blood.

## Packages

| Folder | Job |
|---|---|
| `wl` | Wayland client over the raw socket, `wl_shm` buffers |
| `draw` | CPU canvas, rounded rectangles, image blit, text |
| `apps` | `.desktop` files and icon lookup, decoded to pixels |
| `bar` | State, layout, input, main loop, bridge protocol |
| `extension` | GNOME bridge: `extension.js` is a loader, `bar.js` does the work |
| `app` | Icon and entry for the app search |

## Contract between packages

Pixels are `u32` premultiplied ARGB8888 (`0xAARRGGBB`), row-major, stride equals width.
All sizes in `draw` and `apps` are device pixels. `wl` reports logical sizes and the scale.

```
wl.Event: Configure { w: u32, h: u32, scale120: u32 } | Motion { x: f64, y: f64 } | Leave
        | Button { button: u32, pressed: bool } | Scroll { dy: f64 } | Frame | Close
wl.Window.open(title: str, app_id: str, w: u32, h: u32) -> wl.Window   // linear; honours WAYLAND_SOCKET
wl.Window.raw_fd(self) -> i32
wl.Window.pump(mut self, mut out: Vec<wl.Event>)      // never blocks
wl.Window.present(mut self, px: [u32], w: u32, h: u32) // device pixels; viewport maps to logical size
wl.Window.close(move self)

draw.Canvas { px: Vec<u32>, w: u32, h: u32 }  Canvas.new(w, h)  .clear(color)
  .fill_round(x: i32, y: i32, w: i32, h: i32, radius: i32, color: u32)
  .blit(img: draw.Image, x: i32, y: i32)       draw.Image { px: Vec<u32>, w: u32, h: u32 }
draw.Text.load(size_px: f64) -> draw.Text      // finds system fonts itself
draw.Text.width(mut self, s: str) -> i32
draw.Text.paint(mut self, mut c: Canvas, s: str, x: i32, baseline: i32, max_w: i32, color: u32) // cuts with an ellipsis

apps.Index.load(home: str, data_dirs: str) -> apps.Index   // reads .desktop files only when asked for an id
apps.Index.name(mut self, desktop_id: str) -> str
apps.Index.icon(mut self, desktop_id: str, size_px: u32) -> draw.Image   // letter tile when missing

```

## Bridge protocol

One record per line, fields split by a tab, UTF-8. Tabs and newlines in titles become spaces.

Extension to bar (stdin):
`W id focused minimized urgent desktop_id title` adds or updates a window; `R id` removes it;
`F id;id;...` pinned apps; `D 0|1` dark style; `S width` monitor width in logical pixels;
`T y button` pointer on the copy of the bar shown in the overview, button 0 for a hover, y -1 when it leaves.

Bar to extension (stdout):
`A id` activate, or minimise when it is already focused; `C id` close; `L desktop_id` launch;
`N desktop_id` new window; `O` overview; `G` app grid;
`M id-or-desktop_id y` open the app menu beside that height;
`H` the pointer left the bar, so it may hide.

## Status on 2026-12-25

Version 1 works; the unit tests and the checks in a private headless GNOME Shell 50.1 pass.

The bar sits on the left edge below the top panel, hides when the mouse leaves, is 56 px wide, with icons only: no window titles, and no clock or
status, because the top panel shows them.

Not done yet, in suggested order:

1. A day of real use on the live desktop; scale changes, lock and unlock, monitor hotplug, fullscreen.
2. A second monitor.
3. Translated app names.
4. App tray (StatusNotifierItem), which needs a D-Bus client in Blood.
