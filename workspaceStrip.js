import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {ThumbnailsBox, WorkspaceThumbnail} from 'resource:///org/gnome/shell/ui/workspaceThumbnail.js';

import {ThumbnailWallpapers} from './wallpapers.js';
import {listWorkspaces, MAX_WORKSPACES} from './workspaces.js';

const STRIP_CLASS = 'workspace-control-strip';
const THUMBNAIL_SCALE = 0.105;
const CAPTION_HEIGHT = 24;

export class WorkspaceStrip {
    constructor(box, workspaces) {
        this._box = box;
        this._workspaces = workspaces;
        this._manager = workspaces.manager;
        this._rows = new Map();
        this._wallpapers = new ThumbnailWallpapers();
        this._buttons = new WeakSet();
        this._menuManager = new PopupMenu.PopupMenuManager(this);
        this._originalScale = box._maxThumbnailScale;
        this._add = this._iconButton('list-add-symbolic', 'Add workspace', 'workspace-control-add');
        this._add.connect('clicked', () => {
            const event = Clutter.get_current_event();
            workspaces.add(event?.has_shift_modifier() ?? false, global.get_current_time());
        });

        box.add_style_class_name(STRIP_CLASS);
        box._maxThumbnailScale = THUMBNAIL_SCALE;
        this._childAdded = box.connect('child-added', (_box, child) => {
            if (child instanceof WorkspaceThumbnail)
                this._addRow(child);
        });
        box.add_child(this._add);
        for (const thumbnail of box._thumbnails)
            this._addRow(thumbnail);

        const refresh = () => this._refresh();
        this._signals = [
            [this._manager, this._manager.connect('notify::n-workspaces', refresh)],
            [this._manager, this._manager.connect('active-workspace-changed', refresh)],
            [this._manager, this._manager.connect('workspaces-reordered', refresh)],
            [workspaces.settings, workspaces.settings.connect('changed::workspace-names', refresh)],
        ];

        this._patchLayout();
        this._thumbnailClick = box.get_actions().find(action => action instanceof Clutter.ClickGesture);
        this._thumbnailClickId = this._thumbnailClick?.connect('should-handle-sequence',
            (_gesture, event) => this._allowThumbnailClick(event));
        this._refresh();
    }

    destroy() {
        this._dialog?.destroy();
        this._menu?.destroy();
        this._injections.clear();
        if (this._thumbnailClickId)
            this._thumbnailClick.disconnect(this._thumbnailClickId);
        this._box.disconnect(this._childAdded);
        for (const [object, id] of this._signals)
            object.disconnect(id);
        for (const [thumbnail, row] of this._rows) {
            thumbnail.disconnect(row.destroyId);
            row.title.destroy();
            row.close.destroy();
        }
        this._rows.clear();
        this._wallpapers.destroy();
        this._add.destroy();
        this._box._maxThumbnailScale = this._originalScale;
        this._box.remove_style_class_name(STRIP_CLASS);
        this._box.queue_relayout();
    }

    get captionHeight() {
        return CAPTION_HEIGHT * St.ThemeContext.get_for_stage(global.stage).scale_factor;
    }

    set interactive(value) {
        if (this._interactive === value)
            return;
        this._interactive = value;
        this._add.visible = value;
        for (const {title, close} of this._rows.values()) {
            title.visible = value;
            close.visible = value;
        }
        if (!value)
            this._menu?.close();
    }

    _iconButton(iconName, label, cssClass) {
        const button = new St.Button({
            style_class: cssClass,
            accessible_name: label,
            can_focus: true,
            child: new St.Icon({icon_name: iconName, icon_size: 14}),
        });
        this._buttons.add(button);
        return button;
    }

    _allowThumbnailClick(event) {
        const [x, y] = event.get_coords();
        let target = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
        while (target && target !== this._box) {
            if (this._buttons.has(target))
                return false;
            target = target.get_parent();
        }
        return true;
    }

