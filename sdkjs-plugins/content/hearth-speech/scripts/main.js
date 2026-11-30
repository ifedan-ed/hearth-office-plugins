// SPDX-FileCopyrightText: 2026 Hearth contributors
// SPDX-License-Identifier: AGPL-3.0-only
//
// Speech input: a button on the Home tab that starts and stops Hearth's
// Dictate. The microphone is recorded and the speech recognised on
// Hearth's own page (asked through the shared bridge, channel "speech"),
// with the person's Dictate settings, through LiteLLM on the server, as
// every other microphone in Hearth; this add-in only types the words at
// the cursor, each piece as it is final, joined to the text before it as
// Dictate joins everywhere (a space, a capital at a sentence's start).
// A small panel shows the words still being heard and Stop. Closing the
// panel (its ✕, Escape) cancels at once: the microphone is let go and
// words still being recognised are dropped, not typed after the close.
(function (window) {
	'use strict';

	const BUTTON = 'hearth_speech';
	const bridge = window.HearthBridge.create('speech');

	let editor = '';
	let panel = null;      // the panel's handle (HearthPanel), while open
	let listening = null;  // the run listening now: { done, cancel }
	let typing = Promise.resolve();

	// shown is what the panel shows, kept here so a panel whose page is
	// still loading gets it when ready: a refused microphone answers
	// before the page is up, and its reason was lost ("Stopped" alone).
	const shown = { onState: 'idle', onProblem: '' };

	function say(name, data) {
		if (name in shown) shown[name] = data;
		if (panel) panel.say(name, data);
	}

	function method(name, args) {
		return new Promise(function (resolve) { window.Asc.plugin.executeMethod(name, args || [], resolve); });
	}

	// Runs in the editor: the text of the paragraph the cursor is in.
	function paragraphText() {
		const p = Api.GetDocument().GetCurrentParagraph();
		try { return p ? (p.GetText({ Numbering: false, Math: false }) || '') : ''; } catch (e) { return ''; }
	}

	// textBefore is the text the words follow. The sentence before the
	// cursor, or, right after a full stop (where the editor's current
	// sentence is the new, empty one), the paragraph's text, so the words
	// get their space and their capital (live, 2026-11-27: "clear.Dear").
	async function textBefore() {
		if (editor !== 'word') return '';
		const sentence = (await method('GetCurrentSentence', ['before'])) || '';
		if (sentence) return sentence;
		return new Promise(function (resolve) {
			window.Asc.plugin.callCommand(paragraphText, false, false, function (t) { resolve(t || ''); });
		});
	}

	// type puts one piece's words in at the cursor, after the words before;
	// none once their run was cancelled (the panel closed while they were
	// on their way).
	function type(run, text) {
		typing = typing.then(async function () {
			if (run.cancel.signal.aborted) return;
			const before = await textBefore();
			const joined = await bridge.ask('join', { before: before, text: text });
			if (joined && !run.cancel.signal.aborted) await method('PasteText', [joined]);
		}).catch(function (e) { say('onProblem', e.message); });
	}

	function setButton(on) {
		window.Asc.plugin.executeMethod('UpdateToolbarMenuItem', [{ guid: window.Asc.plugin.guid, tabs: [{ id: 'home', items: [
			{ id: BUTTON, type: 'big-button', text: on ? 'Stop speech' : 'Speech input', hint: on ? 'Stop typing by speech' : 'Type by speaking', icons: 'resources/icons/%theme-type%(light|dark)/speech.svg', lockInViewMode: true, separator: true },
		] }] }]);
	}

	function openPanel() {
		if (panel) return;
		panel = window.HearthPanel.open({
			description: 'Speech input', size: [280, 220],
			ready: function () { Object.keys(shown).forEach(function (name) { say(name, shown[name]); }); },
			events: { onStop: stop },
			closed: function () {
				panel = null;
				cancel();
			},
		});
	}

	// start asks Hearth's page to listen (this click lets it use the
	// microphone) and types each final piece as it comes.
	function start() {
		openPanel();
		setButton(true);
		say('onProblem', '');
		say('onState', 'starting');
		const run = { cancel: new AbortController(), done: null };
		listening = run;
		run.done = bridge.request('listen', {}, {
			// Quiet is allowed: the wait is renewed by every piece.
			timeoutMs: 30 * 60 * 1000,
			signal: run.cancel.signal,
			onPart: function (p) {
				if (p.listening) say('onState', 'listening');
				if (typeof p.interim === 'string') say('onInterim', p.interim);
				if (p.final) type(run, p.final);
			},
		});
		run.done.then(function () { say('onState', 'idle'); }, function (e) {
			if (e.name !== 'AbortError') say('onProblem', e.message);
			say('onState', 'idle');
		}).finally(function () {
			// A cancelled run has already let go (cancel); a later run may
			// be listening by now.
			if (listening !== run) return;
			listening = null;
			setButton(false);
			say('onInterim', '');
		});
	}

	// stop ends listening; the words being spoken still come in.
	function stop() {
		if (!listening) return;
		say('onState', 'stopping');
		bridge.ask('stop', {}).catch(function () {});
	}

	// cancel ends listening at once (the panel was closed): Hearth lets go
	// of the microphone and drops the words not yet recognised.
	function cancel() {
		const run = listening;
		if (!run) return;
		listening = null;
		run.cancel.abort();
		setButton(false);
	}

	window.Asc.plugin.init = function () {
		const options = window.Asc.plugin.info.options || {};
		if (options.off) return;
		editor = window.Asc.plugin.info.editorType;
		bridge.setOrigin(options.hearthOrigin);
		window.Asc.plugin.executeMethod('AddToolbarMenuItem', [{ guid: window.Asc.plugin.guid, tabs: [{ id: 'home', text: 'Home', items: [
			{ id: BUTTON, type: 'big-button', text: 'Speech input', hint: 'Type by speaking', icons: 'resources/icons/%theme-type%(light|dark)/speech.svg', lockInViewMode: true, separator: true },
		] }] }]);
	};

	window.Asc.plugin.event_onToolbarMenuClick = function (id) {
		if (id !== BUTTON) return;
		if (listening) stop(); else start();
	};
	window.Asc.plugin.onThemeChanged = function (theme) {
		window.Asc.plugin.onThemeChangedBase(theme);
		say('onThemeChanged', theme);
	};
})(window);
