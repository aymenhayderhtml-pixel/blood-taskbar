import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import {AppMenu} from 'resource:///org/gnome/shell/ui/appMenu.js';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {PopupMenuManager} from 'resource:///org/gnome/shell/ui/popupMenu.js';

const BAR_WIDTH = 56;
// Clutter button numbers to the evdev codes the bar gets from Wayland.
const BUTTONS = {1: 272, 2: 274, 3: 273};
const SLIDE_MS = 150;
const HIDE_DELAY_MS = 300;
// The app in app/blood-taskbar.desktop calls this when it is opened.
const DBUS = '<node><interface name="local.BloodTaskbar"><method name="Show"/>' +
    '<method name="State"><arg type="s" direction="out"/></method></interface></node>';
const DOCK_UUID = 'ubuntu-dock@ubuntu.com';
const ACTIVE = 1; // ExtensionState.ACTIVE
// A pipe reported writable has room for one page, so a write this size never blocks the shell.
const CHUNK = 4096;
const MAX_LINE = 1024;

const clean = text => (text ?? '').replace(/[\t\r\n]/g, ' ').slice(0, 256);

export default class BloodTaskbar {
    constructor(path) {
        this.path = path;
    }

    enable() {
        this._enabled = true;
        this._failures = [];
        this._settings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._tracker = Shell.WindowTracker.get_default();
        this._favorites = AppFavorites.getAppFavorites();
        // One pixel at the screen edge that brings the bar in, or the bar's copy in the overview.
        this._edge = new St.Widget({reactive: true});
        // The settings window makes and removes this file.
        const config = GLib.build_filenamev([GLib.get_user_config_dir(), 'blood-taskbar']);
        GLib.mkdir_with_parents(config, 0o700);
        this._alwaysFile = Gio.File.new_for_path(`${config}/always-show`);
        this._monitor = this._alwaysFile.monitor_file(Gio.FileMonitorFlags.NONE, null);
        this._monitor.connect('changed', () => this._readAlways());
        this._taps = [];
        this._history = [];
        this._dbus = Gio.DBusExportedObject.wrapJSObject(DBUS, {
            Show: () => this._show(),
            State: () => this._describe(),
        });
        this._dbus.export(Gio.DBus.session, '/local/BloodTaskbar');
        const tap = (event, button) =>
            this._tap(Math.floor((event.get_coords()[1] - this._edge.y) / this._scale), button);
        this._edge.connect('button-press-event', () => Clutter.EVENT_STOP);
        this._edge.connect('button-release-event', (_a, event) => {
            tap(event, BUTTONS[event.get_button()] ?? 0);
            return Clutter.EVENT_STOP;
        });
        this._edge.connect('motion-event', (_a, event) => tap(event, 0));
        this._edge.connect('enter-event', () => this._reveal(true));
        this._edge.connect('leave-event', () => {
            this._tap(-1, 0);
            this._hideSoon();
        });
        Main.layoutManager.addChrome(this._edge, {trackFullscreen: true});
        // GNOME's own app menu. It points at this invisible line, which moves to the clicked icon.
        this._anchor = new St.Widget({height: 1});
        Main.uiGroup.add_child(this._anchor);
        this._menu = new AppMenu(this._anchor, St.Side.LEFT, {favoritesSection: true, showSingleWindows: true});
        this._menu.actor.hide();
        Main.uiGroup.add_child(this._menu.actor);
        new PopupMenuManager(this._anchor).addMenu(this._menu);
        this._menu.connect('open-state-changed', (_m, open) => open || this._hideSoon());
        this._hideUbuntuDock();

        const sync = () => this._queueSync();
        this._settings.connectObject('changed::color-scheme', sync, this);
        this._favorites.connectObject('changed', sync, this);
        Main.extensionManager.connectObject('extension-state-changed',
            () => this._hideUbuntuDock(), this);
        this._tracker.connectObject('tracked-windows-changed', sync, this);
        global.display.connectObject('window-created', (_d, win) => this._watch(win), this);
        global.workspace_manager.connectObject('active-workspace-changed', sync, this);
        Main.layoutManager.connectObject('monitors-changed', () => this._place(), this);
        Main.overview.connectObject('showing', () => this._mirror(true),
            'hidden', () => this._mirror(false), this);
        Main.layoutManager.panelBox.connectObject('notify::height', () => this._place(), this);
        global.display.list_all_windows().forEach(win => this._watch(win));
        this._readAlways();
        this._place();
        this._start();
    }

