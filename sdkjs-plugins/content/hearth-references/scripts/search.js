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
		n.setAttribute('aria-live', 'polite');
		head.appendChild(h);
		head.appendChild(n);
		sec.appendChild(head);
		const ul = node('ul', 'list');
		sec.appendChild(ul);
		return { sec: sec, head: head, list: ul, count: function (k) { n.textContent = String(k); } };
	}

	let libraryTimer, pubmedTimer, active;

	// Each keystroke retires both answers immediately. Show the library
	// promptly; give a person still typing the usual pause before asking
	// PubMed. Enter and explicit menu changes start both searches at once.
	function run(q, typing) {
		clearTimeout(libraryTimer);
		clearTimeout(pubmedTimer);
		if (active) active.abort();
		const mine = ++seq;
		const box = el('results');
		const want = !!q.trim();
		drawBox();
		el('browse').hidden = want;
		box.hidden = !want;
		box.replaceChildren();
		if (!want) {
			if (searching) browse.redraw();
			searching = false;
			return;
		}
		searching = true;
		browse.stop();
		active = new AbortController();
		const signal = active.signal;
		el('cite-scroll').scrollTop = 0;
		const quick = opt.fields === 'quick';
		const lib = group('In your library');
		const pending = node('li', 'muted loading', 'Searching…');
		lib.list.appendChild(pending);
		box.appendChild(lib.sec);
		const pm = opt.pubmed ? group('PubMed') : null;
		const seen = new Set();
		let papers = null;
		function received(total, rows) {
			if (mine !== seq) return;
			lib.count(total);
			for (const r of rows) {
				if (r.pmid) seen.add('pmid:' + r.pmid);
				if (r.doi) seen.add('doi:' + r.doi.toLowerCase());
			}
			if (papers) reconcile(pm, papers, seen);
		}
		libraryTimer = setTimeout(async function () {
			if (mine !== seq) return;
			if (here()) {
				pending.remove();
				browse.searchHere(lib.list, q, quick, received);
				return;
			}
			try {
				const found = await bridge.request('search', { q: q, quick: quick }, { signal: signal });
				if (mine !== seq) return;
				received(found.length, found);
				if (!found.length) lib.list.appendChild(node('li', 'muted empty', 'No matches'));
				found.forEach(function (r) {
					lib.list.appendChild(hooks.row({ item: { id: r.id, uri: r.uri, csl: r.csl }, rec: r.id, library: r.library, key: 'rec:' + r.id,
						title: r.title, sub: [r.authors, r.year].filter(Boolean).join(' · '), journal: r.container || '' }));
				});
			} catch (e) {
				if (mine === seq) lib.list.appendChild(node('li', 'error', e.message));
			} finally {
				pending.remove();
			}
		}, typing ? 120 : 0);
		if (!pm) return;
		pm.list.appendChild(node('li', 'muted loading', 'Searching…'));
		box.appendChild(pm.sec);
		pubmedTimer = setTimeout(async function () {
			try {
				const got = await bridge.request('pubmed', { q: q }, { signal: signal, timeoutMs: 45000 });
				if (mine !== seq) return;
				pm.list.replaceChildren();
				papers = got.papers.map(function (x) {
					const rec = x.records && x.records[0];
					const row = hooks.row({ item: null, pmid: x.pmid, rec: rec || 0, key: rec ? 'rec:' + rec : 'pmid:' + x.pmid,
						title: x.title, sub: [pmAuthors(x), x.year].filter(Boolean).join(' · '), journal: x.journal, paper: x,
						source: rec ? 'In your library' : '' });
					pm.list.appendChild(row);
					return { paper: x, row: row };
				});
				reconcile(pm, papers, seen);
			} catch (e) {
				if (mine === seq) pm.list.replaceChildren(node('li', 'error', e.message));
			}
		}, typing ? 300 : 0);
	}

	// Either source can finish first. Suppress papers in the library
	// results without redrawing the rest or removing a row in use.
	function reconcile(pm, papers, seen) {
		for (const entry of papers) {
			const x = entry.paper;
			const duplicate = seen.has('pmid:' + x.pmid) || (x.doi && seen.has('doi:' + x.doi.toLowerCase()));
			if (duplicate && !entry.row.matches('.added, :focus-within') && !entry.row.querySelector('.saved, [aria-busy=true], .insert-now:disabled')) entry.row.remove();
		}
		const n = papers.filter(function (p) { return p.row.isConnected; }).length;
		pm.count(n);
		if (!n) {
			if (pm.picker) pm.picker.remove();
			pm.list.replaceChildren(node('li', 'muted empty', 'No other papers in PubMed'));
		} else if (!pm.picker) {
			pm.picker = hooks.saveToPicker();
			pm.sec.insertBefore(pm.picker, pm.list);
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
