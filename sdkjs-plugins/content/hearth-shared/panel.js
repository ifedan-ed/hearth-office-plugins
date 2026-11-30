// SPDX-FileCopyrightText: 2026 Hearth contributors
// SPDX-License-Identifier: AGPL-3.0-only
//
// A Hearth add-in's side panel, both halves: the background page opens
// and closes it (HearthPanel.open), and the panel's own page lets Escape
// close it (HearthPanel.page). Every Hearth add-in loads this one file on
// both pages.
//
// Why it is shared: the editor's ✕ on a panel a background add-in opened
// does not close the panel itself. It sends the add-in a button press,
// -1 with the panel's window id (sdkjs common/plugins.js, buttonClick;
// the plugin SDK calls Asc.plugin.button(-1, windowId)), and the add-in
// has to close its own window. Each add-in used to wait for an event
// named onWindowClose instead, which nothing sends, and kept
// Asc.plugin.button as a no-op: the ✕ did nothing, and Speech input kept
// listening behind a panel that would not go (Daniel, 2026-11-30: "can't
// close the speech plugin with x"). Here the press, Escape and the
// add-in's own close all end in one close().
(function (window, document) {
	'use strict';

	// The panels open now, by window id, for the ✕'s press to find.
	const open = {};
	let pressHooked = false;

	// hookPress takes over the background page's Asc.plugin.button once:
	// -1 for one of our panels closes it; -1 with no window is the editor
	// closing the add-in itself, answered as the SDK does when an add-in
	// has no button handler. Nothing else reaches it (the add-ins' panels
	// have no buttons of the editor's own).
	function hookPress() {
		if (pressHooked) return;
		pressHooked = true;
		window.Asc.plugin.button = function (id, windowId) {
			if (Number(id) !== -1) return;
			if (!windowId) window.Asc.plugin.executeCommand('close', '');
			else if (open[windowId]) open[windowId].close();
		};
	}

	// open shows a panel at the editor's right and returns its handle:
	//   settings  url, description, size, editors (the editor kinds)
	//   events    the panel page's messages, by name (sendToPlugin)
	//   ready     called when the panel page says it is ready
	//   closed    called once when the panel is gone, however it went (the
	//             ✕, Escape, the add-in's own close()); the add-in stops
	//             what the panel was for here
	// The handle: say(name, data) sends to the panel page once it is
	// ready (dropped before and after), close() closes it, isOpen().
	function open_(o) {
		hookPress();
		const win = new window.Asc.PluginWindow();
		let ready = false;
		let shut = false;
		const handle = {
			say: function (name, data) { if (ready && !shut) win.command(name, data); },
			isOpen: function () { return !shut; },
			close: function () {
				if (shut) return;
				shut = true;
				ready = false;
				delete open[win.id];
				// The add-in stops its work first: a failure there must not
				// keep the panel on screen.
				try { if (o.closed) o.closed(); } finally { win.close(); }
			},
		};
		open[win.id] = handle;
		win.attachEvent('onPanelReady', function () {
			if (shut) return;
			ready = true;
			if (o.ready) o.ready();
		});
		win.attachEvent('onClose', handle.close);
		Object.keys(o.events || {}).forEach(function (name) {
			win.attachEvent(name, function (data) { if (!shut) o.events[name](data); });
		});
		win.show({
			url: o.url || 'panel.html', description: o.description, isVisual: true, isModal: false,
			buttons: [], type: 'panelRight', dockedPlace: 'panelRight', isCanDocked: true,
			EditorsSupport: o.editors || ['word', 'cell', 'slide'], size: o.size,
		});
		return handle;
	}

	// page is the panel page's half, called at the end of its body: Escape
	// anywhere in the panel closes it, unless something in the panel used
	// the key first (a field that clears itself, a menu that closes: they
	// call preventDefault).
	function page() {
		// A click on the panel's blank space keeps the keyboard in the panel
		// (Firefox left it with the editor, so Escape went there): the body
		// takes focus, though not by Tab.
		if (document.body) document.body.tabIndex = -1;
		document.addEventListener('keydown', function (e) {
			if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
			e.preventDefault();
			window.Asc.plugin.sendToPlugin('onClose');
		});
	}

	window.HearthPanel = { open: open_, page: page };
})(window, document);
