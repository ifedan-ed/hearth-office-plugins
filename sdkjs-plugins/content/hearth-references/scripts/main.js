// SPDX-FileCopyrightText: 2026 Hearth contributors
// SPDX-License-Identifier: AGPL-3.0-only
//
// The background page of References: the toolbar tab (named Citations:
// the editor has a References tab of its own, for contents and notes),
// the side panel,
// and every change to the document. The panel (panel.html) searches and
// shows; only this page reads or changes the document (document.js,
// citations.js), so two changes never race.
(function (window) {
	'use strict';

	const R = window.HearthRefs;
	const TAB = 'hearth_references';

	let panel = null;      // the side panel's handle (HearthPanel), while open
	let wanted = 'cite';
	let busy = Promise.resolve();
	let writing = 0;
	let odt = false;

	function say(name, data) {
		if (panel) panel.say(name, data);
	}

	// serial runs document changes one after another.
	function serial(fn, changesDocument) {
		// The panel can close while the formatter is still working.
		// The host waits on this background frame, which lives until
		// all queued writes have finished or the add-in is removed.
		const frame = changesDocument && window.frameElement;
		if (frame && ++writing === 1) frame.setAttribute('data-hearth-writing', '');
		busy = busy.then(fn, fn).catch(function (e) {
			console.error('References:', e);
			say('onProblem', String(e && e.message || e));
		}).finally(function () {
			if (frame && --writing === 0) frame.removeAttribute('data-hearth-writing');
		});
		return busy;
	}

	async function documentCitations(snapshot) {
		const all = snapshot || await R.doc.fields();
		const out = [];
		for (const f of all) {
			if (f.kind === 'bibliography') {
				out.push({ id: f.id, kind: 'bibliography', text: 'Bibliography' });
				continue;
			}
			const c = R.fields.parseCitation(f.value);
			if (!c) continue;
			out.push({
				id: f.id, kind: 'citation', text: f.content || (c.properties && c.properties.plainCitation) || '',
				items: c.citationItems.map(function (ci) {
					const d = ci.itemData || {};
					const y = d.issued && d.issued['date-parts'] && d.issued['date-parts'][0] && d.issued['date-parts'][0][0];
					const a = d.author && d.author[0] ? (d.author[0].family || d.author[0].literal || '') : '';
					// csl and id: the citation's own record, kept when the work is
					// edited and Hearth does not hold it (a Zotero library's).
					return { key: R.fields.itemKey(ci), id: ci.id, csl: d, title: d.title || '', author: a, year: y || '', locator: ci.locator || '', label: ci.label, prefix: ci.prefix || '', suffix: ci.suffix || '', suppressAuthor: !!ci['suppress-author'] };
				}),
			});
		}
		return out;
	}

	// Only Edit needs the cursor's field. Share the one snapshot the
	// panel needs for its list when it first opens on an edit.
	async function setup() {
		const st = await R.citations.style();
		const mode = wanted;
		const list = mode === 'edit' ? await documentCitations() : null;
		const current = list ? await currentCitation(list) : null;
		say('onSetup', { mode: mode, origin: (window.Asc.plugin.info.options || {}).hearthOrigin || '', style: st.styleID, odt: odt, current: current });
		say('onDocument', list || await documentCitations());
	}

	async function currentCitation(snapshot) {
		const f = await R.doc.current();
		if (!f || f.kind !== 'citation') return null;
		const list = snapshot || await documentCitations();
		return list.find(function (x) { return x.id === f.id; }) || null;
	}

	// A field can be on the page even if the formatter is unavailable.
	// Only offer to retry the write when it has not completed. A toolbar
	// error or a reply for a closed panel cannot unlock a later write.
	function writeCitation(change, done) {
		const owner = panel;
		serial(async function () {
			let expected;
			try {
				expected = await change();
			} catch (e) {
				if (panel === owner) say('onWriteFailed', String(e && e.message || e));
				return;
			}
			let result;
			try {
				result = await R.citations.refresh(expected);
				if (result.refused) {
					if (panel === owner) say('onWriteFailed', done === 'inserted'
						? 'Place the cursor in editable text and try inserting again.'
						: 'The citation did not change. Check that the field is still editable.');
					return;
				}
			} catch (e) {
				if (panel === owner) say('onUnformatted', String(e && e.message || e));
				say('onDocument', await documentCitations());
				return;
			}
			// Hand back the keyboard before the panel reports success.
			try {
				await R.doc.focus();
			} finally {
				// Reuse the list read for the panel to verify the formatter's
				// final update. A co-editor may have acquired the field lock.
				const snapshot = await R.doc.fields();
				const target = result.updated;
				const written = !target || snapshot.some(function (f) {
					return f.id === target.id && f.value === target.value;
				});
				if (panel === owner) {
					if (written) say('onDone', done);
					else say('onUnformatted', 'The field may be in use.');
				}
				say('onDocument', await documentCitations(snapshot));
			}
		}, true);
	}

	function openPanel(mode) {
		wanted = mode;
		if (panel) {
			serial(async function () { say('onMode', { mode: mode, current: mode === 'edit' ? await currentCitation() : null }); });
			return;
		}
		panel = window.HearthPanel.open({
			description: 'References', size: [360, 560], editors: ['word'],
			ready: function () { serial(setup); },
			events: {
				onInsert: function (items) {
					writeCitation(function () { return R.citations.insertCitation(items); }, 'inserted');
				},
				onEdit: function (x) {
					writeCitation(async function () {
						const all = await R.doc.fields();
						const f = all.find(function (y) { return y.id === x.id; });
						if (!f || f.kind !== 'citation') throw new Error('This citation is no longer in the document.');
						return R.citations.editCitation(f.id, f.value, x.items);
					}, 'edited');
				},
				onSelect: function (id) { serial(function () { return R.doc.select(id); }); },
				// onEditOne: a citation's Edit in the panel's list: the mark is
				// selected and the panel edits that citation.
				onEditOne: function (id) {
					serial(async function () {
						await R.doc.select(id);
						const list = await documentCitations();
						say('onMode', { mode: 'edit', current: list.find(function (x) { return x.id === id && x.kind === 'citation'; }) || null });
					});
				},
				onStyle: function (styleID) {
					serial(async function () {
						const st = await R.citations.style();
						await R.citations.setStyle(styleID, true, st.session);
						await R.citations.refresh();
						say('onDone', 'styled');
						say('onDocument', await documentCitations());
					}, true);
				},
				onRefresh: function () { serial(refresh, true); },
				// Turning every citation into plain text: offered in the panel,
				// where the person confirms it.
				onUnlink: function () { serial(unlink, true); },
			},
			// Closed (its ✕, Escape): a change already started finishes, as
			// the person asked for it; nothing more is sent to the panel.
			closed: function () { panel = null; },
		});
	}

	async function refresh() {
		const r = await R.citations.refresh();
		say('onDone', r.changed ? 'refreshed' : 'current');
		say('onDocument', await documentCitations());
	}

	async function bibliography() {
		await R.citations.insertBibliography();
		say('onDocument', await documentCitations());
	}

	async function unlink() {
		const all = await R.doc.fields();
		await R.doc.unlink(all.map(function (f) { return f.id; }));
		say('onDocument', []);
	}

	window.Asc.plugin.init = function () {
		const info = window.Asc.plugin.info;
		const options = info.options || {};
		// Hearth turns the tab off for a link's visitor (no library), and
		// any other host gives no origin: no tab then.
		if (options.off || !options.hearthOrigin) return;
		R.bridge.setOrigin(options.hearthOrigin);
		odt = /\.(odt|ott|fodt)$/i.test(info.documentTitle || '');
		const items = [
			{ id: 'cite', text: 'Insert citation', hint: 'Cite from your library or PubMed', icon: 'cite' },
			{ id: 'edit', text: 'Edit citation', hint: 'Change the citation the cursor is in', icon: 'edit' },
			{ id: 'bibliography', text: 'Bibliography', hint: 'Insert or update the bibliography', icon: 'bibliography' },
			{ id: 'refresh', text: 'Refresh', hint: 'Format every citation again', icon: 'refresh' },
			{ id: 'style', text: 'Style', hint: 'The citation style for the whole document', icon: 'style' },
			{ id: 'list', text: 'Citation list', hint: 'The citations in this document', icon: 'list', separator: true },
		].map(function (b) {
			return {
				id: 'hearth_refs_' + b.id, type: 'big-button', text: b.text, hint: b.hint,
				icons: 'resources/icons/%theme-type%(light|dark)/' + b.icon + '.svg',
				lockInViewMode: true, enableToggle: false, separator: !!b.separator,
			};
		});
		window.Asc.plugin.executeMethod('AddToolbarMenuItem', [{ guid: window.Asc.plugin.guid, tabs: [{ id: TAB, text: 'Citations', items: items }] }]);
	};

	window.Asc.plugin.event_onToolbarMenuClick = function (id) {
		const what = id.replace('hearth_refs_', '');
		switch (what) {
			case 'cite': case 'edit': case 'style': case 'list':
				openPanel(what);
				break;
			case 'bibliography':
				serial(bibliography, true);
				break;
			case 'refresh':
				serial(refresh, true);
				break;
		}
	};

	window.Asc.plugin.onThemeChanged = function (theme) {
		window.Asc.plugin.onThemeChangedBase(theme);
		say('onThemeChanged', theme);
	};

})(window);
