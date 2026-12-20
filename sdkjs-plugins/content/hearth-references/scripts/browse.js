// SPDX-FileCopyrightText: 2026 Hearth contributors
// SPDX-License-Identifier: AGPL-3.0-only
//
// Browsing on the Cite tab, as Hearth's References screen and Zotero's
// citation dialog do: every library the person can read (their own and
// their teams'), each with All items, Unfiled and its collection tree,
// and above them the works this document already cites. A click on a
// place lists its records, a page at a time; each row has Insert (cite it
// now) and Add (combine works in one citation).
//
// The tree comes from Hearth once per panel (op "tree"); a place's rows
// come by page (op "items", 50 at a time) so opening the panel does not
// fetch the entire library. The panel asks for citation data (by id, or by
// the item URI for the document's own citations) only when it cites.
(function (window, document) {
	'use strict';

	const PAGE = 50;
	const el = function (id) { return document.getElementById(id); };

	let bridge = null;
	let hooks = null;      // { row, placeChanged, icon }
	let libs = null;       // the tree: [{ id, name, team, can, items, collections: [{ id, parent, name, items }] }]
	let docItems = [];     // the document's cited works: [{ key (URI), title, author, year }]
	let place = null;      // { kind: 'doc' | 'all' | 'unfiled' | 'collection', library, collection, name }
	let open = {};         // which libraries and collections are opened in the tree, by 'l5' / 'c11'
	// Either the library tree or the document can arrive first. Only the
	// initial snapshot may choose a place, and never after a user action.
	let initialDocument = true;
	let listSeq = 0;
	let pageRequest = null;
	let treeSeq = 0;
	let loading = false;

	function node(tag, cls, text) {
		const n = document.createElement(tag);
		if (cls) n.className = cls;
		if (text !== undefined) n.textContent = text;
		return n;
	}

	// entryOfRow is a library row as the panel picks it: keyed by the
	// record's id, so a work found by search and by browsing is one.
	function entryOfRow(r) {
		return { item: null, rec: r.id, library: place ? place.library : 0, key: 'rec:' + r.id, title: r.title,
			sub: [r.authors, r.year || ''].filter(Boolean).join(' · '), journal: r.container || '' };
	}

	// entryOfCited is a work the document cites, picked by its item URI
	// (it may be a Zotero library's, which Hearth cannot resolve: then the
	// citation's own data is used).
	function entryOfCited(i) {
		return { item: null, uri: i.key, cid: i.id, csl: i.csl, key: i.key, title: i.title, sub: [i.author, i.year].filter(Boolean).join(' · '), source: 'In this document' };
	}

	// --- The tree ---------------------------------------------------------

	// load reads the libraries and their collections once, and picks the
	// first place: the document's citations when it has any, else the
	// person's own library.
	async function load(refresh) {
		if (!refresh && (libs || loading)) return;
		const seq = ++treeSeq;
		loading = true;
		const box = el('places');
		if (!libs) box.replaceChildren(node('p', 'muted loading', 'Loading your libraries…'));
		try {
			const next = await bridge.ask('tree', {});
			if (seq !== treeSeq) return;
			libs = next;
		} catch (e) {
			if (seq !== treeSeq) return;
			const retry = node('button', 'retry', 'Try again');
			retry.type = 'button';
			retry.addEventListener('click', function () { load(refresh); });
			box.replaceChildren(node('p', 'error', e.message), retry);
			return;
		} finally {
			if (seq === treeSeq) loading = false;
		}
		libs.forEach(function (l, i) { if (!(('l' + l.id) in open)) open['l' + l.id] = i === 0; });
		if (!place) place = docItems.length ? docPlace() : libs.length ? allPlace(libs[0]) : null;
		drawTree();
		// Updating a count is not a change of place. Keep the search, its
		// results, focus and chosen Save to destination after a save.
		if (!el('browse').hidden) list();
		if (!refresh) hooks.placeChanged();
	}

	function docPlace() { return { kind: 'doc', name: 'In this document' }; }
	function allPlace(l) { return { kind: 'all', library: l.id, name: l.name }; }

	function same(a, b) {
		return !!a && !!b && a.kind === b.kind && a.library === b.library && a.collection === b.collection;
	}

	// placeRow is one clickable line of the tree.
	function placeRow(p, label, count, depth, toggle) {
		const li = node('li', 'place' + (same(p, place) ? ' current' : ''));
		li.style.paddingLeft = (Math.min(depth, 4) * 11) + 'px';
		li.dataset.kind = p.kind;
		const caret = node('button', 'caret', toggle ? (toggle.opened ? '▾' : '▸') : '');
		caret.type = 'button';
		if (toggle) caret.setAttribute('aria-expanded', String(!!toggle.opened));
		if (toggle) {
			caret.setAttribute('aria-label', (toggle.opened ? 'Close ' : 'Open ') + label);
			caret.addEventListener('click', function (e) { e.stopPropagation(); open[toggle.key] = !toggle.opened; drawTree(); });
		} else caret.disabled = true;
		li.appendChild(caret);
		const b = node('button', 'place-name');
		b.type = 'button';
		b.title = label;
		b.appendChild(hooks.icon(p.kind === 'all' ? 'library' : p.kind === 'collection' ? 'folder' : 'paper'));
		b.appendChild(node('span', 'label', label));
		if (count !== undefined && count !== null) b.appendChild(node('span', 'count', String(count)));
		if (same(p, place)) b.setAttribute('aria-current', 'true');
		b.addEventListener('click', function () { select(p); });
		li.appendChild(b);
		return li;
	}

	function drawTree() {
		const box = el('places');
		box.textContent = '';
		const ul = node('ul', 'tree');
		if (docItems.length) ul.appendChild(placeRow(docPlace(), 'In this document', distinctCited().length, 0));
		(libs || []).forEach(function (l) {
			const lk = 'l' + l.id;
			const head = placeRow(allPlace(l), l.name, l.items, 0, { key: lk, opened: !!open[lk] });
			head.classList.add('library');
			if (l.team) head.querySelector('.place-name').appendChild(node('span', 'shared', l.can === 'read' ? 'Shared, read only' : 'Shared'));
			ul.appendChild(head);
			if (!open[lk]) return;
			ul.appendChild(placeRow({ kind: 'unfiled', library: l.id, name: 'Unfiled' }, 'Unfiled', null, 1));
			const kids = {};
			l.collections.forEach(function (c) { (kids[c.parent] = kids[c.parent] || []).push(c); });
			const walk = function (parent, depth) {
				(kids[parent] || []).forEach(function (c) {
					const ck = 'c' + c.id;
					ul.appendChild(placeRow({ kind: 'collection', library: l.id, collection: c.id, name: c.name }, c.name, c.items, depth,
						kids[c.id] ? { key: ck, opened: !!open[ck] } : null));
					if (kids[c.id] && open[ck]) walk(c.id, depth + 1);
				});
			};
			walk(0, 1);
		});
		box.appendChild(ul);
	}

	function select(p) {
		initialDocument = false;
		place = p;
		drawTree();
		list();
		if (hooks.placeChanged) hooks.placeChanged();
	}

	// --- A place's records ------------------------------------------------

	// distinctCited is the document's cited works, each once, the last
	// cited first.
	function distinctCited() {
		const seen = new Set();
		const out = [];
		for (let i = docItems.length - 1; i >= 0; i--) {
			if (seen.has(docItems[i].key)) continue;
			seen.add(docItems[i].key);
			out.push(docItems[i]);
		}
		return out;
	}

	// Abandon only pending reads. A save is never cancelled as a
	// side effect of moving to another collection or typing again.
	function stop() {
		listSeq++;
		if (pageRequest) pageRequest.abort();
		pageRequest = null;
	}

	// list draws the current place's first page.
	function list() {
		stop();
		const seq = listSeq;
		const box = el('listing');
		box.textContent = '';
		if (!place) {
			box.appendChild(node('p', 'muted', 'No library'));
			return;
		}
		box.appendChild(node('h2', '', place.name));
		const ul = node('ul', 'list');
		box.appendChild(ul);
		if (place.kind === 'doc') {
			distinctCited().forEach(function (i) { ul.appendChild(hooks.row(entryOfCited(i))); });
			return;
		}
		more(seq, ul, 0);
	}

	// more adds the page from offset to ul, and a Show more button when
	// there are rows after it. q: words to search the place with ('' for
	// all its rows); quick: in titles, creators and years only; counted:
	// told the number of matches and each page of rows as it arrives.
	async function more(seq, ul, offset, q, quick, counted) {
		const loading = node('li', 'muted loading', 'Loading…');
		ul.appendChild(loading);
		let page;
		try {
			pageRequest = new AbortController();
			page = await bridge.request('items', scopeArgs({ q: q || '', quick: !!quick, offset: offset, limit: PAGE }), { signal: pageRequest.signal });
		} catch (e) {
			loading.remove();
			if (seq === listSeq) ul.appendChild(node('li', 'error', e.message));
			return;
		}
		loading.remove();
		if (seq !== listSeq) return;
		if (counted) counted(page.total, page.items);
		if (!page.total) ul.appendChild(node('li', 'muted empty', q ? 'No matches' : 'No references here'));
		page.items.forEach(function (r) { ul.appendChild(hooks.row(entryOfRow(r))); });
		const next = offset + page.items.length;
		if (next < page.total) {
			const li = node('li', 'more-row');
			const b = node('button', '', 'Show more (' + (page.total - next) + ')');
			b.type = 'button';
			b.addEventListener('click', function () { li.remove(); more(seq, ul, next, q, quick, counted); });
			li.appendChild(b);
			ul.appendChild(li);
		}
	}

	// scopeArgs is the items request for the current place.
	function scopeArgs(extra) {
		const a = { library: place.library };
		if (place.kind === 'collection') a.collection = place.collection;
		if (place.kind === 'unfiled') a.unfiled = true;
		return Object.assign(a, extra);
	}

	// searchHere lists the current place's records matching q into ul,
	// paged like browsing (quick and counted as in more); it says whether
	// the place can be searched so (the document's citations cannot: the
	// caller searches every library).
	function searchHere(ul, q, quick, counted) {
		if (!place || place.kind === 'doc') return false;
		more(++listSeq, ul, 0, q, quick, counted);
		return true;
	}

	// canEdit says whether the person may add to library id.
	function canEdit(id) {
		const l = (libs || []).find(function (x) { return x.id === id; });
		return !!l && l.can !== 'read';
	}

	window.HearthRefs = window.HearthRefs || {};
	window.HearthRefs.browse = {
		// init takes the bridge and the panel's hooks: row(entry) draws a
		// record's line; placeChanged() is told when the place changes.
		init: function (b, h) { bridge = b; hooks = h; },
		load: load,
		// setDocument takes the document's citations (onDocument).
		setDocument: function (citations) {
			docItems = [];
			citations.forEach(function (c) { (c.items || []).forEach(function (i) { docItems.push(i); }); });
			const first = initialDocument;
			initialDocument = false;
			if (!libs) return;
			let changed = false;
			if (first && docItems.length && !el('search').value && !el('browse').hidden) {
				place = docPlace();
				changed = true;
			} else if (place && place.kind === 'doc' && !docItems.length) {
				place = libs.length ? allPlace(libs[0]) : null;
				changed = true;
			}
			drawTree();
			if (!el('browse').hidden && (changed || (place && place.kind === 'doc'))) list();
			if (changed) hooks.placeChanged();
		},
		// place is where the person is: its name and whether it is a place
		// in a library (searchable on its own).
		place: function () { return place ? { name: place.name, library: place.library || 0, searchable: place.kind !== 'doc' } : null; },
		searchHere: searchHere,
		canEdit: canEdit,
		// stop drops a list still loading (a search took over).
		stop: stop,
		redraw: list,
		// saveTarget is where a paper from PubMed is saved: the library
		// (and collection) being browsed when the person may edit there;
		// null for the person's own library.
		saveTarget: function () {
			if (!place || place.kind === 'doc') return null;
			const l = (libs || []).find(function (x) { return x.id === place.library; });
			if (!l || l.can === 'read') return null;
			return { library: l.id, collection: place.kind === 'collection' ? place.collection : 0, name: place.kind === 'collection' ? place.name : l.name };
		},
		// targets are the places a paper can be saved to: every library the
		// person may edit (only library only, when given) and each of its
		// collections, as paths of names.
		targets: function (only) {
			const out = [];
			(libs || []).forEach(function (l) {
				if (l.can === 'read' || (only && l.id !== only)) return;
				out.push({ library: l.id, collection: 0, name: l.name, label: l.name });
				const byId = {};
				l.collections.forEach(function (c) { byId[c.id] = c; });
				const path = function (c) { return (c.parent && byId[c.parent] ? path(byId[c.parent]) + ' / ' : '') + c.name; };
				l.collections.map(function (c) { return { library: l.id, collection: c.id, name: c.name, label: l.name + ' / ' + path(c) }; })
					.sort(function (a, b) { return a.label.localeCompare(b.label); })
					.forEach(function (t) { out.push(t); });
			});
			return out;
		},
		// reload reads the tree again (its counts changed after a save) and
		// lists the place again, keeping what is opened.
		reload: function () { return load(true); },
	};
})(window, document);
