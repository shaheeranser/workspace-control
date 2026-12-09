import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {listWorkspaces} from './workspaces.js';

const INTERFACE = 'org.gnome.Shell.Extensions.WorkspaceControl';
const OBJECT = '/org/gnome/Shell/Extensions/WorkspaceControl';
const DESKTOP_FILE = 'workspace-control-browser.desktop';
const SCHEMES = ['x-scheme-handler/http', 'x-scheme-handler/https'];
const XML = `<node><interface name="${INTERFACE}">
  <method name="Open"><arg type="s" direction="in" name="uri"/></method>
</interface></node>`;

export class BrowserRouter {
    constructor(settings) {
        this._settings = settings;
        this._manager = global.workspace_manager;
        this._settingsSignals = [
            settings.connect('changed::browser-command', () => this._configure()),
            settings.connect('changed::browser-router-pending', () => this._activateHandler()),
        ];
        this._configure();
    }

    destroy() {
        for (const id of this._settingsSignals)
            this._settings.disconnect(id);
        this._stop();
    }

    _configure() {
        this._stop();
        const executable = this._settings.get_string('browser-command');
        if (!GLib.path_is_absolute(executable) || !GLib.file_test(executable, GLib.FileTest.IS_EXECUTABLE))
            return;

        this._executable = executable;
        this._profiles = new Map();
        const saved = this._settings.get_strv('browser-profile-ids');
        const used = new Set();
        listWorkspaces(this._manager).forEach((workspace, index) => {
            const id = saved[index];
            if (id && GLib.uuid_string_is_valid(id) && !used.has(id)) {
                this._profiles.set(workspace, id);
                used.add(id);
            }
        });
        this._workspaceSignals = ['workspace-removed', 'workspaces-reordered'].map(signal =>
            this._manager.connect(signal, () => this._saveProfiles()));
        this._object = Gio.DBusExportedObject.wrapJSObject(XML, this);
        this._object.export(Gio.DBus.session, OBJECT);
        this._activateHandler();
    }

    _stop() {
        this._object?.unexport();
        this._object = null;
        for (const id of this._workspaceSignals ?? [])
            this._manager.disconnect(id);
        this._workspaceSignals = [];
        this._profiles = null;
    }

    _saveProfiles() {
        const workspaces = listWorkspaces(this._manager);
        for (const workspace of this._profiles.keys()) {
            if (!workspaces.includes(workspace))
                this._profiles.delete(workspace);
        }
        this._settings.set_strv('browser-profile-ids', workspaces.map(workspace =>
            this._profiles.get(workspace) ?? ''));
    }

    _activateHandler() {
        if (!this._object || !this._settings.get_boolean('browser-router-pending'))
            return;
        const desktop = Gio.DesktopAppInfo.new(DESKTOP_FILE);
        if (!desktop)
            return;
        const originals = SCHEMES.map(scheme => Gio.AppInfo.get_default_for_type(scheme, false));
        try {
            for (const scheme of SCHEMES)
                desktop.set_as_default_for_type(scheme);
            this._settings.set_boolean('browser-router-pending', false);
        } catch (error) {
            SCHEMES.forEach((scheme, index) => originals[index]?.set_as_default_for_type(scheme));
            console.error(`Could not set the workspace browser as the default: ${error.message}`);
        }
    }

    OpenAsync([uri], invocation) {
        if (uri && !/^https?:\/\/[^\s]+$/i.test(uri)) {
            invocation.return_dbus_error(`${INTERFACE}.InvalidURL`, 'Expected an HTTP or HTTPS URL.');
            return;
        }
        try {
            this._open(uri);
            invocation.return_value(null);
        } catch (error) {
            console.error(`Could not launch the workspace browser: ${error.message}`);
            invocation.return_dbus_error(`${INTERFACE}.Failed`, 'Could not launch the workspace browser.');
        }
    }

    _open(uri) {
        const workspace = this._manager.get_active_workspace();
        let id = this._profiles.get(workspace);
        if (!id) {
            id = GLib.uuid_string_random();
            this._profiles.set(workspace, id);
            this._saveProfiles();
        }
        const path = GLib.build_filenamev([GLib.get_user_data_dir(), 'workspace-control', 'browser', id]);
        if (GLib.mkdir_with_parents(path, 0o700) !== 0)
            throw new Error('Could not create the workspace profile directory.');

        const argv = [
            this._executable, `--user-data-dir=${path}`, `--class=workspace-control-${id}`,
            '--no-first-run', '--no-default-browser-check', '--new-window',
        ];
        const browser = Gio.AppInfo.create_from_commandline(
            argv.map(argument => GLib.shell_quote(argument)).join(' '), 'Workspace Browser',
            Gio.AppInfoCreateFlags.SUPPORTS_URIS | Gio.AppInfoCreateFlags.SUPPORTS_STARTUP_NOTIFICATION);
        const context = global.create_app_launch_context(global.get_current_time(), workspace.index());
        browser.launch_uris([uri || 'about:blank'], context);
        if (Main.overview.visibleTarget)
            Main.overview.hide();
    }
}
