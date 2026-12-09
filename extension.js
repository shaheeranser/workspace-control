import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as WorkspaceThumbnail from 'resource:///org/gnome/shell/ui/workspaceThumbnail.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const MAX_WORKSPACES = 36;
const TILE_GAP = 6;
const APP_GRID_STATE = 2;

export default class WorkspaceControlExtension extends Extension {
    enable() {
        this._disabling = false;
        this._wm = global.workspace_manager;
        this._settings = new Gio.Settings({schema_id: 'org.gnome.desktop.wm.preferences'});
        this._mutterSettings = new Gio.Settings({schema_id: 'org.gnome.mutter'});

        this._connections = [];
        this._positionId = 0;
        this._settleId = 0;
        this._initRetryId = 0;
        this._onStateChangedId = 0;
        this._appGrid = false;
        this._initialized = false;
        this._initTries = 0;
        this._loggedPosition = false;

        log('[workspace-control] enable');
        this._tryInit();
    }

    disable() {
        this._disabling = true;

        for (const id of [this._positionId, this._settleId, this._initRetryId]) {
            if (id)
                GLib.source_remove(id);
        }
        this._positionId = 0;
        this._settleId = 0;
        this._initRetryId = 0;

        for (const [icon, name] of this._showAppsIcons ?? [])
            icon.iconName = name;
        this._showAppsIcons = null;

        for (const [obj, id] of this._connections ?? [])
            obj.disconnect(id);
        this._connections = null;

        if (this._stateAdjustment && this._onStateChangedId)
            this._stateAdjustment.disconnect(this._onStateChangedId);
        this._onStateChangedId = 0;

        this._unpatchShouldShow();
        this._unpatchAppGridBox();

        this._addTile?.destroy();
        this._removeTile?.destroy();
        this._addTile = null;
        this._removeTile = null;

        if (this._workspacesDisplay) {
            this._workspacesDisplay.visible = true;
            this._workspacesDisplay.reactive = true;
        }
        this._workspacesDisplay = null;

        if (this._box) {
            this._box._wcSuppress = false;
            this._box._updateShouldShow?.();
        }
        this._box = null;
        this._layout = null;
        this._stateAdjustment = null;

        this._wm = null;
        this._settings = null;
        this._mutterSettings = null;
        this._initialized = false;
    }

    _tryInit() {
        if (this._initialized || this._disabling)
            return;
        if (++this._initTries > 300)
            return;

        const controls = Main.overview?._overview?.controls;
        if (!controls?._thumbnailsBox || !controls?.layout_manager) {
            if (this._initTries === 1)
                log('[workspace-control] overview not ready; waiting');
            this._retry('_initRetryId', () => this._tryInit());
            return;
        }

        this._initialized = true;
        this._box = controls._thumbnailsBox;
        this._layout = controls.layout_manager;
        this._workspacesDisplay = controls._workspacesDisplay ?? null;
        this._stateAdjustment = controls._stateAdjustment ?? null;
        log(`[workspace-control] init: thumbs=${!!this._box} layout=${!!this._layout} wsDisplay=${!!this._workspacesDisplay}`);

        this._addTile = this._makeTile('list-add-symbolic', () => this._add());
        this._removeTile = this._makeTile('list-remove-symbolic', () => this._remove());
        this._box.add_child(this._addTile);
        this._box.add_child(this._removeTile);
        this._box.set_child_above_sibling(this._addTile, null);
        this._box.set_child_above_sibling(this._removeTile, null);

        this._patchShouldShow();
        this._patchAppGridBox();
        this._connect();
        this._refresh();
        this._overrideShowAppsIcon();
    }