    _addRow(thumbnail) {
        const workspace = thumbnail.metaWorkspace;
        this._wallpapers.add(thumbnail);
        const title = new St.Button({
            style_class: 'workspace-control-caption',
            can_focus: true,
            button_mask: St.ButtonMask.ONE | St.ButtonMask.THREE,
            visible: !!this._interactive,
        });
        this._buttons.add(title);
        const close = this._iconButton('window-close-symbolic', 'Remove workspace', 'workspace-control-close');
        close.visible = !!this._interactive;

        title.connect('clicked', (_button, button) => {
            if (button === Clutter.BUTTON_SECONDARY)
                this._openMenu(title, workspace);
            else
                workspace.activate(global.get_current_time());
        });
        title.connect('key-press-event', (_button, event) => {
            const key = event.get_key_symbol();
            if (key === Clutter.KEY_F2)
                this._rename(workspace);
            else if (key === Clutter.KEY_Menu || (key === Clutter.KEY_F10 && event.has_shift_modifier()))
                this._openMenu(title, workspace);
            else
                return Clutter.EVENT_PROPAGATE;
            return Clutter.EVENT_STOP;
        });
        close.connect('clicked', () => this._workspaces.remove(workspace, global.get_current_time()));

        title._delegate = {
            workspaceControlSource: this,
            workspace,
            getDragActor: () => new St.Label({text: title.label, style_class: 'workspace-control-drag'}),
            getDragActorSource: () => title,
            handleDragOver: source => source?.workspaceControlSource === this && source.workspace !== workspace
                ? DND.DragMotionResult.MOVE_DROP : DND.DragMotionResult.CONTINUE,
            acceptDrop: source => {
                const index = workspace.index();
                if (source?.workspaceControlSource !== this || source.workspace === workspace || index < 0)
                    return false;
                this._workspaces.reorder(source.workspace, index);
                return true;
            },
        };
        DND.makeDraggable(title);

        const destroyId = thumbnail.connect('destroy', () => {
            this._rows.delete(thumbnail);
            this._wallpapers.remove(thumbnail);
            title.destroy();
            close.destroy();
        });
        const row = {workspace, title, close, destroyId};
        this._rows.set(thumbnail, row);
        this._updateRow(row);
        this._box.add_child(title);
        this._box.add_child(close);
    }

    _refresh() {
        const canAdd = this._workspaces.count < MAX_WORKSPACES;
        this._add.reactive = canAdd;
        this._add.can_focus = canAdd;
        for (const row of this._rows.values())
            this._updateRow(row);
        this._box.queue_relayout();
    }

    _updateRow({workspace, title, close}) {
        if (workspace.index() < 0) {
            title.reactive = false;
            title.can_focus = false;
            return;
        }

        const name = this._workspaces.name(workspace);
        title.label = name;
        title.accessible_name = name;
        close.accessible_name = `Remove ${name}`;
        if (workspace === this._manager.get_active_workspace())
            title.add_style_pseudo_class('checked');
        else
            title.remove_style_pseudo_class('checked');
    }

    _openMenu(anchor, workspace) {
        this._menu?.destroy();
        const menu = new PopupMenu.PopupMenu(anchor, 0.5, St.Side.TOP);
        this._menu = menu;
        menu.actor.hide();
        Main.uiGroup.add_child(menu.actor);
        this._menuManager.addMenu(menu);
        menu.connect('destroy', () => {
            if (this._menu === menu)
                this._menu = null;
        });

        menu.addAction('Rename workspace…', () => this._rename(workspace));
        const index = workspace.index();
        const {count} = this._workspaces;
        const rtl = this._box.get_text_direction() === Clutter.TextDirection.RTL;
        const left = index + (rtl ? 1 : -1);
        const right = index + (rtl ? -1 : 1);
        if (left >= 0 && left < count)
            menu.addAction('Move left', () => this._workspaces.reorder(workspace, left));
        if (right >= 0 && right < count)
            menu.addAction('Move right', () => this._workspaces.reorder(workspace, right));

        if (count > 1) {
            const remove = destination => this._workspaces.remove(workspace, global.get_current_time(), destination);
            menu.addAction('Remove workspace', () => remove(null));
            if (this._workspaces.windows(workspace).length > 0) {
                const targets = new PopupMenu.PopupSubMenuMenuItem('Move windows and remove');
                for (const destination of listWorkspaces(this._manager)) {
                    if (destination !== workspace)
                        targets.menu.addAction(this._workspaces.name(destination), () => remove(destination));
                }
                menu.addMenuItem(targets);
            }
        }
        menu.open();
        menu.actor.navigate_focus(null, St.DirectionType.TAB_FORWARD, false);
    }

