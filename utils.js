// Shared helpers: path cleaning, locate fallback, and opening.
// Pure Gio/GLib, no shell imports, so it can be tested with plain gjs.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

/**
 * Normalise whatever came out of the clipboard into an absolute-ish path.
 * - trims leading/trailing whitespace
 * - strips one pair of surrounding ' or "
 * - expands a leading ~ to the home directory
 * - drops trailing slashes
 * @param {string} text raw clipboard text
 * @returns {string} cleaned path, or '' if nothing usable
 */
export function cleanPath(text) {
    if (!text)
        return '';

    let path = text.trim();
    path = path.replace(/^['"]/, '').replace(/['"]$/, '');

    if (path.startsWith('~'))
        path = GLib.get_home_dir() + path.slice(1);

    path = path.replace(/\/+$/, '');
    return path;
}

/**
 * Run `locate` and return the first existing hit that is not a btrfs snapshot.
 * Never blocks the shell: the callback runs from the main loop.
 * @param {string} name path or bare file name
 * @param {(found: string|null, error: string|null) => void} callback
 */
export function resolveByLocate(name, callback) {
    const args = [
        'locate', '-l', '50',
        name.includes('/') ? '--wholename' : '--basename',
        name,
    ];

    let proc;
    try {
        proc = Gio.Subprocess.new(args,
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
    } catch (e) {
        callback(null, `spawn failed: ${e.message}`);
        return;
    }

    proc.communicate_utf8_async(null, null, (self, res) => {
        let stdout;
        try {
            [, stdout] = self.communicate_utf8_finish(res);
        } catch (e) {
            callback(null, `locate failed: ${e.message}`);
            return;
        }

        for (const line of (stdout ?? '').split('\n')) {
            const candidate = line.trim();
            if (!candidate || candidate.includes('/.snapshots/'))
                continue;
            if (GLib.file_test(candidate, GLib.FileTest.EXISTS)) {
                callback(candidate, null);
                return;
            }
        }

        callback(null, 'not found');
    });
}

/**
 * Open a file, directory or other local target with the user's default handler.
 * `launch_default_for_uri` raises Gio.IOErrorEnum when no application is
 * registered for the content type, which is an ordinary situation here, not a
 * bug: it is caught and reported as a message instead of a leaked exception.
 * @param {string} path local filesystem path
 * @returns {string|null} error message, or null when the handler was launched
 */
export function openPath(path) {
    const uri = Gio.File.new_for_path(path).get_uri();
    try {
        if (Gio.AppInfo.launch_default_for_uri(uri, null))
            return null;
        return 'no handler returned success';
    } catch (e) {
        return e.message;
    }
}
