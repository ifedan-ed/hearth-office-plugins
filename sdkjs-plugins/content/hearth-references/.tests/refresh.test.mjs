// SPDX-FileCopyrightText: 2026 Hearth contributors
// SPDX-License-Identifier: AGPL-3.0-only
//
// A refresh writes the bibliography as one paragraph per entry, with the
// indents the style asks for (scripts/citations.js), against stand-ins for
// the document and Hearth's formatter: node --test .tests/*.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { webcrypto } from 'node:crypto'

globalThis.window = { crypto: webcrypto, Asc: { scope: {} } }
for (const f of ['fields.js', 'citations.js']) {
  new Function(readFileSync(new URL('../scripts/' + f, import.meta.url), 'utf8'))()
}
const R = globalThis.window.HearthRefs

for (const action of ['insert', 'edit']) {
  test(action + ' detects a refused write even with another citation present', async () => {
    const item = { item: { id: 'key', uri: 'urn:book', csl: { title: 'The book' } } }
    const original = R.fields.newCitation([item])
    const old = { id: '56', kind: 'citation', value: R.fields.citationValue(original), content: '(1)' }
    let reads = 0, requests = 0, writes = 0
    R.doc = {
      fields: async () => { reads++; return [old] },
      readPrefs: async () => '',
      writePrefs: async () => { throw new Error('unexpected style write') },
      insert: async () => { writes++ },
      update: async () => { writes++ },
    }
    R.bridge = { ask: async () => { requests++; throw new Error('unexpected formatting') } }
    const expected = action === 'insert'
      ? await R.citations.insertCitation([item])
      : await R.citations.editCitation(old.id, old.value, [{ ...item, locator: '42' }])
    const result = await R.citations.refresh(expected)
    assert.equal(result.refused, true)
    assert.equal(requests, 0)
    assert.equal(reads, 1)
    assert.equal(writes, 1)
  })
}

// refreshWith runs a refresh over one bibliography field whose formatter
// answers with the given entries, and returns what it wrote.
async function refreshWith(paragraphs) {
  const written = []
  R.doc = {
    fields: async () => [{ id: '7', kind: 'bibliography', value: R.fields.bibliographyValue(''), content: ' ' }],
    readPrefs: async () => '',
    writePrefs: async () => {},
    update: async (list) => { written.push(...list) },
  }
  R.bridge = { ask: async () => ({ citations: [], hasBibliography: true, bibliography: { plain: 'changed', paragraphs } }) }
  await R.citations.refresh()
  return written
}

test('a numbered bibliography is a paragraph per entry, each hanging by the number', async () => {
  const entries = [1, 2, 3].map((n) => ({ Runs: [{ Text: `${n}. ` }, { Text: 'J Test', Italic: true }], IndLeft: 360, IndFirstLine: -360 }))
  const [bib] = await refreshWith(entries)
  assert.equal(bib.id, '7')
  assert.deepEqual(bib.paragraphs, entries)
})

test('a style without an indent sets it to none in every entry', async () => {
  const entries = [{ Runs: [{ Text: 'Ada, A. (2020).' }] }, { Runs: [{ Text: 'Bob, B. (2021).' }] }]
  const [bib] = await refreshWith(entries)
  assert.deepEqual(bib.paragraphs.map((p) => [p.Runs[0].Text, p.IndLeft, p.IndFirstLine]),
    [['Ada, A. (2020).', 0, 0], ['Bob, B. (2021).', 0, 0]])
})
