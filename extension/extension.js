import Gio from 'gi://Gio';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

// GNOME reads this file once per login. So it only loads bar.js, under a new address for each
// version, and turning the extension off and on is enough to run changed code.
export default class Loader extends Extension {
    async enable() {
        const token = this._token = {};
        const file = this.dir.get_child('bar.js');
        const info = file.query_info('time::modified,time::modified-usec', Gio.FileQueryInfoFlags.NONE, null);
        const version = `${info.get_attribute_uint64('time::modified')}.${info.get_attribute_uint32('time::modified-usec')}`;
        const {default: Bar} = await import(`${file.get_uri()}?v=${version}`);
        // Turned off, or off and on again, while loading.
        if (this._token !== token)
            return;
        this._bar = new Bar(this.path);
        this._bar.enable();
    }

    disable() {
        this._token = null;
        this._bar?.disable();
    }
}
