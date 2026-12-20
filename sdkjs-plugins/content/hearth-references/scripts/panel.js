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

	let statusTimer;
	function status(text, pending) {
		clearTimeout(statusTimer);
		const box = el('status');
		box.textContent = text || '';
		box.hidden = !text;
		box.classList.toggle('loading', !!pending);
		if (text && !pending) statusTimer = setTimeout(function () { status(''); }, 3000);
	}

	function node(tag, cls, text) {
		const n = document.createElement(tag);
		if (cls) n.className = cls;
		if (text !== undefined) n.textContent = text;
		return n;
	}

	// Each glyph is defined once in panel.html. Controls carry the
	// accessible name, so decorative icons stay out of it.
	function icon(id) {
		const ns = 'http://www.w3.org/2000/svg';
		const svg = document.createElementNS(ns, 'svg');
		const use = document.createElementNS(ns, 'use');
		use.setAttribute('href', '#i-' + id);
		svg.setAttribute('aria-hidden', 'true');
		svg.appendChild(use);
		return svg;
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
	// and year, journal; Insert cites it at once, Add includes it in the group
	// and a PubMed paper has Save (into Save to's place).
	function row(e) {
		const li = node('li', 'result');
		li.dataset.key = e.key || '';
		if (e.rec) li.dataset.rec = String(e.rec);
		if (e.pmid) li.dataset.pmid = e.pmid;
		const text = node('div', 'text');
		const t = node('button', 'title', e.title || '(no title)');
		t.type = 'button';
		t.title = e.title || 'Details';
		t.setAttribute('aria-haspopup', 'dialog');
		t.addEventListener('click', function () { details.open(e, t); });
		text.appendChild(t);
		if (e.sub) text.appendChild(node('span', 'sub', e.sub));
		if (e.journal) text.appendChild(node('span', 'sub journal', e.journal));
		if (e.source) text.appendChild(node('span', 'source', e.source));
		const acts = node('div', 'acts');
		acts.appendChild(button('Insert', 'Insert: ' + (e.title || ''), function (b) { citeNow(e, b); }, 'primary insert-now'));
		const add = button('', 'Add to the citation: ' + (e.title || ''), function () { pick(e); }, 'plus');
		const selected = picked(e);
		togglePicked(add, selected);
		if (selected) li.classList.add('added');
		acts.appendChild(add);
		if (e.pmid) {
			const action = button('Save', 'Save', function () { save(e); }, 'save-paper');
			drawSave(action, e.pmid, e.title);
			acts.appendChild(action);
		}
		const info = button('', 'Details: ' + (e.title || ''), function (b) { details.open(e, b); }, 'info');
		info.title = 'Details';
		info.appendChild(icon('info'));
		info.setAttribute('aria-haspopup', 'dialog');
		acts.appendChild(info);
		li.appendChild(text);
		li.appendChild(acts);
		return li;
	}

	// The Add button toggles one work in the group. The adjacent
	// Insert button makes a single citation immediately.
	function togglePicked(b, added) {
		b.disabled = !!opening;
		b.setAttribute('aria-pressed', String(!!added));
		b.replaceChildren(icon(added ? 'check' : 'plus'), added ? 'Added' : 'Add');
		b.title = added ? 'Remove from citation' : 'Combine works in one citation';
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
	const saving = new Map();
	const saved = new Map();
	function destination(pmid, to) {
		return [pmid, to && to.library, to && to.collection].join('/');
	}

	// Save belongs to a paper and a destination. Changing collections
	// makes it available again, without losing the previous result.
	function drawSave(b, pmid, title) {
		const pending = saving.get(pmid);
		const to = pending ? pending.to : saveTo;
		const done = !pending && saved.has(destination(pmid, to));
		b.disabled = !to || !!pending || done;
		b.setAttribute('aria-busy', String(!!pending));
		b.textContent = pending ? 'Saving…' : done ? 'Saved' : 'Save';
		b.title = to ? (pending ? 'Saving to ' : done ? 'Saved to ' : 'Save to ') + (to.label || to.name) : 'No writable library';
		b.setAttribute('aria-label', b.title + ': ' + (title || pmid));
		b.classList.toggle('saved', done);
	}

	function updateSaves() {
		document.querySelectorAll('#results .save-paper').forEach(function (b) {
			const row = b.closest('.result');
			drawSave(b, row.dataset.pmid, row.querySelector('.title').textContent);
		});
	}

	function saveToPicker() {
		const lab = node('label', 'save-to');
		lab.appendChild(node('span', 'destination-label', 'Save to'));
		// Native selects truncate the path in a narrow panel. Keep the
		// real select over a wrapping copy of the selected option.
		const name = node('span', 'destination');
		name.setAttribute('aria-hidden', 'true');
		lab.appendChild(name);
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
		function select() {
			saveTo = all[Number(sel.value)] || null;
			name.textContent = saveTo ? saveTo.label : 'No writable library';
			updateSaves();
		}
		sel.addEventListener('change', select);
		select();
		lab.appendChild(sel);
		return lab;
	}

	// save adds a PubMed paper to the library and collection chosen in
	// Save to (or to target, from the details card). The row then holds
	// the library's record. done(ok) is told the outcome.
	async function save(e, target, done) {
		const to = target || saveTo || browse.saveTarget();
		if (saving.has(e.pmid) || !to) {
			if (done) done(false);
			return;
		}
		const request = bridge.ask('addPubMed', { pmids: [e.pmid], library: to.library, collection: to.collection }, 45000).then(function (added) {
			const a = added.find(function (x) { return x.pmid === e.pmid; });
			if (!a || !a.uri || !a.csl) throw new Error('Hearth did not save the paper.');
			return { id: a.id, uri: a.uri, csl: a.csl };
		});
		// Save to collection in Details applies to this paper. It need
		// not be the destination in the PubMed results header.
		if (target) e.choice = { picker: saveTo, to: to };
		saving.set(e.pmid, { request: request, to: to });
		updateSaves();
		problem('');
		try {
			e.item = await request;
			e.rec = e.item.id;
			saved.set(destination(e.pmid, to), e.item);
			if (!writing) status('Saved to ' + to.name);
			browse.reload();
			if (done) done(true);
		} catch (err) {
			problem(err.message || 'Could not save the paper.');
			if (done) done(false);
		} finally {
			saving.delete(e.pmid);
			updateSaves();
		}
	}

	// fileIn puts a work into a collection (the details card's Save to
	// collection): a PubMed paper is saved there, a library record filed.
	async function fileIn(e, to, done) {
		if (e.pmid) return save(e, to, done);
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
		if (opening) return;
		const at = cluster.findIndex(function (c) { return c.key === e.key || (e.rec && c.item && c.item.id === e.rec); });
		if (at >= 0) {
			cluster.splice(at, 1);
			drawCluster();
			return;
		}
		cluster.push({ item: e.item, pmid: e.pmid, choice: e.choice, rec: e.rec, uri: e.uri, cid: e.cid, csl: e.csl, key: e.key, title: e.title, sub: e.sub, locator: '', prefix: '', suffix: '', suppressAuthor: false });
		drawCluster();
	}

	// --- The citation being made or edited ------------------------------

	function markPicked() {
		el('details-add').disabled = !!opening;
		if (details.isOpen()) details.updatePicked();
		const inGroup = new Set(cluster.map(function (c) { return c.key; }));
		const ids = new Set(cluster.map(function (c) { return c.item && c.item.id; }).filter(Boolean));
		document.querySelectorAll('.result[data-key]').forEach(function (r) {
			const added = inGroup.has(r.dataset.key) || (r.dataset.rec && ids.has(Number(r.dataset.rec)));
			r.classList.toggle('added', !!added);
			const plus = r.querySelector('.plus');
			if (plus) togglePicked(plus, added);
		});
	}

	function drawCluster() {
		el('cluster').hidden = cluster.length === 0 && !editing;
		const n = cluster.length;
		el('cluster-title').textContent = (editing ? 'Edit citation' : 'One citation') + (n ? ': ' + n + (n === 1 ? ' work' : ' works') : '');
		el('insert').textContent = editing ? 'Save' : n > 1 ? 'Insert ' + n + ' together' : 'Insert';
		el('insert').disabled = n === 0 || !!opening || writing;
		// While works are being gathered (or a citation edited), a row's
		// own Insert would make a second citation beside the group: rows
		// offer only Add, and show which works are in the group.
		document.body.classList.toggle('grouping', n > 0 || !!editing);
		markPicked();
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
			const unit = typeof c.label === 'string' && c.label ? c.label.replace(/-/g, ' ') : 'page';
			const title = unit[0].toUpperCase() + unit.slice(1);
			fold.appendChild(node('summary', '', title + ', prefix, suffix'));
			const more = node('div', 'more');
			[['locator', title], ['prefix', 'Prefix'], ['suffix', 'Suffix']].forEach(function (f) {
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
		const to = saveTo || browse.saveTarget() || browse.targets()[0];
		const pending = [];
		const fresh = [];
		const library = [];
		const external = [];
		entries.forEach(function (c) {
			// A PMID can have a different URI in each library. An explicit
			// save to this destination wins over an earlier search result.
			if (c.pmid && to) {
				const save = saving.get(c.pmid);
				const selected = c.choice && c.choice.picker === saveTo ? c.choice.to : to;
				const key = destination(c.pmid, selected);
				if (save && destination(c.pmid, save.to) === key) {
					pending.push(save.request.then(function (item) { c.item = item; }));
					return;
				}
				if (saved.has(key)) c.item = saved.get(key);
			}
			if (c.item) return;
			if (c.rec) library.push(c);
			else if (c.pmid) fresh.push(c);
			else if (c.uri) external.push(c);
		});
		const results = await Promise.allSettled(pending.concat([
			saveNew(fresh, to), records(library), documentItems(external),
		]));
		// A save can still be in flight when an unrelated lookup fails.
		// Finish every pending operation before offering a retry.
		for (const r of results) if (r.status === 'rejected') throw r.reason;
		const missing = entries.filter(function (c) { return !c.item; });
		if (missing.length) throw new Error('Not found in your libraries: ' + missing.map(function (c) { return c.title; }).join('; '));
	}

	async function saveNew(fresh, to) {
		if (!fresh.length) return;
		if (!to) throw new Error('Choose a writable library to save this paper.');
		const added = await bridge.ask('addPubMed', { pmids: fresh.map(function (c) { return c.pmid; }), library: to.library, collection: to.collection }, 45000);
		fresh.forEach(function (c) {
			const a = added.find(function (x) { return x.pmid === c.pmid; });
			if (a && a.uri && a.csl) {
				c.rec = a.id;
				c.item = { id: a.id, uri: a.uri, csl: a.csl };
				saved.set(destination(c.pmid, to), c.item);
			}
		});
		updateSaves();
		browse.reload();
	}

	async function records(group) {
		if (!group.length) return;
		const got = await bridge.ask('resolveIds', { ids: group.map(function (c) { return c.rec; }) });
		group.forEach(function (c) { const r = got[String(c.rec)]; if (r) c.item = { id: r.id, uri: r.uri, csl: r.csl }; });
	}

	async function documentItems(group, signal) {
		if (!group.length) return;
		const got = await bridge.request('resolve', { uris: group.map(function (c) { return c.uri; }) }, { signal: signal });
		group.forEach(function (c) {
			const r = got[c.uri];
			c.item = r ? { id: r.id, uri: r.uri, csl: r.csl } : { id: c.cid || c.uri, uri: c.uri, csl: c.csl || { title: c.title } };
		});
	}

	function asItems(entries) {
		return entries.map(function (c) {
			return { item: c.item, source: c.source, label: c.label, locator: (c.locator || '').trim(), prefix: c.prefix || '', suffix: c.suffix || '', suppressAuthor: !!c.suppressAuthor };
		});
	}

	// Keep each insert or edit locked until the editor reports an
	// outcome, including the time taken to write and format the fields.
	// Keep the picked works and their page numbers on a failed lookup.
	let writing = false;
	let submitter = null;
	function endWrite() {
		if (!writing) return;
		writing = false;
		if (submitter) submitter.disabled = false;
		submitter = null;
		el('view-cite').inert = false;
		el('view-cite').removeAttribute('aria-busy');
		status('');
	}

	async function write(entries, edit, button) {
		if (writing || !entries.length) return;
		writing = true;
		problem('');
		submitter = button;
		button.disabled = true;
		el('view-cite').inert = true;
		el('view-cite').setAttribute('aria-busy', 'true');
		status(edit ? 'Saving citation…' : 'Inserting citation…', true);
		try {
			await complete(entries);
			if (edit) send('onEdit', { id: edit.id, items: asItems(entries) });
			else send('onInsert', asItems(entries));
		} catch (e) {
			endWrite();
			problem(e.message);
		}
	}

	function commit() {
		write(cluster, editing, el('insert'));
	}

	function citeNow(e, b) {
		if (editing || cluster.length) return;
		write([e], null, b);
	}

	// Use the document's copy immediately. Look up the current library
	// records together and keep the original for works held elsewhere.
	// Once the person has moved to another citation, a late reply has
	// no effect on the new group.
	let opening;
	async function startEdit(current) {
		if (writing) return;
		if (opening) {
			opening.abort();
			opening = null;
			status('');
		}
		problem('');
		editing = current;
		cluster = current ? current.items.map(function (i, index) {
			return {
				source: { key: i.key, index: index }, label: i.label,
				item: null, key: i.key, uri: i.key, cid: i.id, csl: i.csl, title: i.title,
				sub: [i.author, i.year].filter(Boolean).join(' · '),
				locator: i.locator, prefix: i.prefix, suffix: i.suffix, suppressAuthor: i.suppressAuthor,
			};
		}) : [];
		drawCluster();
		if (!current) {
			problem('Put the cursor in a citation to edit it.');
			return;
		}
		const read = new AbortController();
		opening = read;
		markPicked();
		const items = cluster.slice();
		el('insert').disabled = true;
		status('Reading citation…', true);
		try {
			await documentItems(items, read.signal);
		} catch (e) {
			if (editing === current) problem(e.message);
		} finally {
			if (opening === read) {
				opening = null;
				status('');
				if (editing === current) {
					el('insert').disabled = cluster.length === 0;
					markPicked();
				}
			}
		}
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
		el('search').addEventListener('input', function (e) {
			if (!e.isComposing) finder.run(el('search').value, true);
		});
		browse.init(bridge, { row: row, placeChanged: placeChanged, icon: icon });
		finder.init(bridge, browse, { row: row, saveToPicker: saveToPicker });
		details.init(bridge, browse, { insert: citeNow, pick: pick, picked: picked, save: fileIn });
		el('search-form').addEventListener('submit', function (e) { e.preventDefault(); finder.run(el('search').value); });
		// Escape closes what is over the panel first (the details card, the
		// search menu), and only then the panel (HearthPanel.page).
		window.addEventListener('keydown', function (e) {
			if (e.key !== 'Escape' || e.isComposing) return;
			if (details.isOpen()) { e.preventDefault(); e.stopPropagation(); details.close(); return; }
			if (finder.usedEscape()) { e.preventDefault(); e.stopPropagation(); }
		}, true);
		el('insert').addEventListener('click', commit);
		el('cancel').addEventListener('click', function () {
			if (opening) {
				opening.abort();
				opening = null;
				status('');
			}
			cluster = [];
			editing = null;
			drawCluster();
		});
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
	window.Asc.plugin.attachEvent('onProblem', problem);
	window.Asc.plugin.attachEvent('onWriteFailed', function (text) { endWrite(); problem(text); });
	window.Asc.plugin.attachEvent('onUnformatted', function (text) {
		endWrite();
		cluster = [];
		editing = null;
		drawCluster();
		problem('Citation saved. Use Citations → Refresh to finish formatting. ' + text);
	});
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
		if (what === 'inserted' || what === 'edited') {
			endWrite();
			giveBack();
		}
		if (what === 'refreshed' || what === 'current' || what === 'styled') problem('');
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
