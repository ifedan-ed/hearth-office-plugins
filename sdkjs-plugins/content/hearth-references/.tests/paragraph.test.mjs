// SPDX-FileCopyrightText: 2026 Hearth contributors
// SPDX-License-Identifier: AGPL-3.0-only
//
// The bibliography is a paragraph of its own (scripts/document.js
// ownParagraph, scripts/citations.js insertBibliography), against a small
// model of the editor's document API: node --test .tests/*.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { webcrypto } from 'node:crypto'

globalThis.window = { crypto: webcrypto, Asc: { scope: {} } }
for (const f of ['fields.js', 'document.js', 'citations.js']) {
  new Function(readFileSync(new URL('../scripts/' + f, import.meta.url), 'utf8'))()
}
const R = globalThis.window.HearthRefs
const IMAGE = { image: true }

// editor models the document as the API shows it: paragraphs of items (a
// character, or a picture), the cursor at an item offset in one of them.
// In a table cell a paragraph's text ends in "\t", elsewhere in "\r\n".
function editor(paragraphs, at, cell = false) {
  const paras = paragraphs.map((p) => (typeof p === 'string' ? [...p] : p))
  const cur = { p: at[0], o: at[1] }
  const api = (i) => ({
    GetText: (o) => {
      assert.equal(o.Numbering, false)
      return paras[i].filter((x) => typeof x === 'string').join('') + (cell ? '\t' : '\r\n')
    },
    GetAllDrawingObjects: () => paras[i].filter((x) => x === IMAGE),
    GetAllContentControls: () => [],
    GetPrevious: () => (i > 0 ? api(i - 1) : null),
  })
  const doc = {
    GetCurrentParagraph: () => api(cur.p),
    InsertParagraphBreak: () => {
      const p = paras[cur.p]
      paras.splice(cur.p, 1, p.slice(0, cur.o), p.slice(cur.o))
      cur.p++
      cur.o = 0
      return true
    },
    MoveCursorLeft: (n, select) => {
      assert.equal(n, 1)
      assert.equal(select, false)
      if (cur.o > 0) cur.o--
      else if (cur.p > 0) { cur.p--; cur.o = paras[cur.p].length }
      return true
    },
  }
  return {
    // run sends ownParagraph's source to the model, as callCommand sends it
    // to the editor: it must use nothing but Api.
    run() { new Function('Api', '(' + R.doc.ownParagraph.toString() + ')()')({ GetDocument: () => doc }) },
    text: () => paras.map((p) => p.map((x) => (x === IMAGE ? '[image]' : x)).join('')),
    cursor: () => [cur.p, cur.o],
  }
}

test('after the last words of a paragraph: a new paragraph after it', () => {
  const e = editor(['Text (2)'], [0, 8])
  e.run()
  assert.deepEqual(e.text(), ['Text (2)', ''])
  assert.deepEqual(e.cursor(), [1, 0])
})

test('in the middle of a paragraph: an empty paragraph between its halves', () => {
  const e = editor(['Before after'], [0, 7])
  e.run()
  assert.deepEqual(e.text(), ['Before ', '', 'after'])
  assert.deepEqual(e.cursor(), [1, 0])
})

test('at the start of a paragraph: an empty paragraph before it', () => {
  const e = editor(['Intro', 'Acknowledgements'], [1, 0])
  e.run()
  assert.deepEqual(e.text(), ['Intro', '', 'Acknowledgements'])
  assert.deepEqual(e.cursor(), [1, 0])
})

test('in an empty paragraph (Enter pressed first): used as it is', () => {
  const e = editor(['Text (2)', ''], [1, 0])
  e.run()
  assert.deepEqual(e.text(), ['Text (2)', ''])
  assert.deepEqual(e.cursor(), [1, 0])
})

test('an empty paragraph in a table cell is used as it is', () => {
  const e = editor([''], [0, 0], true)
  e.run()
  assert.deepEqual(e.text(), [''])
})

test('a picture alone is not an empty paragraph', () => {
  const after = editor([[IMAGE]], [0, 1])
  after.run()
  assert.deepEqual(after.text(), ['[image]', ''])
  assert.deepEqual(after.cursor(), [1, 0])
  const before = editor([[IMAGE]], [0, 0])
  before.run()
  assert.deepEqual(before.text(), ['', '[image]'])
  assert.deepEqual(before.cursor(), [0, 0])
})

test('a tab alone is text: the bibliography does not join it', () => {
  const e = editor(['\t'], [0, 1])
  e.run()
  assert.deepEqual(e.text(), ['\t', ''])
})

// steps records what insertBibliography asks of the document; the
// formatting it then asks of Hearth answers with nothing to change.
function steps(existing) {
  const log = []
  Object.assign(R.doc, {
    fields: async () => { log.push('fields'); return existing },
    paragraphStart: async () => { log.push('paragraphStart') },
    insert: async (value) => { log.push('insert ' + R.fields.kind(value)) },
    select: async (id) => { log.push('select ' + id) },
    readPrefs: async () => '',
    writePrefs: async () => {},
    update: async () => {},
  })
  R.bridge = { ask: async () => ({ citations: [], hasBibliography: true, bibliography: null }) }
  return log
}

test('a new bibliography starts its own paragraph before it is inserted', async () => {
  const log = steps([])
  assert.equal(await R.citations.insertBibliography(), true)
  assert.deepEqual(log.slice(0, 3), ['fields', 'paragraphStart', 'insert bibliography'])
})

test('an existing bibliography is refreshed, nothing is inserted', async () => {
  const log = steps([{ id: 'b1', kind: 'bibliography', value: 'ZOTERO_BIBL {} CSL_BIBLIOGRAPHY', content: '' }])
  assert.equal(await R.citations.insertBibliography(), false)
  assert.ok(!log.includes('paragraphStart'))
  assert.ok(!log.some((x) => x.startsWith('insert')))
  assert.equal(log.at(-1), 'select b1')
})
