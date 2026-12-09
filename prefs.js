import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

function gestureSettings() {
    const uuid = 'touchpad-gesture-customization@coooolapps.com';
    const schemaId = 'org.gnome.shell.extensions.touchpad-gesture-customization';
    for (const dir of [GLib.get_user_data_dir(), ...GLib.get_system_data_dirs()]) {
        const schemas = GLib.build_filenamev([dir, 'gnome-shell', 'extensions', uuid, 'schemas']);
        if (!GLib.file_test(GLib.build_filenamev([schemas, 'gschemas.compiled']), GLib.FileTest.EXISTS))
            continue;
        const source = Gio.SettingsSchemaSource.new_from_directory(schemas, Gio.SettingsSchemaSource.get_default(), false);
        const schema = source.lookup(schemaId, false);
        if (schema)
            return new Gio.Settings({settings_schema: schema});
    }
    return null;
}

export default class WorkspaceControlPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const page = new Adw.PreferencesPage({title: 'Workspace Control'});
        window.add(page);
        const switcher = new Adw.PreferencesGroup({title: 'Window Switcher'});
        page.add(switcher);

        const windows = new Gio.Settings({schema_id: 'org.gnome.shell.window-switcher'});
        const gestures = gestureSettings();
        const modes = ['thumbnail-only', 'app-icon-only', 'both'];
        const previews = new Adw.ComboRow({
            title: 'Window previews',
            model: Gtk.StringList.new(['Thumbnails', 'App icons', 'Thumbnails and app icons']),
            selected: modes.indexOf(windows.get_string('app-icon-mode')),
        });
        previews.connect('notify::selected', () => windows.set_string('app-icon-mode', modes[previews.selected]));
        switcher.add(previews);

        const scope = new Adw.SwitchRow({
            title: 'Show windows from all workspaces',
            active: !windows.get_boolean('current-workspace-only'),
        });
        scope.connect('notify::active', () => {
            gestures?.set_boolean('alttab-all-workspaces', scope.active);
            windows.set_boolean('current-workspace-only', !scope.active);
        });
        switcher.add(scope);

        if (gestures) {
            const delay = new Adw.SpinRow({
                title: 'Swipe popup delay',
                subtitle: 'Milliseconds before the popup appears',
                adjustment: new Gtk.Adjustment({lower: 0, upper: 600, step_increment: 25, page_increment: 100}),
            });
            delay.value = gestures.get_int('alttab-delay');
            delay.connect('notify::value', () => gestures.set_int('alttab-delay', Math.round(delay.value)));
            switcher.add(delay);
        }

        const launch = new Adw.PreferencesGroup({title: 'App Launches'});
        const local = new Adw.SwitchRow({
            title: 'Keep Shell app launches on the current workspace',
            subtitle: 'Open a local window when the app is running elsewhere.',
        });
        this.getSettings().bind('workspace-local-launches', local, 'active', Gio.SettingsBindFlags.DEFAULT);
        launch.add(local);
        page.add(launch);
    }
}
