// Open Anywhere — panel icon that opens whatever path you selected or copied.
// GNOME Shell 45-51, ESM.

import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import Clutter from 'gi://Clutter';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {cleanPath, resolveByLocate, openPath} from './utils.js';

const OpenButton = GObject.registerClass(
class OpenButton extends PanelMenu.Button {
    /**
     * @param {string} iconPath absolute path of the symbolic icon
     * @param {() => void} onActivate what a click should do
     */
    _init(iconPath, onActivate) {
        // dontCreateMenu = true: no menu, and it also disables the built-in
        // click gesture that would otherwise just toggle an (empty) menu.
        super._init(0.0, 'Open Anywhere', true);

        this._onActivate = onActivate;

        this.add_child(new St.Icon({
            gicon: Gio.icon_new_for_string(iconPath),
            style_class: 'system-status-icon',
        }));

        // GNOME 50+ handles clicks with Clutter.ClickGesture; 45-49 use
        // vfunc_event, which is why a plain button-press-event handler is kept
        // as the fallback. Both paths end in the same callback.
        if (Clutter.ClickGesture) {
            this._clickGesture = new Clutter.ClickGesture();
            this._clickGesture.set_recognize_on_press(true);
            this._clickGesture.connect('recognize', () => this._onActivate());
            this.add_action(this._clickGesture);
        } else {
            this.connect('button-press-event', () => {
                this._onActivate();
                return Clutter.EVENT_STOP;
            });
        }
    }
});

export default class OpenAnywhereExtension extends Extension {
    enable() {
        this._clipboard = St.Clipboard.get_default();
        this._button = new OpenButton(
            `${this.path}/open-symbolic.svg`,
            () => this._activate());
        Main.panel.addToStatusArea(this.uuid, this._button, 0, 'right');
    }

    disable() {
        this._button?.destroy();
        this._button = null;
        this._clipboard = null;
    }

    /** Read the PRIMARY selection, falling back to the regular clipboard. */
    _activate() {
        this._clipboard.get_text(St.ClipboardType.PRIMARY, (clipboard, text) => {
            if (text && text.trim()) {
                this._open(text);
                return;
            }
            this._clipboard.get_text(St.ClipboardType.CLIPBOARD, (cb, fallback) => {
                if (fallback && fallback.trim())
                    this._open(fallback);
                else
                    Main.notify('Open Anywhere', 'Nothing selected: both the primary selection and the clipboard are empty');
            });
        });
    }

    /**
     * @param {string} rawText clipboard / selection content
     */
    _open(rawText) {
        const path = cleanPath(rawText);
        if (!path) {
            Main.notify('Open Anywhere', 'Nothing to open: the text is empty');
            return;
        }

        // Only absolute paths are trusted here: the shell's own working
        // directory is not the terminal's, so "./x" or a bare name would be
        // tested against the wrong tree. Those go straight to locate.
        if (path.startsWith('/') && GLib.file_test(path, GLib.FileTest.EXISTS)) {
            this._launch(path);
            return;
        }

        // Not an existing path: complete it with locate, as `o` does.
        resolveByLocate(path, (found, error) => {
            if (found) {
                this._launch(found);
                return;
            }
            Main.notify('Open Anywhere',
                error === 'not found' ? `Not found: ${path}` : `locate unavailable: ${error}`);
        });
    }

    /**
     * @param {string} path existing path
     */
    _launch(path) {
        // A regular file with the execute bit is never handed to a handler:
        // a located hit could be a freshly downloaded binary, and gio has no
        // default application for application/x-executable anyway. Directories
        // answer IS_EXECUTABLE too, hence the IS_REGULAR guard.
        if (GLib.file_test(path, GLib.FileTest.IS_REGULAR) &&
            GLib.file_test(path, GLib.FileTest.IS_EXECUTABLE)) {
            Main.notify('Not opening an executable', path);
            return;
        }

        const problem = openPath(path);
        if (!problem)
            return;

        // Typical case: a file whose content type has no default application.
        // The GIO message is shown as the notification body, path as the title.
        Main.notify(`Cannot open: ${path}`, problem);
    }
}
