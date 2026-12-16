import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const APP_IDS = new Set([
    'com.anthropic.claude', 'claude', 'claude-desktop',
    'chatgpt', 'com.openai.chatgpt', 'openai-codex-electron',
    'signal', 'signal-desktop', 'org.signal.signal',
]);

function isChatWindow(win) {
    if (!win)
        return false;
    const app = Shell.WindowTracker.get_default().get_window_app(win);
    const ids = [app?.get_id(), win.get_wm_class(), win.get_wm_class_instance()];
    return ids.some(id => id && APP_IDS.has(id.toLowerCase().replace(/\.desktop$/, '')));
}

export default class OskOnTapExtension extends Extension {
    enable() {
        this._touches = new Set();
        this._tap = null;
        this._timer = 0;
        this._handler = global.stage.connect('captured-event::touch', (_, event) => {
            this._onTouch(event);
            return Clutter.EVENT_PROPAGATE;
        });
    }

    disable() {
        global.stage.disconnect(this._handler);
        this._cancel();
        this._touches.clear();
    }

    _cancel() {
        this._tap = null;
        if (this._timer) {
            GLib.Source.remove(this._timer);
            this._timer = 0;
        }
    }

    _onTouch(event) {
        const type = event.type();
        const slot = event.get_event_sequence()?.get_slot();
        if (type === Clutter.EventType.TOUCH_CANCEL) {
            this._touches.clear();
            this._cancel();
            return;
        }
        if (type === Clutter.EventType.TOUCH_BEGIN) {
            this._cancel();
            this._touches.add(slot);
            const win = global.display.focus_window;
            if (this._touches.size === 1 && !Main.keyboard.visible &&
                Main.actionMode === Shell.ActionMode.NORMAL && isChatWindow(win)) {
                const [x, y] = event.get_coords();
                this._tap = {x, y, win, slot, time: event.get_time()};
            }
            return;
        }

        if (type === Clutter.EventType.TOUCH_END)
            this._touches.delete(slot);
        const tap = this._tap;
        if (!tap || slot !== tap.slot)
            return;
        const [x, y] = event.get_coords();
        if (tap.win !== global.display.focus_window ||
            Math.hypot(x - tap.x, y - tap.y) > 16 ||
            ((event.get_time() - tap.time) >>> 0) > 500) {
            this._cancel();
            return;
        }
        if (type === Clutter.EventType.TOUCH_END) {
            this._tap = null;
            // Give the client time to report its caret after the tap.
            this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 140, () => {
                this._timer = 0;
                this._openAt(tap);
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _openAt({x, y, win}) {
        const keyboard = Main.keyboard.keyboardActor;
        const focus = keyboard?._focusTracker;
        if (!Main.inputMethod.currentFocus || !focus?._rect ||
            global.display.focus_window !== win || focus.currentWindow !== win ||
            Main.keyboard.visible || Main.actionMode !== Shell.ActionMode.NORMAL)
            return;

        // GNOME 51 exposes the caret here, not the complete editor bounds.
        const r = focus.getCurrentRect();
        if (x < r.x - 32 || Math.abs(y - r.y - r.height / 2) >= 34)
            return;

        // Reuse the last position even when the cursor hasn't moved.
        keyboard.setCursorLocation(win, r.x, r.y, r.width, r.height);
        Main.inputMethod.set_input_panel_state(Clutter.InputPanelState.ON);
    }
}
