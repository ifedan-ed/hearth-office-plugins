// SPDX-FileCopyrightText: 2026 Hearth contributors
// SPDX-License-Identifier: AGPL-3.0-only
//
// A work's details, in a card over the panel: opened from a work's title
// in any list, closed by its ✕, Escape or a press outside it. It shows the
// whole title, every author, the journal with its volume and pages, the
// DOI and PMID as links, and the abstract, with the work's three actions:
// Insert, Add to citation, Save to collection.
//
// Why a card and not the abstract opened under the row: the panel is
// narrow, and an abstract of 300 words pushed the list out of sight; the
// card is read in one place and gone with one press. It fills the panel
// when the panel is small (a phone's sheet), so it never needs more room
// than there is.
//
// The data comes as it is needed: a library record's from Hearth (op
// "record"), a PubMed paper's from its search result and its abstract
// (op "abstracts"); a work only the document holds shows the document's
// own record.
(function (window, document) {
	'use strict';

	const el = function (id) { return document.getElementById(id); };

	let bridge = null;
	let browse = null;
	let hooks = null;      // { insert(e, b), pick(e), picked(e), save(e, target, done) }
	let current = null;    // the entry shown
	let data = null;       // its details as shown (a record's carry its collections)
	let opener = null;     // what had the focus, to give it back
	let seq = 0;
	const abstracts = {};  // PubMed abstracts read so far, by PMID

	function node(tag, cls, text) {
		const n = document.createElement(tag);
		if (cls) n.className = cls;
		if (text !== undefined) n.textContent = text;
		return n;
	}

	function isOpen() { return !el('details').hidden; }

	// link is an outside link opened in a new tab (never in the panel).
	function link(text, href) {
		const a = node('a', '', text);
		a.href = href;
		a.target = '_blank';
		a.rel = 'noopener noreferrer';
		return a;
	}

	// where is the journal line: journal, year; volume(issue):pages.
	function where(d) {
		let v = d.volume || '';
		if (d.issue) v += '(' + d.issue + ')';
		if (d.pages) v += (v ? ':' : '') + d.pages;
		return [d.journal, d.year || '', v].filter(Boolean).join(' · ');
	}

	// fromPaper is a PubMed search result as the card shows it.
	function fromPaper(p) {
		return { title: p.title, authors: p.authors || [], journal: p.journal || '', year: p.year || 0, volume: p.volume || '', issue: p.issue || '',
			pages: p.pages || '', doi: p.doi || '', pmid: p.pmid, abstract: null };
	}

	// fromCSL is a document's own record as the card shows it.
	function fromCSL(c, e) {
		c = c || {};
		const names = (c.author && c.author.length ? c.author : c.editor || []).map(function (n) {
			return n.literal || [n.given, n.family].filter(Boolean).join(' ');
		}).filter(Boolean);
		const y = c.issued && c.issued['date-parts'] && c.issued['date-parts'][0] && c.issued['date-parts'][0][0];
		return { title: c.title || e.title || '', authors: names, journal: c['container-title'] || '', year: Number(y) || 0, volume: c.volume || '',
			issue: c.issue || '', pages: c.page || '', doi: c.DOI || '', pmid: c.PMID || '', abstract: c.abstract || '' };
	}

	// draw fills the card from d (abstract null: still being read).
	function draw(d) {
		el('details-title').textContent = d.title || '(no title)';
		const au = el('details-authors');
		au.textContent = d.authors.length ? d.authors.join(', ') : '';
		au.hidden = !d.authors.length;
		el('details-where').textContent = where(d);
		el('details-where').hidden = !where(d);
		const ids = el('details-ids');
		ids.textContent = '';
		if (d.doi) ids.appendChild(link('DOI ' + d.doi, 'https://doi.org/' + encodeURI(d.doi)));
		if (d.pmid) ids.appendChild(link('PMID ' + d.pmid, 'https://pubmed.ncbi.nlm.nih.gov/' + encodeURIComponent(d.pmid) + '/'));
		ids.hidden = !ids.childNodes.length;
		const ab = el('details-abstract');
		ab.textContent = '';
		if (d.abstract === null) ab.appendChild(node('p', 'muted', 'Loading…'));
		else if (d.abstract) d.abstract.split(/\n+/).forEach(function (t) { ab.appendChild(node('p', '', t)); });
		else ab.appendChild(node('p', 'muted', 'No abstract'));
	}

	// drawActs sets the buttons for the entry: Add to citation shows
	// whether the work is in the citation being made; Save to collection
	// lists where the work can go.
	function updatePicked() {
		if (!current) return;
		const inIt = hooks.picked(current);
		el('details-add').textContent = inIt ? 'Remove from citation' : 'Add to citation';
		el('details-add').setAttribute('aria-pressed', String(inIt));
	}

	function drawActs(e, d) {
		updatePicked();
		el('details-insert').hidden = document.body.classList.contains('grouping');
		const sel = el('details-save');
		sel.textContent = '';
		// A library record goes into its own library's collections; a
		// PubMed paper anywhere the person may add to; a work only the
		// document holds, nowhere (it has no record to file).
		const targets = e.rec && !e.pmid
			? (browse.canEdit(e.library || (d && d.library)) ? browse.targets(e.library || (d && d.library)).filter(function (t) { return t.collection; }) : [])
			: e.pmid ? browse.targets() : [];
		const head = node('option', '', 'Save to collection');
		head.value = '';
		head.disabled = true;
		head.selected = true;
		sel.appendChild(head);
		const filed = new Set((d && d.collections) || []);
		targets.forEach(function (t, i) {
			const o = node('option', '', t.label + (filed.has(t.collection) ? ' ✓' : ''));
			o.value = String(i);
			sel.appendChild(o);
		});
		sel.hidden = !targets.length;
		sel.onchange = function () {
			const t = targets[Number(sel.value)];
			if (!t) return;
			sel.disabled = true;
			hooks.save(current, t, function (ok) {
				sel.disabled = false;
				if (ok && d) { d.collections = (d.collections || []).concat([t.collection]); }
				if (current === e) drawActs(e, d);
			});
		};
	}

	// open shows entry e's details; from is the element pressed.
	async function open(e, from) {
		const mine = ++seq;
		current = e;
		opener = from || document.activeElement;
		el('details-source').textContent = e.pmid && !e.rec ? 'PubMed' : e.source || (e.rec ? 'In your library' : '');
		let d;
		if (e.paper) d = fromPaper(e.paper);
		else if (!e.rec) d = fromCSL(e.csl, e);
		else d = { title: e.title, authors: [], journal: e.journal || '', year: 0, doi: '', pmid: '', abstract: null };
		data = null;
		draw(d);
		drawActs(e, null);
		el('details-scrim').hidden = false;
		el('details').hidden = false;
		el('details-title').focus();
		try {
			if (e.rec) {
				const r = await bridge.ask('record', { id: e.rec });
				if (mine !== seq) return;
				d = data = r;
				draw(d);
				drawActs(e, d);
			} else if (e.pmid) {
				if (!(e.pmid in abstracts)) {
					const got = await bridge.ask('abstracts', { pmids: [e.pmid] });
					abstracts[e.pmid] = got[e.pmid] || '';
				}
				if (mine !== seq) return;
				d.abstract = abstracts[e.pmid];
				draw(d);
			}
		} catch (err) {
			if (mine !== seq) return;
			el('details-abstract').textContent = '';
			el('details-abstract').appendChild(node('p', 'error', err.message));
		}
	}

	function close() {
		if (!isOpen()) return;
		seq++;
		el('details').hidden = true;
		el('details-scrim').hidden = true;
		current = data = null;
		if (opener && document.contains(opener)) opener.focus();
		opener = null;
	}

	// trap keeps Tab inside the card while it is open.
	function trap(ev) {
		if (ev.key !== 'Tab') return;
		const f = Array.from(el('details').querySelectorAll('button:not([hidden]), select:not([hidden]), a[href], [tabindex="-1"]'))
			.filter(function (n) { return n.offsetParent !== null; });
		if (!f.length) return;
		const first = f[0], last = f[f.length - 1];
		if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
		else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
	}

	window.HearthRefs = window.HearthRefs || {};
	window.HearthRefs.details = {
		// init takes the bridge, the browsing and the panel's hooks.
		init: function (b, br, h) {
			bridge = b; browse = br; hooks = h;
			el('details-close').addEventListener('click', close);
			el('details-scrim').addEventListener('click', close);
			el('details').addEventListener('keydown', trap);
			el('details-insert').addEventListener('click', function () {
				const e = current;
				close();
				hooks.insert(e, el('details-insert'));
			});
			el('details-add').addEventListener('click', function () {
				hooks.pick(current);
				drawActs(current, data);
			});
		},
		updatePicked: updatePicked,
		open: open,
		close: close,
		isOpen: isOpen,
	};
})(window, document);