    _rename(workspace) {
        this._dialog?.destroy();
        const dialog = new ModalDialog.ModalDialog();
        this._dialog = dialog;
        dialog.connect('destroy', () => this._dialog = null);
        dialog.contentLayout.add_child(new Dialog.MessageDialogContent({title: 'Rename workspace'}));
        const entry = new St.Entry({text: this._workspaces.name(workspace), accessible_name: 'Workspace name'});
        dialog.contentLayout.add_child(entry);
        dialog.setInitialKeyFocus(entry);

        const save = () => {
            this._workspaces.rename(workspace, entry.text);
            dialog.close();
        };
        entry.clutter_text.connect('activate', save);
        dialog.setButtons([
            {label: 'Cancel', action: () => dialog.close(), key: Clutter.KEY_Escape},
            {label: 'Save', action: save, default: true},
        ]);
        if (dialog.open())
            entry.clutter_text.set_selection(0, -1);
        else
            dialog.destroy();
    }

    _patchLayout() {
        const strip = this;
        this._injections = new InjectionManager();
        this._injections.overrideMethod(ThumbnailsBox.prototype, 'vfunc_allocate', original => function (box) {
            if (this !== strip._box || this._thumbnails.length === 0) {
                original.call(this, box);
                return;
            }

            // Reserve the same space as the Overview layout so the caption row receives input.
            if (strip._interactive) {
                box = box.copy();
                box.y2 += strip.captionHeight + 4;
            }

            const theme = this.get_theme_node();
            const count = this._thumbnails.length;
            const spacing = (count - 1) * theme.get_length('spacing');
            const width = theme.adjust_for_width(this._porthole.width);
            const fitScale = (width - spacing) / (count * this._porthole.width);
            const maxScale = this._maxThumbnailScale;
            // Shell uses this scale to center the row, including when the thumbnails must shrink.
            this._maxThumbnailScale = fitScale > 0 ? Math.min(maxScale, fitScale) : maxScale;
            try {
                original.call(this, box);
            } finally {
                this._maxThumbnailScale = maxScale;
            }
            strip._allocate();
        });
    }

    _allocate() {
        if (!this._interactive)
            return;
        const thumbnails = this._box._thumbnails;
        const rtl = this._box.get_text_direction() === Clutter.TextDirection.RTL;
        const height = this.captionHeight;
        for (const thumbnail of thumbnails) {
            const row = this._rows.get(thumbnail);
            if (!row)
                continue;
            const canClose = row.workspace.index() >= 0 && this._workspaces.count > 1 && thumbnail.width >= 2.8 * height;
            const closeWidth = canClose ? height : 0;
            const y = Math.round(thumbnail.y + thumbnail.height + 4);
            const titleX = rtl ? thumbnail.x + closeWidth : thumbnail.x;
            const closeX = rtl ? thumbnail.x : thumbnail.x + thumbnail.width - closeWidth;
            this._place(row.title, titleX, y, Math.max(0, thumbnail.width - closeWidth), height);
            this._place(row.close, closeX, y, closeWidth, height);
            row.close.reactive = canClose;
            row.close.can_focus = canClose;
            row.close.opacity = canClose ? 255 : 0;
        }

        const last = thumbnails.at(-1);
        const [, width] = this._add.get_preferred_width(-1);
        const [, buttonHeight] = this._add.get_preferred_height(width);
        const gap = 2 * this._box.get_theme_node().get_length('spacing');
        const edge = rtl ? last.x - width - gap : last.x + last.width + gap;
        const x = Math.max(0, Math.min(edge, this._box.width - width));
        const y = last.y + (last.height - buttonHeight) / 2;
        this._place(this._add, x, y, width, buttonHeight);
    }

    _place(actor, x, y, width, height) {
        const allocation = new Clutter.ActorBox();
        allocation.set_origin(Math.round(x), Math.round(y));
        allocation.set_size(Math.round(width), Math.round(height));
        actor.allocate(allocation);
    }
}
