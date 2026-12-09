import Gio from 'gi://Gio';

export const MAX_WORKSPACES = 36;

export function listWorkspaces(manager) {
    return Array.from({length: manager.n_workspaces}, (_, index) => manager.get_workspace_by_index(index));
}

export class Workspaces {
    constructor() {
        this.manager = global.workspace_manager;
        this.settings = new Gio.Settings({schema_id: 'org.gnome.desktop.wm.preferences'});
    }

    get count() {
        return this.manager.n_workspaces;
    }

    name(workspace) {
        const index = workspace.index();
        return this.settings.get_strv('workspace-names')[index] || `Workspace ${index + 1}`;
    }

    _names() {
        const names = this.settings.get_strv('workspace-names');
        while (names.length < this.count)
            names.push('');
        return names;
    }

    _saveNames(names) {
        while (names.at(-1) === '')
            names.pop();
        this.settings.set_strv('workspace-names', names);
    }

    rename(workspace, name) {
        const index = workspace.index();
        if (index < 0)
            return;
        const names = this._names();
        names[index] = name.trim();
        this._saveNames(names);
    }

    add(activate, timestamp) {
        if (this.count < MAX_WORKSPACES)
            this.manager.append_new_workspace(activate, timestamp);
    }

    remove(workspace, timestamp, destination = null) {
        const index = workspace.index();
        if (index < 0 || this.count < 2)
            return;

        if (destination?.index() >= 0 && destination !== workspace) {
            for (const window of this.windows(workspace))
                window.change_workspace(destination);
            if (this.manager.get_active_workspace() === workspace)
                destination.activate(timestamp);
        }

        const names = this._names();
        names.splice(index, 1);
        this.manager.remove_workspace(workspace, timestamp);
        this._saveNames(names);
    }

    windows(workspace) {
        return workspace.list_windows().filter(window => !window.is_on_all_workspaces());
    }

    reorder(workspace, index) {
        const from = workspace.index();
        if (from < 0 || from === index || index < 0 || index >= this.count)
            return;

        const names = this._names();
        names.splice(index, 0, names.splice(from, 1)[0]);
        this.manager.reorder_workspace(workspace, index);
        this._saveNames(names);
    }
}
