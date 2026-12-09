import Shell from 'gi://Shell';

import {WindowSwitcherPopup} from 'resource:///org/gnome/shell/ui/altTab.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export function installWindowIntegration(injections, settings) {
    injections.overrideMethod(WindowSwitcherPopup.prototype, '_init', original => function (...args) {
        original.apply(this, args);
        this.add_style_class_name('workspace-control-switcher');
    });

    injections.overrideMethod(Shell.App.prototype, 'activate', original => function (...args) {
        if (!settings.get_boolean('workspace-local-launches'))
            return original.apply(this, args);

        const workspace = global.workspace_manager.get_active_workspace();
        const windows = this.get_windows();
        if (windows.length === 0)
            return original.apply(this, args);

        const local = windows.find(window => window.located_on_workspace(workspace));
        if (local)
            this.activate_window(local, global.get_current_time());
        else if (this.can_open_new_window())
            this.open_new_window(workspace.index());
        else
            Main.notify(this.get_name(), 'This app is open on another workspace and cannot open a new window.');
    });
}
