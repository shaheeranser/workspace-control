import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {ControlsState} from 'resource:///org/gnome/shell/ui/overviewControls.js';

const AXIS_THRESHOLD = 10;
const SWIPE_THRESHOLD = 60;
const {BEGIN, UPDATE, END} = Clutter.TouchpadGesturePhase;
const {APP_GRID, WINDOW_PICKER} = ControlsState;

export class OverviewNavigation {
    constructor(controls) {
        this._controls = controls;
        this._hadOwnToggle = Object.hasOwn(Main.overview, 'toggle');
        this._originalToggle = Main.overview.toggle;
        this._toggle = () => {
            if (Main.overview.visibleTarget && this._view() === APP_GRID)
                Main.overview.hide();
            else
                this._open(APP_GRID);
        };
        Main.overview.toggle = this._toggle;
        this._events = global.stage.connect('captured-event', (_stage, event) => this._handleEvent(event));
        this._swipe = null;
    }

    destroy() {
        global.stage.disconnect(this._events);
        if (Main.overview.toggle === this._toggle) {
            if (this._hadOwnToggle)
                Main.overview.toggle = this._originalToggle;
            else
                delete Main.overview.toggle;
        }
    }

    _view() {
        return this._controls._stateAdjustment.getStateTransitionParams().finalState;
    }

    _open(view) {
        if (!Main.overview.visibleTarget) {
            Main.overview.show(view);
        } else if (this._view() !== view) {
            const button = this._controls.dash.showAppsButton;
            // Dash to Dock normally dismisses Apps opened from its desktop button.
            if (view === WINDOW_PICKER && '_fromDesktop' in button)
                button._fromDesktop = false;
            button.checked = view === APP_GRID;
        }
    }

    _completeSwipe(view) {
        if (Main.actionMode === Shell.ActionMode.NORMAL && !Main.overview.visibleTarget)
            this._open(view);
        else if (Main.actionMode === Shell.ActionMode.OVERVIEW &&
            Main.overview.visibleTarget && this._view() !== view &&
            !this._controls.appDisplay._displayingDialog)
            Main.overview.hide();
    }

    _handleEvent(event) {
        if (event.type() === Clutter.EventType.KEY_PRESS) {
            if (event.get_key_symbol() !== Clutter.KEY_Escape ||
                Main.actionMode !== Shell.ActionMode.OVERVIEW || Main.modalCount !== 1 ||
                this._controls._searchController.searchActive ||
                this._controls.appDisplay._displayingDialog)
                return Clutter.EVENT_PROPAGATE;

            Main.overview.hide();
            return Clutter.EVENT_STOP;
        }

        if (event.type() !== Clutter.EventType.TOUCHPAD_SWIPE ||
            event.get_touchpad_gesture_finger_count() !== 3)
            return Clutter.EVENT_PROPAGATE;

        const phase = event.get_gesture_phase();
        if (phase === BEGIN) {
            const allowedMode = Main.actionMode === Shell.ActionMode.NORMAL ||
                Main.actionMode === Shell.ActionMode.OVERVIEW;
            this._swipe = allowedMode ? {x: 0, y: 0, axis: null} : null;
        }

        const swipe = this._swipe;
        if (!swipe)
            return Clutter.EVENT_PROPAGATE;

        if (phase === BEGIN || phase === UPDATE) {
            const [dx, dy] = event.get_gesture_motion_delta_unaccelerated();
            swipe.x += dx;
            swipe.y += dy;
            if (!swipe.axis && Math.hypot(swipe.x, swipe.y) >= AXIS_THRESHOLD)
                swipe.axis = Math.abs(swipe.y) > Math.abs(swipe.x) ? 'vertical' : 'horizontal';
        } else {
            this._swipe = null;
            if (phase === END && swipe.axis === 'vertical' && Math.abs(swipe.y) >= SWIPE_THRESHOLD)
                this._completeSwipe(swipe.y < 0 ? APP_GRID : WINDOW_PICKER);
        }

        return swipe.axis === 'vertical' ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
    }
}
