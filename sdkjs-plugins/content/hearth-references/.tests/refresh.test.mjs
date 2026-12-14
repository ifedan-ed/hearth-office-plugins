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
