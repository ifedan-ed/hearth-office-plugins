// SPDX-FileCopyrightText: 2026 Hearth contributors
// SPDX-License-Identifier: AGPL-3.0-only
//
// Searching on the Cite tab, as Zotero's search box: the box says what it
// searches ("Search Handheld echo SR", "Search all libraries"), and the
// menu beside it chooses where (the place being browsed or every
// library), which fields (Title, Creator, Year, or All Fields) and
// whether PubMed is searched too. Results come in two groups, the
// library's first ("In your library"), then PubMed's, a paper in both
// shown once (as the library's).
//
// The fields and PubMed choices are kept in the panel's storage, so the
// next document starts as the last one was left; where starts at the
// place being browsed each time a place is picked, as in Zotero.
(function (window, document) {
	'use strict';

	const el = function (id) { return document.getElementById(id); };
	const KEPT = 'hearth-references-search';

	let bridge = null;
	let browse = null;
	let hooks = null;      // { row(entry), saveToPicker() }
	let seq = 0;
	let searching = false;
	const opt = { where: 'place', fields: 'quick', pubmed: true };

	function node(tag, cls, text) {
		const n = document.createElement(tag);
		if (cls) n.className = cls;
		if (text !== undefined) n.textContent = text;
		return n;
	}

	// keep and restore the choices that outlive a panel.
	function restore() {
		try {
			const k = JSON.parse(window.localStorage.getItem(KEPT) || '{}');
			if (k.fields === 'quick' || k.fields === 'all') opt.fields = k.fields;
			if (typeof k.pubmed === 'boolean') opt.pubmed = k.pubmed;
		} catch (e) { /* no storage in this frame: the defaults */ }
	}
	function keep() {
		try { window.localStorage.setItem(KEPT, JSON.stringify({ fields: opt.fields, pubmed: opt.pubmed })); } catch (e) { /* not kept */ }
	}

	// here says whether a search looks in the place being browsed (not
	// every library): asked for, and the place is one a search can narrow
	// to (the document's own works are not).
	function here() {
		const p = browse.place();
		return opt.where === 'place' && !!p && p.searchable;
	}

	// label is what the box says it searches.
	function label() {
		const p = browse.place();
		return here() ? 'Search ' + p.name : 'Search all libraries';
	}

	// drawBox puts the label in the box and the choices in the menu.
	function drawBox() {
		const words = label();
		el('search').placeholder = words;
		el('search').setAttribute('aria-label', words);
		const p = browse.place();
		const narrow = !!p && p.searchable;
		const placeItem = document.querySelector('#scope-menu [data-where=place]');
		placeItem.hidden = !narrow;
		el('scope-place').textContent = narrow ? p.name : '';
		document.querySelectorAll('#scope-menu [data-where]').forEach(function (b) {
			b.setAttribute('aria-checked', String(b.dataset.where === (here() ? 'place' : 'all')));
		});
		document.querySelectorAll('#scope-menu [data-fields]').forEach(function (b) {
			b.setAttribute('aria-checked', String(b.dataset.fields === opt.fields));
		});
		document.querySelector('#scope-menu [data-pubmed]').setAttribute('aria-checked', String(opt.pubmed));
	}

	// --- The menu ---------------------------------------------------------

	function menuOpen() { return !el('scope-menu').hidden; }

	function openMenu() {
		drawBox();
		el('scope-menu').hidden = false;
		el('scope-button').setAttribute('aria-expanded', 'true');
		const first = el('scope-menu').querySelector('[aria-checked=true]:not([hidden])') || el('scope-menu').querySelector('button:not([hidden])');
		if (first) first.focus();
	}

	function closeMenu(back) {
		if (!menuOpen()) return;
		el('scope-menu').hidden = true;
		el('scope-button').setAttribute('aria-expanded', 'false');
		if (back) el('scope-button').focus();
	}

	// choose applies a menu item and searches again with it.
	function choose(b) {
		if (b.dataset.where) opt.where = b.dataset.where;
		if (b.dataset.fields) opt.fields = b.dataset.fields;
		if (b.dataset.pubmed) opt.pubmed = !opt.pubmed;
		keep();
		drawBox();
		// A radio choice closes the menu; PubMed's tick leaves it open, as
		// a tick list does.
		if (!b.dataset.pubmed) closeMenu(true);
		if (el('search').value.trim()) run(el('search').value);
	}

	function wireMenu() {
		el('scope-button').addEventListener('click', function () { if (menuOpen()) closeMenu(true); else openMenu(); });
		el('scope-menu').addEventListener('click', function (e) {
			const b = e.target.closest('button');
			if (b) choose(b);
		});
		// Arrow keys move through the items; Escape closes the menu only
		// (the panel's own Escape is told the key was used).
		el('scope-menu').addEventListener('keydown', function (e) {
			const items = Array.from(el('scope-menu').querySelectorAll('button:not([hidden])'));
			const at = items.indexOf(document.activeElement);
			if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				e.preventDefault();
				items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
			} else if (e.key === 'Escape') {
				e.preventDefault();
				closeMenu(true);
			} else if (e.key === 'Tab') {
				closeMenu(false);
			}
		});
		// A press anywhere else closes it.
		document.addEventListener('pointerdown', function (e) {
			if (menuOpen() && !e.target.closest('#scope-menu, #scope-button')) closeMenu(false);
		});
	}

	// --- Searching --------------------------------------------------------

	function pmAuthors(p) {
		return (p.authors || []).slice(0, 3).join(', ') + ((p.authors || []).length > 3 ? ' et al.' : '');
	}

	// group is a results group: its heading (with the count once known)
	// and its list.
	function group(title) {
		const sec = node('section', 'group');
		const head = node('div', 'group-head');
		const h = node('h2', '', title);
		const n = node('span', 'count');
		head.appendChild(h);
		head.appendChild(n);
		sec.appendChild(head);
		const ul = node('ul', 'list');
		sec.appendChild(ul);
		return { sec: sec, head: head, list: ul, count: function (k) { n.textContent = String(k); } };
	}

	// run shows, for words q, the library's records and then PubMed's
	// papers; with no words, the libraries and the place's records come
	// back.
	async function run(q) {
		const mine = ++seq;
		const box = el('results');
		box.textContent = '';
		const want = !!q.trim();
		drawBox();
		el('browse').hidden = want;
		box.hidden = !want;
		if (!want) {
			if (searching) browse.redraw();
			searching = false;
			return;
		}
		searching = true;
		browse.stop();
		const quick = opt.fields === 'quick';
		const lib = group('In your library');
		box.appendChild(lib.sec);
		let pm = null;
		if (opt.pubmed) {
			pm = group('PubMed');
			pm.sec.insertBefore(hooks.saveToPicker(), pm.list);
			pm.list.appendChild(node('li', 'muted', 'Searching…'));
			box.appendChild(pm.sec);
		}
		const seen = new Set();
		if (here()) {
			browse.searchHere(lib.list, q, quick, lib.count);
		} else {
			try {
				const found = await bridge.ask('search', { q: q, quick: quick });
				if (mine !== seq) return;
				lib.count(found.length);
				if (!found.length) lib.list.appendChild(node('li', 'muted empty', 'No matches'));
				found.forEach(function (r) {
					if (r.pmid) seen.add('pmid:' + r.pmid);
					if (r.doi) seen.add('doi:' + r.doi.toLowerCase());
					lib.list.appendChild(hooks.row({ item: { id: r.id, uri: r.uri, csl: r.csl }, rec: r.id, library: r.library, key: 'rec:' + r.id,
						title: r.title, sub: [r.authors, r.year].filter(Boolean).join(' · '), journal: r.container || '' }));
				});
			} catch (e) {
				if (mine === seq) lib.list.appendChild(node('li', 'error', e.message));
			}
		}
		if (!pm) return;
		try {
			const got = await bridge.ask('pubmed', { q: q }, 45000);
			if (mine !== seq) return;
			pm.list.textContent = '';
			const shown = got.papers.filter(function (x) { return !seen.has('pmid:' + x.pmid) && !(x.doi && seen.has('doi:' + x.doi.toLowerCase())); });
			pm.count(shown.length);
			if (!shown.length) pm.list.appendChild(node('li', 'muted empty', 'No other papers in PubMed'));
			shown.forEach(function (x) {
				const inLib = x.records && x.records.length;
				pm.list.appendChild(hooks.row({ item: null, pmid: x.pmid, rec: inLib ? x.records[0] : 0, key: inLib ? 'rec:' + x.records[0] : 'pmid:' + x.pmid,
					title: x.title, sub: [pmAuthors(x), x.year].filter(Boolean).join(' · '), journal: x.journal, paper: x,
					source: inLib ? 'In your library' : '' }));
			});
		} catch (e) {
			if (mine !== seq) return;
			pm.list.textContent = '';
			pm.list.appendChild(node('li', 'error', e.message));
		}
	}

	window.HearthRefs = window.HearthRefs || {};
	window.HearthRefs.search = {
		// init takes the bridge, the browsing and the panel's hooks:
		// row(entry) draws a work's line, saveToPicker() PubMed's Save to.
		init: function (b, br, h) {
			bridge = b; browse = br; hooks = h;
			restore();
			wireMenu();
			drawBox();
		},
		run: run,
		// placeChanged: a place just picked is where the next search looks,
		// as in Zotero; a search showing is run again there.
		placeChanged: function () {
			opt.where = 'place';
			drawBox();
			if (el('search').value.trim()) run(el('search').value);
		},
		// usedEscape closes the menu when it is open and says so (the
		// panel's Escape then leaves the panel open).
		usedEscape: function () {
			if (!menuOpen()) return false;
			closeMenu(true);
			return true;
		},
	};
})(window, document);
