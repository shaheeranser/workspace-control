# Workspace Control

Workspace Control gives GNOME a dedicated workspace picker and an app grid you can open and dismiss directly. The workspace picker keeps live window previews and puts the workspace controls in a named row across the top.

## Controls

| Input | Action |
|---|---|
| Super or three-finger swipe up | Open Apps |
| Super+W or three-finger swipe down | Open Workspaces |
| Escape | Close the current view, or clear an active search first |
| + | Add a workspace |
| Shift+click + | Add and switch to a workspace |
| Click a workspace name | Switch to that workspace |
| Drag a name onto another name | Move that workspace to the target position |
| Right-click a name or press the Menu key | Rename, move, or remove the workspace |
| F2 while a workspace name has focus | Rename that workspace |

Each workspace has a close button when its thumbnail has room. The context menu also provides Remove Workspace and, when there are windows on it, lets you move those windows to a chosen workspace as part of removal. Closing a workspace without choosing a destination uses Mutter’s normal relocation behavior.

Names are stored in GNOME’s workspace-name setting. Select **Fixed Number of Workspaces** in Settings → Multitasking to keep empty spaces across sessions. In dynamic mode GNOME can recycle empty workspaces.

## Install

Requires GNOME Shell 50. The directional touchpad shortcuts are for Wayland. Dash to Dock is optional.

```sh
make package
gnome-extensions install --force build/workspace-control@ricing.local.shell-extension.zip
```

Sign out and back in after installing or updating, then enable the extension with
`gnome-extensions enable workspace-control@ricing.local`. The extension uses the GNOME **Show the overview** shortcut for the workspace picker. Set it to **Super+W** under Settings → Keyboard → View and Customize Shortcuts → System.

If Touchpad Gesture Customization is installed, set **Three-Finger Vertical Swipe** to **None** there so Workspace Control can receive it. Horizontal and four-finger bindings can stay enabled.
