import Clutter from 'gi://Clutter';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {ControlsState} from 'resource:///org/gnome/shell/ui/overviewControls.js';

import {OverviewNavigation} from './navigation.js';
import {Workspaces} from './workspaces.js';
import {WorkspaceStrip} from './workspaceStrip.js';

const {APP_GRID, WINDOW_PICKER} = ControlsState;
const FRAME_CLASS = 'workspace-control-picker';

export default class WorkspaceControl extends Extension {
    enable() {
        const controls = Main.overview._overview.controls;
        this._controls = controls;
        this._dockActors = new Map();
        this._dockIcons = new Map();
        this._workspaceStrip = new WorkspaceStrip(controls._thumbnailsBox, new Workspaces());
        this._navigation = new OverviewNavigation(controls);
        this._patchOverviewLayout();

        const sync = () => this._syncView();
        const adjust = controls._stateAdjustment;
        this._signals = [
            [adjust, adjust.connect('notify::value', sync)],
            [Main.overview, Main.overview.connect('shown', sync)],
            [Main.overview, Main.overview.connect('hidden', sync)],
            [Main.overview, Main.overview.connect('hiding', sync)],
            [Main.overview, Main.overview.connect('showing', () => this._fixShowAppsIcon())],
            [controls._searchController, controls._searchController.connect('notify::search-active', sync)],
        ];
        this._fixShowAppsIcon();
        this._syncView();
    }

    disable() {
        for (const [object, id] of this._signals)
            object.disconnect(id);
        this._signals = [];

        this._navigation.destroy();
        this._navigation = null;
        this._restoreDock();
        for (const [icon, {name, destroyId}] of this._dockIcons) {
            icon.disconnect(destroyId);
            icon.iconName = name;
        }
        this._dockIcons.clear();

        const controls = this._controls;
        controls.remove_style_class_name(FRAME_CLASS);
        const thumbnails = controls._thumbnailsBox;
        this._restoreLayout();
        this._restoreLayout = null;
        thumbnails._updateShouldShow();
        controls.layout_manager.layout_changed();

        this._workspaceStrip.destroy();
        this._workspaceStrip = null;
        if (Main.overview.visibleTarget) {
            controls._workspacesDisplay.show();
            controls._workspacesDisplay.reactive = !controls._searchController.searchActive;
        }
        this._controls = null;
    }

    _patchOverviewLayout() {
        const {layout_manager: layout, _thumbnailsBox: thumbnails} = this._controls;
        const layoutProto = Object.getPrototypeOf(layout);
        const strip = this._workspaceStrip;
        const controls = this._controls;
        const originalShouldShow = Object.getOwnPropertyDescriptor(thumbnails, '_updateShouldShow');
        const originalLayout = Object.getOwnPropertyDescriptor(layout, '_computeWorkspacesBoxForState');

        thumbnails._updateShouldShow = function () {
            if (controls._stateAdjustment.getStateTransitionParams().finalState === APP_GRID) {
                if (this._shouldShow) {
                    this._shouldShow = false;
                    this.notify('should-show');
                }
            } else if (!this._shouldShow) {
                this._shouldShow = true;
                this.notify('should-show');
            }
        };

        layout._computeWorkspacesBoxForState = function (state, box, searchHeight, dashHeight, thumbnailsHeight, spacing) {
            const picker = state === WINDOW_PICKER;
            const captions = picker && thumbnailsHeight > 0 ? strip.captionHeight + 4 : 0;
            const computeBox = originalLayout?.value ?? layoutProto._computeWorkspacesBoxForState;
            const result = computeBox.call(this, state, box, searchHeight, picker ? 0 : dashHeight, thumbnailsHeight + captions, spacing);
            if (state === APP_GRID)
                result.set_size(result.get_width(), 0);
            return result;
        };

        this._restoreLayout = () => {
            if (originalShouldShow)
                Object.defineProperty(thumbnails, '_updateShouldShow', originalShouldShow);
            else
                delete thumbnails._updateShouldShow;
            if (originalLayout)
                Object.defineProperty(layout, '_computeWorkspacesBoxForState', originalLayout);
            else
                delete layout._computeWorkspacesBoxForState;
        };
    }

    _syncView() {
        const controls = this._controls;
        const {finalState} = controls._stateAdjustment.getStateTransitionParams();
        const active = Main.overview.visibleTarget;
        const picker = active && finalState === WINDOW_PICKER;
        const apps = finalState === APP_GRID;
        const searching = controls._searchController.searchActive;
        const thumbnails = controls._thumbnailsBox;

        this._workspaceStrip.interactive = picker && !searching;
        thumbnails._updateShouldShow();
        if (apps) {
            controls._workspacesDisplay.hide();
            controls._workspacesDisplay.reactive = false;
        } else if (active) {
            controls._workspacesDisplay.show();
            controls._workspacesDisplay.reactive = !searching;
        }

        if (picker) {
            controls.add_style_class_name(FRAME_CLASS);
            this._hideDock();
        } else {
            controls.remove_style_class_name(FRAME_CLASS);
            this._restoreDock();
        }
    }

    _hideDock() {
        const docks = Main.uiGroup.get_children().filter(actor => actor.name === 'dashtodockContainer');
        const dash = Main.overview.dash;
        if (docks.length === 0 && dash instanceof Clutter.Actor)
            docks.push(dash);
        for (const dock of docks) {
            if (!dock.visible)
                continue;
            if (!this._dockActors.has(dock))
                this._dockActors.set(dock, dock.connect('destroy', () => this._dockActors.delete(dock)));
            dock.hide();
        }
    }

    _restoreDock() {
        for (const [dock, destroyId] of this._dockActors) {
            dock.disconnect(destroyId);
            dock.show();
        }
        this._dockActors.clear();
    }

    _fixShowAppsIcon() {
        const showApps = Main.overview.dash?._showAppsIcon;
        const icon = showApps?._iconActor ?? showApps?.icon;
        if (!icon || icon.iconName !== 'view-app-grid-user-symbolic')
            return;
        if (!this._dockIcons.has(icon)) {
            const destroyId = icon.connect('destroy', () => this._dockIcons.delete(icon));
            this._dockIcons.set(icon, {name: icon.iconName, destroyId});
        }
        icon.iconName = 'view-grid-symbolic';
    }
}
