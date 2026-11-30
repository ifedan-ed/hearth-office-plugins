// SPDX-FileCopyrightText: 2026 Hearth contributors
// SPDX-License-Identifier: AGPL-3.0-only
//
// panel.js against a stand-in for the plugin SDK: node --test .tests/panel.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// A background page: the SDK's PluginWindow as plugin_base.js has it
// (an id, attachEvent, show, command, close), recording what the add-in
// asks the editor for.
function background() {
  const calls = []
  const wins = []
  class PluginWindow {
    constructor() { this.id = 'w' + (wins.length + 1); this._events = {}; wins.push(this) }
    attachEvent(id, fn) { this._events[id] = fn }
    show(settings) { calls.push(['ShowWindow', this.id, settings]) }
    command(name, data) { calls.push(['SendToWindow', this.id, name, data]) }
    close() { calls.push(['CloseWindow', this.id]) }
    // _oncommand is how the SDK hands a panel page's message on.
    _oncommand(id, data) { if (this._events[id]) this._events[id](data) }
  }
  const plugin = { executeCommand: (t) => calls.push(['command', t]) }
  const w = { Asc: { PluginWindow, plugin } }
  new Function('window', 'document', readFileSync(new URL('../panel.js', import.meta.url), 'utf8') + '\n')(w, {})
  return { w, calls, plugin, wins }
}

// opened is the nth ShowWindow the add-in asked for.
function opened(calls, i = 0) { return calls.filter((c) => c[0] === 'ShowWindow')[i] }

test('the ✕ (button -1 with the panel\'s window) closes the panel and tells the add-in once', () => {
  const { w, calls, plugin } = background()
  let closed = 0
  const h = w.HearthPanel.open({ description: 'Speech input', size: [280, 220], closed: () => closed++ })
  const [, id, settings] = opened(calls)
  assert.equal(settings.type, 'panelRight')
  assert.match(settings.url, /panel\.html/)
  plugin.button(-1, id)
  assert.equal(closed, 1)
  assert.deepEqual(calls.at(-1), ['CloseWindow', id])
  assert.equal(h.isOpen(), false)
  // Pressed again, closed again from the add-in: nothing more.
  plugin.button(-1, id)
  h.close()
  assert.equal(closed, 1)
  assert.equal(calls.filter((c) => c[0] === 'CloseWindow').length, 1)
})

test('Escape in the panel (onClose) closes it; messages wait for ready and stop after the close', () => {
  const { w, calls, wins } = background()
  const events = []
  const h = w.HearthPanel.open({ description: 'Thesaurus', events: { onPick: (x) => events.push(x) }, ready: () => events.push('ready') })
  h.say('onWord', 'early') // before ready: dropped
  const pw = wins[0]
  pw._oncommand('onPanelReady')
  h.say('onWord', 'now')
  pw._oncommand('onPick', 'fast')
  pw._oncommand('onClose')
  pw._oncommand('onPick', 'after')
  h.say('onWord', 'after')
  assert.deepEqual(events, ['ready', 'fast'])
  assert.deepEqual(calls.filter((c) => c[0] === 'SendToWindow').map((c) => c[3]), ['now'])
  assert.deepEqual(calls.at(-1), ['CloseWindow', pw.id])
})

test('the add-in\'s own stop failing still closes the panel', () => {
  const { w, calls, plugin } = background()
  const h = w.HearthPanel.open({ description: 'AI Tools', closed: () => { throw new Error('busy') } })
  const id = opened(calls)[1]
  assert.throws(() => plugin.button(-1, id), /busy/)
  assert.deepEqual(calls.at(-1), ['CloseWindow', id])
  assert.equal(h.isOpen(), false)
})

test('two panels close each by its own window; -1 with no window closes the add-in, other presses do nothing', () => {
  const { w, calls, plugin } = background()
  const shut = []
  w.HearthPanel.open({ description: 'a', closed: () => shut.push('a') })
  w.HearthPanel.open({ description: 'b', closed: () => shut.push('b') })
  plugin.button(-1, opened(calls, 1)[1])
  assert.deepEqual(shut, ['b'])
  plugin.button(0, opened(calls, 0)[1])
  plugin.button(-1, 'unknown')
  assert.deepEqual(shut, ['b'])
  plugin.button(-1)
  assert.deepEqual(calls.at(-1), ['command', 'close'])
})

test('the panel page sends onClose on Escape, unless the key was used', () => {
  let keydown = null
  const sent = []
  const doc = { addEventListener: (t, fn) => { if (t === 'keydown') keydown = fn } }
  const w = { Asc: { plugin: { sendToPlugin: (n) => sent.push(n) } } }
  new Function('window', 'document', readFileSync(new URL('../panel.js', import.meta.url), 'utf8'))(w, doc)
  w.HearthPanel.page()
  const key = (k, extra = {}) => { const e = { key: k, defaultPrevented: false, isComposing: false, preventDefault() { this.defaultPrevented = true }, ...extra }; keydown(e); return e }
  key('Enter')
  key('Escape', { defaultPrevented: true })
  key('Escape', { isComposing: true })
  assert.deepEqual(sent, [])
  assert.equal(key('Escape').defaultPrevented, true)
  assert.deepEqual(sent, ['onClose'])
})
