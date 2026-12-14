# References

Hearth's citation add-in for Hearth Office's document editor: a
Citations tab (the editor's own References tab is for contents and notes) that cites from the person's Hearth library and PubMed,
keeps the bibliography in the document's citation style, and stores every
citation in Zotero's own Word field format, so a paper stays live for a
co-author who uses Zotero in Word or LibreOffice, and the reverse.

- Browse: with the search box empty, the Cite tab shows every library
  the person can read (their own and their teams', marked Shared), each
  with All items, Unfiled and its collection tree, and the works the
  document already cites (In this document). A click lists the place's
  records, 50 at a time (Show more); the tree is read once per panel.
- Each work shows its title, authors and year, with Insert (cite it now)
  and + (add it to a citation of several works).
- Search, as Zotero's search box: the box says what it searches
  ("Search Handheld echo SR", or "Search all libraries"), and the menu
  beside it chooses where (the place being browsed or every library),
  which fields (Title, Creator, Year, or All Fields) and whether PubMed
  is searched too (scripts/search.js; the fields and PubMed choices are
  kept for the next panel). Results come in two groups, In your library
  first, then PubMed, a paper in both shown once. A PubMed paper has
  Save (into the place chosen in the PubMed group's Save to list, which
  starts at the place being browsed when the person may edit there, else
  their own library). A paper already in the library is filed in the
  chosen collection by Save, never added twice. A PubMed paper inserted
  without Save is saved the same way first.
- Details: a work's title (or ⓘ) opens a card over the panel
  (scripts/details.js) with the whole title, every author, the journal,
  volume and pages, the DOI and PMID as links and the abstract, and
  Insert, Add to citation and Save to collection. Esc, ✕ or a press
  outside closes it.
- Touch screens: text fields at 16px (no zoom in iOS) and controls 40px
  tall or more; nothing depends on hover. On a phone the editor's menu
  has Citations (the phone editors' add-in tabs, Hearth Office's
  web-apps), and the panel opens over the document.
- A citation of several works: + on each gathers them into one citation
  (✓ marks a work in it, a second press takes it out; a row's own Insert
  hides meanwhile), each with a page, prefix or suffix, or its author
  left out, then Insert N together: one mark, numbered as the style says
  ([2–4] in a numeric style).
- Citation list: each citation has Edit, which opens it in the Cite tab
  to add works (+) or take them out (×), then Save; the numbers and the
  bibliography follow.
- Edit citation, Bibliography, Refresh, Style (the whole document's),
  Citation list (the document's citation marks; a click selects one; Unlink
  turns them into plain text).
- The bibliography always goes in a paragraph of its own, as in Word with
  Zotero: inserted after some words, the paragraph is split there, and the
  text after the cursor stays a paragraph of its own after it.
- Fields: `ADDIN ZOTERO_ITEM CSL_CITATION {json}` per citation,
  `ADDIN ZOTERO_BIBL {...} CSL_BIBLIOGRAPHY` for the bibliography, the
  style in the document properties `ZOTERO_PREF_n` (scripts/fields.js).
- Formatting is the host's: the add-in posts its requests to Hearth's own
  page (the top window, which opened the editor), which formats with
  citeproc-js and the bundled CSL styles and searches with the person's
  own session (scripts/bridge.js). Hearth hands its origin in the plugin
  options (`hearthOrigin`); without it the tab does not show.
- Field results are written as formatted paragraphs through
  AddinFieldData.Paragraphs, a Hearth Office extension of the plugin API.

- translations/langs.json is an empty list: the add-in is in English only.
  The plugin SDK asks each page for this list when the editor's language
  is not en-EN; with it there the SDK stops after one answer instead of
  two 404s (langs.json, then the language's own file).

Tests (not shipped: dot-folders stay out of the image): `node --test .tests/*.test.mjs`.

- The bibliography is a field whose result is one paragraph per entry,
  with the indent the style asks for (scripts/citations.js,
  entryParagraphs), as Zotero writes it in Word; Hearth Office keeps the
  field whole over any number of paragraphs.