    // Also called when the bar keeps failing, so it must be safe to run twice.
    disable() {
        if (!this._enabled)
            return;
        this._enabled = false;
        this._menu.destroy();
        this._anchor.destroy();
        for (const source of [this._settings, this._favorites, this._tracker, global.display, global.workspace_manager,
            Main.layoutManager, Main.layoutManager.panelBox, Main.overview, Main.extensionManager, ...global.display.list_all_windows()])
            source.disconnectObject(this);
        [this._syncId, this._restartId, this._hideId].filter(id => id).forEach(id => GLib.source_remove(id));
        this._syncId = this._restartId = this._hideId = 0;
        const proc = this._proc;
        this._drop();
        proc?.force_exit();
        this._dbus.unexport();
        this._edge.destroy();
        this._strut?.destroy();
        this._monitor.cancel();
        delete Main.overview.dash._adjustIconSize;
        Main.overview.dash.set_height(-1);
        Main.overview.dash.show();
        this._restoreUbuntuDock();
        this._menu = this._anchor = null;
        this._edge = this._strut = this._monitor = this._dbus = this._settings = this._tracker = this._favorites = null;
    }

    // The shell may enable the dock before or after us, and turns both off and on in between. So its
    // enable() and disable() only record what the shell wants while we run. Settings stay untouched.
    _hideUbuntuDock() {
        const dock = Main.extensionManager.lookup(DOCK_UUID);
        if (this._dock || !dock?.stateObj)
            return this._hideDash();
        this._dockWanted = dock.state === ACTIVE;
        try {
            if (this._dockWanted)
                dock.stateObj.disable();
        } catch {
            // The shell had already turned it off and is about to turn it on.
        }
        this._dock = dock.stateObj;
        this._dock.enable = () => (this._dockWanted = true);
        this._dock.disable = () => (this._dockWanted = false);
        this._hideDash();
    }

    // GNOME's own dash at the bottom of the overview. The height gives its space to the app grid.
    _hideDash() {
        Main.overview.dash.hide();
        Main.overview.dash.set_height(0);
        // It fails on icons that were never drawn, which is all of them while hidden.
        Main.overview.dash._adjustIconSize = () => {};
    }

    // The overview hides every window, so the reserved strip shows a live copy of the bar meanwhile.
    _mirror(on) {
        this._menu.close();
        this._edge.destroy_all_children();
        if (!on && this._pendingShow)
            this._show();
        else
            this._reveal(false);
        const source = this._window?.get_compositor_private();
        if (on && source)
            this._edge.add_child(new Clutter.Clone({source}));
        if (!on)
            this._tap(-1, 0);
    }

    // Opening the app: the bar stays until the pointer has been on it and left. Waits for the
    // overview to close and for the bar's window.
    _show() {
        this._pendingShow = Main.overview.visible || !this._window;
        if (this._pendingShow)
            return;
        if (this._hideId)
            GLib.source_remove(this._hideId);
        this._hideId = 0;
        this._reveal(true, null);
    }

    // Always shown: the bar never hides, and windows get the space beside it.
    _readAlways() {
        const always = this._alwaysFile.query_exists(null);
        if (always === !!this._strut)
            return;
        this._strut?.destroy();
        this._strut = null;
        if (always) {
            this._strut = new St.Widget();
            Main.layoutManager.addChrome(this._strut, {affectsStruts: true});
            this._place();
        } else {
            this._hideSoon();
        }
    }