    _retry(key, callback) {
        if (this[key] || this._disabling)
            return;
        this[key] = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
            this[key] = 0;
            callback();
            return GLib.SOURCE_REMOVE;
        });
    }

    _on(emitter, signal, callback) {
        this._connections.push([emitter, emitter.connect(signal, callback)]);
    }

    _makeTile(iconName, onClick) {
        const tile = new St.Button({
            style_class: 'workspace-thumbnail workspace-control-tile',
            reactive: true,
            can_focus: true,
            child: new St.Icon({
                icon_name: iconName,
                style_class: 'workspace-control-tile-icon',
                icon_size: 16,
            }),
        });
        tile.connect('clicked', onClick);
        return tile;
    }

    _connect() {
        this._on(this._wm, 'notify::n-workspaces', () => {
            this._box._updateShouldShow?.();
            this._refresh();
        });
        this._on(this._settings, 'changed::num-workspaces', () => this._refresh());
        this._on(this._mutterSettings, 'changed::dynamic-workspaces', () => {
            this._box._updateShouldShow?.();
            this._refresh();
        });
        this._on(this._box, 'notify::allocation', () => this._schedulePosition());
        this._on(this._box, 'notify::expand-fraction', () => this._schedulePosition());
        this._on(Main.overview, 'showing', () => {
            this._box._updateShouldShow?.();
            this._overrideShowAppsIcon();
            this._syncAppGrid();
            this._settle();
        });
        this._on(Main.overview, 'shown', () => this._settle());
        this._on(Main.overview, 'hidden', () => this._schedulePosition());

        if (this._stateAdjustment) {
            this._onStateChangedId =
                this._stateAdjustment.connect('notify::value', () => this._syncAppGrid());
            this._syncAppGrid();
        }
    }

    _patchShouldShow() {
        const proto = WorkspaceThumbnail.ThumbnailsBox.prototype;
        const self = this;
        this._origUpdateShouldShow = proto._updateShouldShow;
        proto._updateShouldShow = function () {
            self._origUpdateShouldShow.call(this);
            const want = !this._wcSuppress;
            if (this._shouldShow !== want) {
                this._shouldShow = want;
                this.notify('should-show');
            }
        };
        proto._updateShouldShow._wcOriginal = this._origUpdateShouldShow;
        this._box._updateShouldShow();
    }

    _unpatchShouldShow() {
        if (!this._origUpdateShouldShow)
            return;
        const proto = WorkspaceThumbnail.ThumbnailsBox.prototype;
        if (proto._updateShouldShow?._wcOriginal === this._origUpdateShouldShow)
            proto._updateShouldShow = this._origUpdateShouldShow;
        this._origUpdateShouldShow = null;
    }

    _patchAppGridBox() {
        const layout = this._layout;
        this._origComputeWorkspacesBox = layout._computeWorkspacesBoxForState;
        const orig = this._origComputeWorkspacesBox;
        layout._computeWorkspacesBoxForState = function (state, box, ...args) {
            const result = orig.call(this, state, box, ...args);
            if (state === APP_GRID_STATE)
                result.set_size(result.get_width(), 0);
            return result;
        };
    }

    _unpatchAppGridBox() {
        if (this._layout && this._origComputeWorkspacesBox)
            this._layout._computeWorkspacesBoxForState = this._origComputeWorkspacesBox;
        this._origComputeWorkspacesBox = null;
    }

    _syncAppGrid() {
        if (!this._stateAdjustment || !this._box)
            return;
        const appGrid = this._stateAdjustment.value >= APP_GRID_STATE - 0.5;

        // Apply every time, not only on change: ControlsManager.prepareToEnterOverview()
        // calls _workspacesDisplay.show(), so an early return would leave it visible.
        this._box._wcSuppress = appGrid;
        this._box._updateShouldShow?.();
        // Zeroing the box height alone does not hide the workspaces view: WorkspacesDisplay
        // has no clip_to_allocation, so its children paint past the degenerate box. Hide it.
        if (this._workspacesDisplay) {
            this._workspacesDisplay.visible = !appGrid;
            this._workspacesDisplay.reactive = !appGrid;
        }

        if (appGrid !== this._appGrid) {
            this._appGrid = appGrid;
            log(`[workspace-control] app-grid=${appGrid}`);
        }
        this._schedulePosition();
    }

    _isDynamic() {
        return this._mutterSettings.get_boolean('dynamic-workspaces');
    }

    _count() {
        return this._wm.get_n_workspaces();
    }

    _refresh() {
        const canRemove = this._count() > 1;
        this._removeTile.reactive = canRemove;
        this._removeTile.opacity = canRemove ? 255 : 90;
        this._schedulePosition();
        this._settle();
    }

    _settle() {
        if (this._settleId)
            GLib.source_remove(this._settleId);
        this._settleId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            this._settleId = 0;
            this._positionTiles();
            return GLib.SOURCE_REMOVE;
        });
    }

    _overrideShowAppsIcon() {
        const showApps = Main.overview?.dash?._showAppsIcon;
        const icon = showApps?._iconActor ?? showApps?.icon ?? null;
        if (!icon) {
            log('[workspace-control] show-apps icon not found');
            return;
        }
        this._showAppsIcons ??= new Map();
        if (!this._showAppsIcons.has(icon))
            this._showAppsIcons.set(icon, icon.iconName);
        icon.iconName = 'view-grid-symbolic';
        log(`[workspace-control] show-apps icon set (was ${this._showAppsIcons.get(icon)})`);
    }

    _schedulePosition() {
        if (this._positionId)
            return;
        this._positionId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._positionId = 0;
            this._positionTiles();
            return GLib.SOURCE_REMOVE;
        });
    }

    _positionTiles() {
        const box = this._box;
        const thumbnails = box?._thumbnails;

        for (const thumbnail of thumbnails ?? []) {
            if (!thumbnail._wcTracked) {
                thumbnail._wcTracked = true;
                thumbnail.connectObject('notify::allocation',
                    () => this._schedulePosition(), thumbnail);
            }
        }

        if (!box || !this._addTile || !thumbnails || thumbnails.length === 0 ||
            !box.visible || box._wcSuppress) {
            this._addTile?.hide();
            this._removeTile?.hide();
            return;
        }

        const last = thumbnails[thumbnails.length - 1];
        const width = Math.round(last.width);
        const height = Math.round(last.height);
        if (width <= 0 || height <= 0)
            return;

        const iconSize = Math.max(10, Math.min(24, Math.round(height * 0.4)));
        this._addTile.child.icon_size = iconSize;
        this._removeTile.child.icon_size = iconSize;

        const x = Math.round(last.x + width + TILE_GAP);
        const y = Math.round(last.y);

        const place = (actor, ax) => {
            const actorBox = new Clutter.ActorBox();
            actorBox.set_origin(ax, y);
            actorBox.set_size(width, height);
            actor.allocate(actorBox);
            actor.show();
        };

        place(this._addTile, x);
        place(this._removeTile, x + width + TILE_GAP);

        if (!this._loggedPosition) {
            this._loggedPosition = true;
            log(`[workspace-control] positioned: n=${thumbnails.length} w=${width} h=${height} x=${x} y=${y}`);
        }
    }

    _add() {
        if (this._isDynamic()) {
            this._wm.appendNewWorkspace(true);
            return;
        }
        this._settings.set_int('num-workspaces', Math.min(MAX_WORKSPACES, this._count() + 1));
    }

    _remove() {
        const count = this._count();
        if (count <= 1)
            return;
        if (this._isDynamic()) {
            this._wm.removeWorkspace(this._wm.get_workspace_by_index(count - 1));
            return;
        }
        this._settings.set_int('num-workspaces', count - 1);
    }
}
