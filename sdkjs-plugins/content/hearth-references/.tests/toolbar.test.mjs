// SPDX-FileCopyrightText: 2026 Hearth contributors
// SPDX-License-Identifier: AGPL-3.0-only
//
// Count the editor round trips at the toolbar boundary. The panel
// frame and the editor are separate pages, even on one device.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'

const source = readFileSync(new URL('../scripts/main.js', import.meta.url), 'utf8')

// toolbar keeps the cursor on a field, including when a person asks
// for a new citation beside it. remove simulates a co-editor's change.
function toolbar() {
  const calls = [], events = [], writing = []
  let panel, failure, present = true
  const change = kind => async () => {
    calls.push(kind)
    if (failure === 'write') throw new Error('editor busy')
    return { kind }
  }
  const field = { id: '78', kind: 'citation', content: '(1)', value: 'sample' }
  const doc = {
    focus: async () => { calls.push('focus') },
    fields: async () => { calls.push('fields'); return present ? [field] : [] },
    current: async () => { calls.push('current'); return present ? field : null },
  }
  const win = {
    frameElement: {
      setAttribute: name => writing.push('start ' + name),
      removeAttribute: name => writing.push('end ' + name),
    },
    Asc: { plugin: { info: { options: {} } } },
    HearthRefs: {
      doc,
      fields: { parseCitation: () => ({ citationItems: [] }) },
      citations: {
        style: async () => ({ styleID: 'vancouver' }),
        insertCitation: change('insert'),
        editCitation: change('edit'),
        refresh: async (target) => {
          calls.push('refresh')
          if (failure === 'locked' && target) return { refused: true }
          if (failure === 'locked-format') return { updated: { id: field.id, value: 'new field' } }
          if (failure === 'format') throw new Error('unavailable')
          return { changed: 1 }
        },
      },
    },
    HearthPanel: {
      open(options) {
        panel = options
        queueMicrotask(panel.ready)
        return { say: (name, data) => events.push({ name, data }) }
      },
    },
  }
  new Function('window', source)(win)
  return {
    calls, events, writing,
    async press(key) {
      win.Asc.plugin.event_onToolbarMenuClick('hearth_refs_' + key)
      await setImmediate()
    },
    async write(kind, fail) {
      failure = fail
      if (kind === 'insert') panel.events.onInsert([])
      else panel.events.onEdit({ id: field.id, items: [] })
      await setImmediate()
    },
    async refresh() {
      failure = null
      panel.events.onRefresh()
      await setImmediate()
    },
    async removeAndEdit() {
      present = false
      panel.events.onEdit({ id: field.id, items: [] })
      await setImmediate()
    },
  }
}

test('Insert opens with one document read, even at an existing citation', async () => {
  const t = toolbar()
  await t.press('cite')
  assert.deepEqual(t.calls, ['fields'])
  assert.deepEqual(t.events.map(e => e.name), ['onSetup', 'onDocument'])
  await t.press('cite')
  assert.deepEqual(t.calls, ['fields'])
  assert.equal(t.events.at(-1).data.mode, 'cite')
})

test('Edit reads the cursor and lists the fields once', async () => {
  const t = toolbar()
  await t.press('edit')
  assert.equal(t.events[0].data.current.id, '78')
  assert.deepEqual(t.calls.sort(), ['current', 'fields'])
  assert.equal(t.events[1].data[0].id, '78')
})

test('an edit of a citation removed by another writer answers the panel', async () => {
  const t = toolbar()
  await t.press('edit')
  await t.removeAndEdit()
  assert.equal(t.events.at(-1).name, 'onWriteFailed')
  assert.match(t.events.at(-1).data, /no longer in the document/)
})

for (const kind of ['insert', 'edit']) {
  test(kind + ' keeps the selection when the editor silently refuses the change', async () => {
    const t = toolbar()
    await t.press(kind === 'edit' ? 'edit' : 'cite')
    await t.write(kind, 'locked')
    assert.equal(t.events.at(-1).name, 'onWriteFailed')
    assert.match(t.events.at(-1).data, /editable/)
    assert.equal(t.events.some(e => e.name === 'onDone'), false)
    assert.equal(t.calls.includes('focus'), false)
  })

  test(kind + ' keeps the editor alive through formatting and reports an ignored final update', async () => {
    const t = toolbar()
    await t.press(kind === 'edit' ? 'edit' : 'cite')
    await t.write(kind, 'locked-format')
    assert.deepEqual(t.writing, ['start data-hearth-writing', 'end data-hearth-writing'])
    assert.equal(t.events.at(-2).name, 'onUnformatted')
    assert.equal(t.events.at(-1).name, 'onDocument')
    assert.equal(t.events.some(e => e.name === 'onDone'), false)
  })

  test(kind + ' survives a failed format and Refresh writes no second field', async () => {
    const t = toolbar()
    await t.press(kind === 'edit' ? 'edit' : 'cite')
    await t.write(kind, 'format')
    assert.deepEqual(t.calls.filter(s => s === kind), [kind])
    assert.equal(t.events.at(-2).name, 'onUnformatted')
    assert.match(t.events.at(-2).data, /unavailable/)
    assert.equal(t.events.at(-1).name, 'onDocument')
    await t.refresh()
    assert.equal(t.events.at(-2).data, 'refreshed')
    assert.deepEqual(t.calls.filter(s => s === kind || s === 'refresh'), [kind, 'refresh', 'refresh'])
  })

  test(kind + ' reports a failure before any field was written separately', async () => {
    const t = toolbar()
    await t.press('cite')
    await t.write(kind, 'write')
    assert.equal(t.events.at(-1).name, 'onWriteFailed')
    assert.ok(!t.calls.includes('refresh'))
  })

  test(kind + ' returns focus after formatting and before success', async () => {
    const t = toolbar()
    await t.press('cite')
    await t.write(kind)
    assert.deepEqual(t.calls.slice(-4), [kind, 'refresh', 'focus', 'fields'])
    assert.equal(t.events.at(-2).data, kind === 'insert' ? 'inserted' : 'edited')
  })
}

test('adding a field moves past it without a second cursor query', async () => {
  const calls = []
  const win = { Asc: { scope: {}, plugin: {
    executeMethod: (method, args, done) => {
      calls.push(method)
      assert.equal(args[0].Value, 'ref')
      done()
    },
    callCommand: (code, _close, _recalc, done) => {
      new Function('Api', '(' + code + ')()')({
        GetDocument: () => ({ MoveCursorRight: (...args) => calls.push(args) }),
      })
      done()
    },
  } } }
  new Function('window', readFileSync(new URL('../scripts/document.js', import.meta.url), 'utf8'))(win)
  await win.HearthRefs.doc.insert('ref', [])
  assert.deepEqual(calls, ['AddAddinField', [1, false]])
})