    // For finding faults on a running desktop.
    _describe() {
        const actor = this._window?.get_compositor_private();
        const r = this._window?.get_frame_rect();
        return JSON.stringify({
            shown: this._shown, always: !!this._strut, overview: Main.overview.visible, x: actor?.translation_x,
            mapped: actor?.mapped, frame: r && [r.x, r.y, r.width, r.height],
            edge: [this._edge.x, this._edge.y, this._edge.width, this._edge.height],
            edgeVisible: this._edge.visible, edgeReactive: this._edge.reactive,
            pointer: global.get_pointer().slice(0, 2), hideTimer: !!this._hideId,
            history: this._history,
            windows: global.display.sort_windows_by_stacking(global.display.list_all_windows())
                .filter(w => !w.skip_taskbar).map(w => [w.get_wm_class(), w.has_focus(), w.appears_focused,
                    w.minimized, w.get_transient_for()?.get_wm_class(), w.get_workspace()?.index()]),
        });
    }

    // Slides the bar in or out. The edge pixel is off while the bar is in, so clicks there reach the bar.
    _reveal(on, stay = HIDE_DELAY_MS) {
        const overview = Main.overview.visible;
        const shown = (on || !!this._strut) && !overview;
        if (shown !== this._shown) {
            const time = GLib.DateTime.new_now_local().format('%T');
            this._history = [...this._history,
                `${time} ${shown ? 'show' : 'hide'} at ${global.get_pointer().slice(0, 2)}`].slice(-12);
        }
        this._shown = shown;
        this._edge.reactive = !this._shown;
        this._edge.width = (overview ? BAR_WIDTH : 1) * this._scale;
        this._window?.get_compositor_private()?.ease({
            translation_x: this._shown ? 0 : -BAR_WIDTH * this._scale,
            duration: SLIDE_MS,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
        if (this._shown && stay !== null)
            this._hideSoon(stay);
    }

    // The pointer can miss the bar while it slides in, so each reveal checks once as well.
    _hideSoon(delay = HIDE_DELAY_MS) {
        if (this._hideId || !this._shown || this._strut)
            return;
        this._hideId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._hideId = 0;
            if (this._menu.isOpen)
                return GLib.SOURCE_REMOVE; // closing it asks again
            const [px, py] = global.get_pointer();
            const {x, y, width, height} = this._window?.get_frame_rect() ?? {};
            if (!(px >= x && px < x + width && py >= y && py < y + height))
                this._reveal(false);
            return GLib.SOURCE_REMOVE;
        });
    }

    // Button 0 is a hover: only the latest matters.
    _tap(y, button) {
        this._taps = this._taps.filter(line => !line.endsWith('\t0')).slice(-16);
        this._taps.push(`T\t${y}\t${button}`);
        this._queueSync();
    }

    _restoreUbuntuDock() {
        delete this._dock?.enable;
        delete this._dock?.disable;
        if (this._dockWanted)
            this._dock.enable();
        this._dock = this._dockWanted = null;
    }

    _start() {
        this._cancel = new Gio.Cancellable();
        this._sent = new Map();
        this._writing = false;
        this._input = '';
        try {
            const launcher = new Gio.SubprocessLauncher({
                flags: Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE,
            });
            this._client = Meta.WaylandClient.new_subprocess(
                global.context, launcher, [`${this.path}/taskbar`]);
            this._proc = this._client.get_subprocess();
        } catch (e) {
            console.error(`Blood Taskbar: cannot start the bar: ${e.message}`);
            return this._failed();
        }
        const cancel = this._cancel;
        this._proc.wait_async(cancel, () => cancel.is_cancelled() || this._failed());
        this._read(this._proc.get_stdout_pipe(), cancel);
        this._queueSync();
    }

    _drop() {
        this._cancel?.cancel();
        this._window?.disconnectObject(this);
        this._cancel = this._client = this._proc = this._window = null;
    }

