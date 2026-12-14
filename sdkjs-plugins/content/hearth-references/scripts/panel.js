// SPDX-FileCopyrightText: 2026 Hearth contributors
// SPDX-License-Identifier: AGPL-3.0-only
//
// The side panel's behaviour. With no words, the Cite tab browses the
// libraries (browse.js); with words it searches (search.js); a work's
// title opens its details (details.js). This page draws a work's line,
// saves PubMed papers and files records in collections, and keeps the
// citation being written. Picked papers make that citation; each can
// have a page (locator), a prefix, a suffix, and its author left out.
// Insert and Save hand the citation to the background page, which changes
// the document. Nothing is inserted unless the person presses Insert.
(function (window, document) {
	'use strict';

	const bridge = window.HearthRefs.bridge;
	const el = function (id) { return document.getElementById(id); };
	const send = function (name, data) { window.Asc.plugin.sendToPlugin(name, data); };
	const browse = window.HearthRefs.browse;
	const finder = window.HearthRefs.search;
	const details = window.HearthRefs.details;

	let mode = 'cite';     // cite, edit, list or style
	let editing = null;    // the citation being edited: { id, items }
	let cluster = [];      // [{ item: {id, uri, csl} | null, pmid, key, title, sub, locator, prefix, suffix, suppressAuthor }]
	let styleID = '';
	let styles = null;

	function problem(text) {
		el('problem').textContent = text || '';
		el('problem').hidden = !text;
	}

	function status(text) {
		el('status').textContent = text || '';
		el('status').hidden = !text;
		if (text) setTimeout(function () { if (el('status').textContent === text) status(''); }, 3000);
	}

	function node(tag, cls, text) {
		const n = document.createElement(tag);
		if (cls) n.className = cls;
		if (text !== undefined) n.textContent = text;
		return n;
	}

	function show(view) {
		mode = view;
		const tab = view === 'edit' ? 'cite' : view;
		if (tab === 'cite') browse.load();
		['cite', 'list', 'style'].forEach(function (v) {
			el('view-' + v).hidden = v !== tab;
			el('tab-' + v).setAttribute('aria-selected', v === tab ? 'true' : 'false');
		});
		if (tab === 'style') loadStyles();
		// The search box takes the keyboard, except on a touch screen,
		// where that would open the on-screen keyboard over the list.
		if (tab === 'cite' && !window.matchMedia('(pointer: coarse)').matches) el('search').focus();
	}

	// placeChanged: a place just picked is where Save to starts and where
	// the next search looks.
	function placeChanged() {
		saveTo = null;
		finder.placeChanged();
	}

	// row is one work's line: its title (which opens the details), authors
	// and year, journal; Insert cites it at once, + adds it to the citation
	// being made, and a PubMed paper has Save (into Save to's place).
	function row(e) {
		const li = node('li', 'result');
		li.dataset.key = e.key || '';
		if (e.rec) li.dataset.rec = String(e.rec);
		if (e.pmid) li.dataset.pmid = e.pmid;
		const text = node('div', 'text');
		const t = node('button', 'title', e.title || '(no title)');
		t.type = 'button';
		t.setAttribute('aria-haspopup', 'dialog');
		t.addEventListener('click', function () { details.open(e, t); });
		text.appendChild(t);
		if (e.sub) text.appendChild(node('span', 'sub', e.sub));
		if (e.journal) text.appendChild(node('span', 'sub journal', e.journal));
		if (e.source) text.appendChild(node('span', 'source', e.source));
		const acts = node('div', 'acts');
		acts.appendChild(button('Insert', 'Insert: ' + (e.title || ''), function (b) { citeNow(e, b); }, 'primary insert-now'));
		acts.appendChild(button('+', 'Add to the citation: ' + (e.title || ''), function () { pick(e); }, 'icon-btn plus'));
		if (picked(e)) { li.classList.add('added'); acts.lastChild.textContent = '✓'; }
		// Save on every PubMed paper: one already in the library is filed in
		// the collection chosen in Save to (never added twice).
		if (e.pmid) acts.appendChild(button('Save', 'Save to your library: ' + (e.title || ''), function (b) { save(e, b); }));
		acts.appendChild(button('ⓘ', 'Details: ' + (e.title || ''), function (b) { details.open(e, b); }, 'icon-btn info'));
		li.appendChild(text);
		li.appendChild(acts);
		return li;
	}

	// picked says whether a work is in the citation being made.
	function picked(e) {
		return cluster.some(function (c) { return c.key === e.key || (e.rec && c.item && c.item.id === e.rec); });
	}

	function button(label, aria, fn, cls) {
		const b = node('button', cls || '', label);
		b.type = 'button';
		b.setAttribute('aria-label', aria);
		b.addEventListener('click', function () { fn(b); });
		return b;
	}

	// saveTo is where Save puts PubMed papers: chosen in the PubMed
	// group's Save to list, which starts at the place being browsed (when
	// the person may edit there; else their own library).
	let saveTo = null;

	function saveToPicker() {
		const lab = node('label', 'save-to');
		lab.appendChild(node('span', '', 'Save to'));
		const sel = node('select');
		sel.setAttribute('aria-label', 'Save PubMed papers to');
		const all = browse.targets();
		const here = saveTo || browse.saveTarget();
		all.forEach(function (t, i) {
			const o = node('option', '', t.label);
			o.value = String(i);
			if (here && t.library === here.library && t.collection === (here.collection || 0)) o.selected = true;
			sel.appendChild(o);
		});
		if (!all.length) sel.disabled = true;
		sel.addEventListener('change', function () { saveTo = all[Number(sel.value)] || null; });
		saveTo = all[Number(sel.value)] || saveTo;
		lab.appendChild(sel);
		return lab;
	}

	// save adds a PubMed paper to the library and collection chosen in
	// Save to (or to target, from the details card). The row then holds
	// the library's record. done(ok) is told the outcome.
	async function save(e, b, target, done) {
		const to = target || saveTo || browse.saveTarget();
		if (b) { b.disabled = true; b.textContent = 'Saving…'; }
		problem('');
		try {
			const added = await bridge.ask('addPubMed', { pmids: [e.pmid], library: to ? to.library : 0, collection: to ? to.collection : 0 }, 45000);
			const a = added.find(function (x) { return x.pmid === e.pmid; });
			if (!a || !a.uri) throw new Error('Hearth did not save the paper.');
			e.item = { id: a.id, uri: a.uri, csl: a.csl };
			e.rec = a.id;
			if (b) b.textContent = 'Saved';
			status('Saved to ' + (to ? to.name : 'My library'));
			browse.reload();
			if (done) done(true);
		} catch (err) {
			if (b) { b.disabled = false; b.textContent = 'Save'; }
			problem('Could not save the paper: ' + err.message);
			if (done) done(false);
		}
	}

	// fileIn puts a work into a collection (the details card's Save to
	// collection): a PubMed paper is saved there, a library record filed.
	async function fileIn(e, to, done) {
		if (e.pmid && !e.item) return save(e, null, to, done);
		problem('');
		try {
			await bridge.ask('file', { id: e.rec, library: to.library, collection: to.collection });
			status('Saved to ' + to.name);
			browse.reload();
			done(true);
		} catch (err) {
			problem('Could not save to ' + to.name + ': ' + err.message);
			done(false);
		}
	}

	// pick adds a work to the citation being gathered; pressed again, it
	// takes it out.
	function pick(e) {
		const at = cluster.findIndex(function (c) { return c.key === e.key || (e.rec && c.item && c.item.id === e.rec); });
		if (at >= 0) {
			cluster.splice(at, 1);
			drawCluster();
			return;
		}
		cluster.push({ item: e.item, pmid: e.pmid, rec: e.rec, uri: e.uri, cid: e.cid, csl: e.csl, key: e.key, title: e.title, sub: e.sub, locator: '', prefix: '', suffix: '', suppressAuthor: false });
		drawCluster();
	}

	// --- The citation being made or edited ------------------------------

	function drawCluster() {
		el('cluster').hidden = cluster.length === 0 && !editing;
		const n = cluster.length;
		el('cluster-title').textContent = (editing ? 'Edit citation' : 'One citation') + (n ? ': ' + n + (n === 1 ? ' work' : ' works') : '');
		el('insert').textContent = editing ? 'Save' : n > 1 ? 'Insert ' + n + ' together' : 'Insert';
		el('insert').disabled = n === 0;
		// While works are being gathered (or a citation edited), a row's
		// own Insert would make a second citation beside the group: rows
		// offer only +, and show which works are in the group.
		document.body.classList.toggle('grouping', n > 0 || !!editing);
		const inGroup = new Set(cluster.map(function (c) { return c.key; }));
		const ids = new Set(cluster.map(function (c) { return c.item && c.item.id; }).filter(Boolean));
		document.querySelectorAll('.result[data-key]').forEach(function (r) {
			const added = inGroup.has(r.dataset.key) || (r.dataset.rec && ids.has(Number(r.dataset.rec)));
			r.classList.toggle('added', !!added);
			const plus = r.querySelector('.plus');
			if (plus) plus.textContent = added ? '✓' : '+';
		});
		const list = el('cluster-items');
		list.innerHTML = '';
		cluster.forEach(function (c, i) {
			const li = node('li', 'picked');
			const head = node('div', 'head');
			head.appendChild(node('span', 'title', c.title || '(no title)'));
			const rm = node('button', 'icon', '×');
			rm.type = 'button';
			rm.setAttribute('aria-label', 'Remove from the citation');
			rm.addEventListener('click', function () { cluster.splice(i, 1); drawCluster(); });
			head.appendChild(rm);
			li.appendChild(head);
			// Page, prefix, suffix and the author left out: folded under one
			// line (open when any is set), so a citation of several works
			// keeps the list above it in sight.
			const fold = node('details', 'fold');
			fold.open = !!(c.locator || c.prefix || c.suffix || c.suppressAuthor);
			fold.appendChild(node('summary', '', 'Page, prefix, suffix'));
			const more = node('div', 'more');
			[['locator', 'Page'], ['prefix', 'Prefix'], ['suffix', 'Suffix']].forEach(function (f) {
				const lab = node('label');
				lab.appendChild(node('span', '', f[1]));
				const input = node('input');
				input.value = c[f[0]];
				input.addEventListener('input', function () { c[f[0]] = input.value; });
				lab.appendChild(input);
				more.appendChild(lab);
			});
			const sup = node('label', 'check');
			const box = node('input');
			box.type = 'checkbox';
			box.checked = c.suppressAuthor;
			box.addEventListener('change', function () { c.suppressAuthor = box.checked; });
			sup.appendChild(box);
			sup.appendChild(node('span', '', 'Leave out the author'));
			more.appendChild(sup);
			fold.appendChild(more);
			li.appendChild(fold);
			list.appendChild(li);
		});
	}

	// complete gives every entry its citation data: papers from PubMed are
	// saved to the library first (each becomes a record of the library
	// being browsed, or the person's own), records picked from a list are
	// read by id, and the document's own citations by their URI (one not
	// in Hearth keeps the data the document holds).
	async function complete(entries) {
		const to = saveTo || browse.saveTarget();
		const fromPubMed = entries.filter(function (c) { return !c.item && c.pmid && !c.rec; });
		if (fromPubMed.length) {
			const added = await bridge.ask('addPubMed', { pmids: fromPubMed.map(function (c) { return c.pmid; }), library: to ? to.library : 0, collection: to ? to.collection : 0 }, 45000);
			fromPubMed.forEach(function (c) {
				const a = added.find(function (x) { return x.pmid === c.pmid; });
				if (a) c.item = { id: a.id, uri: a.uri, csl: a.csl };
			});
			browse.reload();
		}
		const byId = entries.filter(function (c) { return !c.item && c.rec; });
		if (byId.length) {
			const got = await bridge.ask('resolveIds', { ids: byId.map(function (c) { return c.rec; }) });
			byId.forEach(function (c) { const r = got[String(c.rec)]; if (r) c.item = { id: r.id, uri: r.uri, csl: r.csl }; });
		}
		const byURI = entries.filter(function (c) { return !c.item && c.uri; });
		if (byURI.length) {
			const got = await bridge.ask('resolve', { uris: byURI.map(function (c) { return c.uri; }) });
			byURI.forEach(function (c) {
				const r = got[c.uri];
				c.item = r ? { id: r.id, uri: r.uri, csl: r.csl } : { id: c.cid || c.uri, uri: c.uri, csl: c.csl || { title: c.title } };
			});
		}
		const missing = entries.filter(function (c) { return !c.item; });
		if (missing.length) throw new Error('Not found in your libraries: ' + missing.map(function (c) { return c.title; }).join('; '));
	}

	function asItems(entries) {
		return entries.map(function (c) {
			return { item: c.item, locator: (c.locator || '').trim(), prefix: c.prefix || '', suffix: c.suffix || '', suppressAuthor: !!c.suppressAuthor };
		});
	}

	// commit hands the citation being made (or edited) over.
	async function commit() {
		problem('');
		el('insert').disabled = true;
		try {
			await complete(cluster);
		} catch (e) {
			problem(e.message);
			el('insert').disabled = false;
			return;
		}
		if (editing) send('onEdit', { id: editing.id, items: asItems(cluster) });
		else send('onInsert', asItems(cluster));
	}

	// citeNow inserts one work as a citation of its own (a row's Insert).
	async function citeNow(e, b) {
		problem('');
		const entry = { item: e.item, pmid: e.pmid, rec: e.rec, uri: e.uri, cid: e.cid, csl: e.csl, title: e.title };
		b.disabled = true;
		try {
			await complete([entry]);
		} catch (err) {
			problem(err.message);
			b.disabled = false;
			return;
		}
		if (entry.item) { e.item = entry.item; e.rec = e.rec || entry.item.id; }
		send('onInsert', asItems([entry]));
		setTimeout(function () { b.disabled = false; }, 800);
	}

	// startEdit fills the citation from the one the cursor is in.
	async function startEdit(current) {
		editing = current;
		cluster = [];
		if (current) {
			try {
				const got = await bridge.ask('resolve', { uris: current.items.map(function (i) { return i.key; }) });
				current.items.forEach(function (i) {
					const r = got[i.key];
					// A work Hearth does not hold keeps the record the document has.
					cluster.push({ item: r ? { id: r.id, uri: r.uri, csl: r.csl } : { id: i.id || i.key, uri: i.key, csl: i.csl || { title: i.title } },
						key: i.key, title: i.title, sub: [i.author, i.year].filter(Boolean).join(' · '),
						locator: i.locator, prefix: i.prefix, suffix: i.suffix, suppressAuthor: i.suppressAuthor });
				});
			} catch (e) {
				problem(e.message);
			}
		} else {
			problem('Put the cursor in a citation to edit it.');
		}
		drawCluster();
	}

	// --- The document's citations -------------------------------------

	function drawDocument(list) {
		const ol = el('doc-list');
		ol.innerHTML = '';
		el('doc-empty').hidden = list.length > 0;
		list.forEach(function (c) {
			const li = node('li');
			const b = node('button', 'doc-item');
			b.type = 'button';
			b.appendChild(node('span', 'mark', c.text || '…'));
			b.appendChild(node('span', 'sub', c.kind === 'bibliography' ? 'Bibliography' : (c.items || []).map(function (i) { return [i.author, i.year].filter(Boolean).join(' '); }).join('; ')));
			b.addEventListener('click', function () { send('onSelect', c.id); });
			li.appendChild(b);
			if (c.kind === 'citation') {
				const ed = node('button', 'doc-edit', 'Edit');
				ed.type = 'button';
				ed.setAttribute('aria-label', 'Edit citation ' + (c.text || ''));
				ed.addEventListener('click', function () { send('onEditOne', c.id); });
				li.appendChild(ed);
			}
			ol.appendChild(li);
		});
	}

	// --- Styles ----------------------------------------------------------

	async function loadStyles() {
		if (!styles) {
			try {
				styles = await bridge.ask('styles', {});
			} catch (e) {
				problem(e.message);
				return;
			}
		}
		drawStyles();
	}

	function drawStyles() {
		const q = el('style-filter').value.trim().toLowerCase();
		const ul = el('styles');
		ul.innerHTML = '';
		(styles || []).filter(function (s) { return !q || s.title.toLowerCase().indexOf(q) >= 0; }).forEach(function (s) {
			const li = node('li');
			const lab = node('label');
			const r = node('input');
			r.type = 'radio';
			r.name = 'style';
			r.checked = s.id === styleID;
			r.addEventListener('change', function () {
				styleID = s.id;
				status('Applying ' + s.title + '…');
				send('onStyle', s.id);
			});
			lab.appendChild(r);
			const t = node('span', 'style-title', s.title);
			lab.appendChild(t);
			lab.appendChild(node('span', 'sub', s.kind === 'numeric' ? 'Numbered' : s.kind === 'note' ? 'Footnotes' : 'Author, year'));
			li.appendChild(lab);
			ul.appendChild(li);
		});
	}

	// --- Messages from the background page -------------------------------

	window.Asc.plugin.init = function () {
		el('tab-cite').addEventListener('click', function () { show('cite'); });
		el('tab-list').addEventListener('click', function () { show('list'); });
		el('tab-style').addEventListener('click', function () { show('style'); });
		let t = 0;
		el('search').addEventListener('input', function () {
			clearTimeout(t);
			const q = el('search').value;
			t = setTimeout(function () { finder.run(q); }, 300);
		});
		browse.init(bridge, { row: row, placeChanged: placeChanged });
		finder.init(bridge, browse, { row: row, saveToPicker: saveToPicker });
		details.init(bridge, browse, { insert: citeNow, pick: pick, picked: picked, save: fileIn });
		el('search-form').addEventListener('submit', function (e) { e.preventDefault(); clearTimeout(t); finder.run(el('search').value); });
		// Escape closes what is over the panel first (the details card, the
		// search menu), and only then the panel (HearthPanel.page).
		window.addEventListener('keydown', function (e) {
			if (e.key !== 'Escape' || e.isComposing) return;
			if (details.isOpen()) { e.preventDefault(); e.stopPropagation(); details.close(); return; }
			if (finder.usedEscape()) { e.preventDefault(); e.stopPropagation(); }
		}, true);
		el('insert').addEventListener('click', commit);
		el('cancel').addEventListener('click', function () { cluster = []; editing = null; drawCluster(); });
		el('refresh').addEventListener('click', function () { send('onRefresh'); });
		el('unlink').addEventListener('click', function () { el('unlink-ask').hidden = false; });
		el('unlink-no').addEventListener('click', function () { el('unlink-ask').hidden = true; });
		el('unlink-yes').addEventListener('click', function () { el('unlink-ask').hidden = true; send('onUnlink'); });
		el('style-filter').addEventListener('input', drawStyles);
		send('onPanelReady');
	};

	window.Asc.plugin.attachEvent('onSetup', function (s) {
		bridge.setOrigin(s.origin);
		styleID = s.style;
		el('odt').hidden = !s.odt;
		show(s.mode === 'edit' ? 'cite' : s.mode);
		if (s.mode === 'edit') startEdit(s.current);
	});
	window.Asc.plugin.attachEvent('onMode', function (m) {
		show(m.mode === 'edit' ? 'cite' : m.mode);
		if (m.mode === 'edit') startEdit(m.current);
	});
	window.Asc.plugin.attachEvent('onDocument', function (list) { drawDocument(list); browse.setDocument(list); });
	window.Asc.plugin.attachEvent('onProblem', function (text) { problem(text); el('insert').disabled = cluster.length === 0; });
	// giveBack hands the keyboard back to the document after an insert or
	// an edit. The click on Insert put the browser's focus in this panel's
	// frame; the editor focusing its own input does not take it back from
	// another frame, so the panel lets go of it itself.
	function giveBack() {
		try { if (document.activeElement) document.activeElement.blur(); } catch (e) { /* nothing focused */ }
		try { window.parent.focus(); } catch (e) { /* another origin: the editor's own call below still runs */ }
		window.Asc.plugin.executeMethod('FocusEditor');
	}

	window.Asc.plugin.attachEvent('onDone', function (what) {
		const words = { inserted: 'Citation inserted', edited: 'Citation saved', styled: 'Style applied', refreshed: 'Citations updated', current: 'Citations are up to date' };
		if (what === 'inserted' || what === 'edited') giveBack();
		status(words[what] || '');
		if (what === 'inserted' || what === 'edited') {
			cluster = [];
			editing = null;
			drawCluster();
		}
	});
	window.Asc.plugin.attachEvent('onThemeChanged', function (theme) { window.Asc.plugin.onThemeChangedBase(theme); });
	window.HearthPanel.page();
})(window, document);
