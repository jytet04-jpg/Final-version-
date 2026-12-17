# InkPad

**InkPad** is an offline-first, artistic, and privacy-focused notes workspace built with **React**, **TypeScript**, **Vite**, and **Tailwind CSS** (rewritten from the original Android Jetpack Compose app).

All notes, notebooks, tags, sketches, attachments, version snapshots, and PrivateSafe PIN settings persist locally in your browser (`localStorage`), with zero cloud dependencies or telemetry.

## Features

- **11 Note Types**: Text Notes, Checklists (with indent levels), Sketches (HTML5 canvas drawing with Pen/Highlighter/Eraser & Dotted/Ruled/Grid/Blank paper styles), Smart Cards, Link Bookmarks, Code Snippets, Tables, Photo Notes, Audio Notes, File Notes, and Document Scans.
- **Notebooks & Tags**: Organize notes into color-coded notebooks (reorder, rename, and delete with safe note relocation) and multi-tag labels.
- **Workspace Views**: All Notes (grid & list view, live search, filters, sorting, statistics summary), Pinned Notes, Recent Notes, Archive, and Trash Bin (30-day automatic purge).
- **PrivateSafe Vault**: Local numeric PIN lock with configurable inactivity auto-lock timer and masked content previews outside the vault.
- **Version History**: Automatic edit snapshots and manual version snapshots with full inspection and one-click restore (with pre-restore backup).
- **Offline Import & Export**:
  - Import `.md`, `.txt`, `.html`, `.enex` (Evernote), `.json` backups, and migration batches via the Import Wizard.
  - Export single or multiple notes as **PDF**, **Markdown**, **HTML**, **TXT**, **JSON**, or **ZIP** bundles.
- **Customizable Appearance & Editor**: Light / Dark / System theme modes, accent color swatches, pastel card palettes, per-note and global typography fonts & sizes, and Basic/Advanced formatting toolbars.

## Development

```bash
npm install
npm run dev
```

Runs the Vite dev server on `http://0.0.0.0:3000`.

### Build & Type Check

```bash
npm run lint
npm run build
```