    _failed() {
        this._drop();
        const now = GLib.get_monotonic_time();
        this._failures = this._failures.filter(t => now - t < 60e6);
        this._failures.push(now);
        if (this._failures.length >= 5) {
            console.error('Blood Taskbar: the bar failed 5 times in a minute, giving up');
            return this.disable();
        }
        const delay = [1, 2, 4, 4][this._failures.length - 1];
        console.warn(`Blood Taskbar: the bar exited, restarting in ${delay} s`);
        this._restartId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, delay, () => {
            this._restartId = 0;
            this._start();
            return GLib.SOURCE_REMOVE;
        });
    }

    _watch(win) {
        if (this._client?.owns_window(win))
            return this._adopt(win);
        const signals = ['unmanaged', ...['title', 'minimized', 'appears-focused',
            'demands-attention', 'urgent', 'skip-taskbar'].map(name => `notify::${name}`)];
        win.connectObject(...signals.flatMap(name => [name, () => this._queueSync()]), this);
        this._queueSync();
    }

    // Before the window maps: a dock type gets neither the open animation nor the focus.
    _adopt(win) {
        win.set_type(Meta.WindowType.DOCK);
        win.stick();
        this._window = win;
        const signals = ['shown', 'position-changed', 'size-changed'];
        win.connectObject(...signals.flatMap(name => [name, () => this._place()]),
            'unmanaged', () => (this._window = null), this);
        this._place();
        const actor = win.get_compositor_private();
        if (actor)
            actor.translation_x = -BAR_WIDTH * this._scale;
        this._mirror(Main.overview.visible);
    }

    _place() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;
        // Above 1 only when the shell lays out in physical pixels.
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        this._scale = scale;
        const w = BAR_WIDTH * scale;
        const panel = Main.layoutManager.panelBox.height;
        const x = monitor.x;
        const y = monitor.y + panel;
        const h = monitor.height - panel;
        this._width = Math.round(monitor.width / scale);
        this._edge.set_position(x, y);
        this._edge.height = h;
        this._strut?.set_position(x, y);
        this._strut?.set_size(w, h);
        this._reveal(this._shown, null);
        this._queueSync();
        const frame = this._window?.get_frame_rect();
        if (frame && (frame.x !== x || frame.y !== y || frame.width !== w || frame.height !== h))
            this._window.move_resize_frame(false, x, y, w, h);
    }

    _queueSync() {
        if (!this._enabled || this._syncId)
            return;
        this._syncId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._syncId = 0;
            this._sync();
            return GLib.SOURCE_REMOVE;
        });
    }

    // GNOME also calls the last used window of every other workspace focused.
    _inFront(win) {
        return win.appears_focused &&
            win.located_on_workspace(global.workspace_manager.get_active_workspace());
    }

    _state() {
        const dark = this._settings.get_string('color-scheme') === 'prefer-dark';
        const pinned = this._favorites.getFavorites().map(app => app.get_id());
        const state = new Map([
            ['S', `S\t${this._width}`],
            ['D', `D\t${dark ? 1 : 0}`],
            ['F', `F\t${pinned.join(';')}`],
        ]);
        const windows = global.display.list_all_windows()
            .filter(win => !win.skip_taskbar && !win.is_override_redirect() && win !== this._window)
            .sort((a, b) => a.get_stable_sequence() - b.get_stable_sequence());
        for (const win of windows) {
            const app = this._tracker.get_window_app(win);
            const flags = [this._inFront(win), win.minimized, win.demands_attention || win.urgent];
            state.set(win.get_id(), ['W', win.get_id(), ...flags.map(Number),
                app && !app.is_window_backed() ? app.get_id() : '', clean(win.title)].join('\t'));
        }
        return state;
    }

    // Sends only what changed, one batch at a time. A stalled bar holds back one batch, and
    // gets the latest state once it reads again, so nothing piles up here.
    _sync() {
        if (!this._proc || this._writing)
            return;
        const state = this._state();
        const lines = [
            ...[...this._sent.keys()].filter(key => !state.has(key)).map(key => `R\t${key}`),
            ...[...state].filter(([key, line]) => this._sent.get(key) !== line).map(([, line]) => line),
            ...this._taps.splice(0),
        ];
        this._sent = state;
        if (!lines.length)
            return;
        this._writing = true;
        this._write(this._proc.get_stdin_pipe(), this._cancel,
            new TextEncoder().encode(`${lines.join('\n')}\n`));
    }

    _write(pipe, cancel, data) {
        pipe.write_bytes_async(new GLib.Bytes(data.subarray(0, CHUNK)), GLib.PRIORITY_DEFAULT,
            cancel, (_pipe, result) => {
                let written;
                try {
                    written = pipe.write_bytes_finish(result);
                } catch {
                    return; // cancelled, or the bar is gone and wait_async handles it
                }
                if (cancel.is_cancelled())
                    return;
                if (written < data.length)
                    return this._write(pipe, cancel, data.subarray(written));
                this._writing = false;
                this._queueSync();
            });
    }

    // Bar to extension.
    _read(pipe, cancel) {
        pipe.read_bytes_async(CHUNK, GLib.PRIORITY_DEFAULT, cancel, (_pipe, result) => {
            let bytes;
            try {
                bytes = pipe.read_bytes_finish(result).toArray();
            } catch {
                return;
            }
            if (!bytes.length || cancel.is_cancelled())
                return; // end of file, or replaced by a new bar
            const lines = (this._input + String.fromCharCode(...bytes)).split('\n');
            this._input = lines.pop();
            if (this._input.length > MAX_LINE) {
                console.error('Blood Taskbar: the bar sent an endless line');
                return this._proc.force_exit();
            }
            for (const line of lines) {
                try {
                    // One char per byte so far: turn the bytes into UTF-8 text.
                    this._command(decodeURIComponent(escape(line)));
                } catch (e) {
                    console.error(`Blood Taskbar: command failed: ${e.message}`);
                }
            }
            this._read(pipe, cancel);
        });
    }

    // `key` is a window id, or a desktop id for a pinned app that is not running.
    _openMenu(key, y) {
        const win = this._sent.has(Number(key)) &&
            global.display.list_all_windows().find(w => w.get_id() === Number(key));
        const app = win ? this._tracker.get_window_app(win) : Shell.AppSystem.get_default().lookup_app(key);
        if (!app)
            return;
        this._anchor.set_position(this._edge.x, this._edge.y + y * this._scale);
        this._anchor.width = BAR_WIDTH * this._scale;
        this._menu.setApp(app);
        this._menu.open(BoxPointer.PopupAnimation.FULL);
    }

    _command(line) {
        switch (line) {
        case 'H': return this._hideSoon();
        case 'O': return Main.overview.toggle();
        case 'G':
            return Main.overview.visible && Main.overview.dash.showAppsButton.checked
                ? Main.overview.hide() : Main.overview.showApps();
        }
        const [, key, y] = /^M\t([^\t]+)\t(\d{1,5})$/.exec(line) ?? [];
        if (key)
            return this._openMenu(key, Number(y));
        const [, verb, arg] = /^([AC](?=\t\d+$)|[LN])\t([^\t]+)$/.exec(line) ?? [];
        if (!verb)
            throw new Error(`not in the protocol: ${JSON.stringify(line.slice(0, 80))}`);

        // The window or app may be gone by now: then there is nothing to do.
        if (verb === 'L' || verb === 'N') {
            const app = Shell.AppSystem.get_default().lookup_app(arg);
            Main.overview.hide();
            return verb === 'N' && app?.can_open_new_window()
                ? app.open_new_window(-1) : app?.activate();
        }
        const win = this._sent.has(Number(arg)) &&
            global.display.list_all_windows().find(w => w.get_id() === Number(arg));
        if (!win)
            return;
        const time = global.display.get_current_time_roundtrip();
        if (verb === 'C')
            win.delete(time);
        else if (this._inFront(win) && !win.minimized && !Main.overview.visible)
            win.minimize();
        else
            Main.activateWindow(win, time);
    }
}
