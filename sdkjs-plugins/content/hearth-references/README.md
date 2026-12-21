# References

Hearth's citation add-in for Hearth Office's document editor: a
Citations tab (the editor's own References tab is for contents and notes) that cites from the person's Hearth library and PubMed,
keeps the bibliography in the document's citation style, and stores every
citation in Zotero's own Word field format, so a paper stays live for a
co-author who uses Zotero in Word or LibreOffice, and the reverse.

- Open **Citations → Insert citation**. In the **Cite** panel, choose
  a library or collection. **In this document** lists works already
  cited. Hearth loads the first 50 records and fetches another page
  when you select **Show more**.
- **Insert** cites one work at the cursor. To group several works in
  one citation, choose **Add** on each. **Added** marks a selected work.
  Choose it again to remove that work. Expand **Page, prefix, suffix**
  for a page number, surrounding text or to omit the author. Then
  choose **Insert N together**.
- Wait for **Citation inserted** before typing on. If the field is locked,
  the panel keeps your selection so you can choose editable text and
  try again. The editor checks the field before confirming. If the formatter
  was unavailable after the field was saved, use **Citations → Refresh**
  to format it and update numbering. No second insertion is needed.
- The search options choose the current collection or all libraries,
  which fields to search and whether to include PubMed. The last two
  preferences carry over to the next panel. The library and PubMed
  answer independently. Enter starts the search immediately.
- Choose **Save to** above the PubMed results, then **Save** on a paper.
  The destination shows the library and collection path. Choose another
  destination to file the same paper there. Inserting a new PubMed
  paper also saves it to the selected library. If you choose a
  collection in Details and immediately insert the paper, the citation
  uses the record saved to that collection.
- Select a title or the information icon to see authors, the journal,
  volume, pages, DOI and PMID links, and the abstract if available.
  Use **Insert**, **Add to citation** or **Save to collection** here too.
  Escape, the close button and a press outside dismiss the details.
- On a phone the **Citations** menu opens the panel over the document.
- Under **Citations** in the panel, choose **Edit** beside a citation.
  Add or remove works, then **Save** to update the numbers and bibliography.
  A chapter or section keeps its original label. Editing a work already
  in the document preserves its alternate links.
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
