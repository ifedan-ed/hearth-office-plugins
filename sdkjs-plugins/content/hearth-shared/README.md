# Shared pieces of Hearth's add-ins

Not a plugin: scripts the Hearth add-ins load from `../hearth-shared/`.
The image build installs this folder when hearth/plugins.txt names it.

| File | What it holds |
| --- | --- |
| bridge.js | The message line from an add-in to Hearth's page, with streamed answers and cancelling |
| panel.js | A side panel, both halves: the background page opens it, and its ✕ (the editor's button -1 for the panel's window), Escape in the panel and the add-in's own close all end in one close that tells the add-in once |
| theme.js | A panel follows the editor's colours |
| panel.css | The panels' base styles |

Tests: `node --test .tests/bridge.test.mjs .tests/panel.test.mjs`.
