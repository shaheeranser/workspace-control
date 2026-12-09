.PHONY: package
package:
	mkdir -p build
	gnome-extensions pack --force --out-dir build \
		--extra-source navigation.js --extra-source workspaceStrip.js --extra-source workspaces.js \
		--extra-source wallpapers.js --extra-source windowIntegration.js --extra-source browserRouter.js \
		--schema schemas/org.gnome.shell.extensions.workspace-control.gschema.xml .
