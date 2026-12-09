import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export class ThumbnailWallpapers {
    constructor() {
        this._actors = new Map();
        this._managers = new Map();
        this._monitorsChanged = Main.layoutManager.connect_after('monitors-changed', () => this._sync());
    }

    add(thumbnail) {
        const actor = new Meta.BackgroundActor({
            meta_display: global.display,
            monitor: thumbnail.monitorIndex,
            request_mode: Clutter.RequestMode.CONTENT_SIZE,
            reactive: false,
        });
        actor.content.vignette = false;
        thumbnail._contents.insert_child_at_index(actor, 0);
        this._actors.set(thumbnail, actor);
        this._update(thumbnail, actor);
    }

    remove(thumbnail) {
        this._actors.delete(thumbnail);
        if (this._actors.size === 0)
            this._disconnectManagers();
    }

    destroy() {
        Main.layoutManager.disconnect(this._monitorsChanged);
        this._disconnectManagers();
        for (const actor of this._actors.values())
            actor.destroy();
        this._actors.clear();
    }

    _disconnectManagers() {
        for (const [manager, id] of this._managers)
            manager.disconnect(id);
        this._managers.clear();
    }

    _sync() {
        for (const [manager, id] of this._managers) {
            if (!Main.layoutManager._bgManagers.includes(manager)) {
                manager.disconnect(id);
                this._managers.delete(manager);
            }
        }

        for (const [thumbnail, actor] of this._actors)
            this._update(thumbnail, actor);
    }

    _update(thumbnail, actor) {
        const index = thumbnail.monitorIndex;
        const monitor = Main.layoutManager.monitors[index];
        const manager = Main.layoutManager._bgManagers[index];
        if (!monitor || !manager?.backgroundActor)
            return;
        if (!this._managers.has(manager))
            this._managers.set(manager, manager.connect('changed', () => this._sync()));

        const background = manager.backgroundActor.content.background;
        if (actor.content.background !== background)
            actor.content.background = background;
        actor.set_position(monitor.x, monitor.y);
        actor.set_size(monitor.width, monitor.height);
    }
}
