# AGENTS.md

Notes for AI coding agents (and people) working on this repo.

## Goal

Staff at the Hon. Shirley Chisholm Library (a branch of the Buffalo & Erie County Public Library) pull items from a daily **send list** PDF exported from SirsiDynix WorkFlows. This tool takes that PDF and gives it back with two additions for each item:

1. **The item's circulation note** (the Symphony "Circ Note"), added as one extra line.
2. **A scannable barcode of the item ID** (for example `00021428194821`), so staff can scan it at a computer instead of typing the digits.

That is the whole job. The PDF already has the title, call number, location and everything else staff need. **Do not look up or add other book data.**

## What needs the library system and what doesn't

- **Barcodes need no library access.** The item IDs are already printed on the send list. Read them from the PDF and draw the barcode locally. Use Code 128 unless the user says their scanners need something else (Codabar is the other common library format).
- **Only the circulation notes come from Symphony,** and not live: each week library IT drops a text file of every item and its note, which the server imports into SQLite.

## Current state

- **The PDF is built in the browser** (the user's choice): the send list never goes to the server. The browser reads the item IDs, asks the server for just those IDs' circ notes, and builds the new PDF itself (about 0.8 s for the real list in Firefox).
- `src/server.js`: Express app. **There is no sign-in** (the user removed it; library IT hosts the app). It only:
  - serves `public/`, plus the browser's libraries from `node_modules` under `/vendor/` (pdf-lib, bwip-js, and pdf.js's **legacy** build and standard fonts, for older browsers). `index.html`'s import map points the bare names `pdf-lib`, `bwip-js` and `pdfjs-dist` at them, so nothing loads from a CDN;
  - answers `POST /api/circ-notes` `{ ids: [...] }` (at most 2,000 digit strings, 100 KB body) with `{ notes: { id: note } }`, only IDs that have a note.
- `public/app.js`: on upload it loads `send-list.js` (and with it pdf-lib and bwip-js, ~2.5 MB, only then, not with the page) and builds the list. Limits: 20 MB file (checked before reading), and at most 200 pages (the user raised it from 100) and 2,000 items (`MAX_PAGES`, `MAX_ITEMS` in `send-list.js`). A `SendListError` message is shown as-is with no "Try again"; a server that can't be reached or other failures offer "Try again". The latest list is kept **in the browser (IndexedDB) for 8 hours after it was generated** (the user's choice; using the page doesn't extend it), so a refresh restores it; "Remove" deletes it.
- `public/send-list.js`: builds the improved list (an ES module; it must not use Node APIs like `Buffer`). `buildSendList(bytes, getCircNotes, { standardFontDataUrl })` returns `{ pdf: Uint8Array, summary }` or throws `SendListError`. To run it under Node for testing, copy it and `pdf-content.js` into a folder with `{"type":"module"}` and import pdf.js as `pdfjs-dist/legacy/build/pdf.mjs` (the modern build fails in Node). The real send list is a **Microsoft Access report** with items packed one after another and no empty line between them (each item ends with a `copy:1  item ID:0000214440471  type:…  location:…` line). So:
  - **Re-layout by blocks:** the list is cut into blocks: headings, and each item down to its ID line (a block also ends at any gap over 1.4 lines). The blocks are flowed onto fresh pages at **full size, never scaled** (the user's choice; scaling was tried and rejected).
  - **Only each block's own content is copied:** `public/pdf-content.js` splits a page's content stream into chunks (one text object, one line, or a style setting), each with its position. A block becomes a small form XObject holding just its chunks, plus every style chunk in order. So nothing hidden is left behind, and selecting, copying or searching finds each line once. The item's ID line is left out and redrawn without "item ID:…" (`redrawIdLine`). It also handles browser "print to PDF" copies (a page-wide `cm` flip, several lines in one text object, which it splits into one piece per line, restating the font and absolute position). Pages using anything else (XObjects, inline images, shadings) fall back to drawing the whole page clipped per block, which leaves hidden text and can't drop stray letters.
  - **Fonts for added text** are chosen from the source fonts' real names (Times/Nimbus Roman → Times, Arial/Helvetica → Helvetica), because pdf.js reports embedded Times as "sans-serif".
  - **Condensing and spacing:** the gap before a heading is at most 1.35 lines, a heading sits above its first item with the report's own snug spacing (measured from the list), and the blank space after each item is at most 0.6 lines.
  - **Repeated headings:** a heading that repeats the heading right before it (the report prints each location large, then smaller) is left out with its underline; the first is kept. The user asked for this. The Access report's page break per location group is dropped. A heading (with any headings right after it) only goes on a page with room for at least the first item below it; otherwise it moves to the next page. On the real list this keeps 17 pages even with the added lines.
  - **Stray letters:** a line that's just one letter (the report prints a lone "T" in its page-1 header) is dropped, at the user's request. Dropped lines are listed in `dropped`, and their text and underline chunks are skipped.
  - **Footers:** the report's footer (detected by "Page X of N", or as a bottom line set well apart) is dropped from the blocks and redrawn on every new page with the date and a correct "Page X of N".
  - **Circ note:** labeled "Note: …" (the user's wording) on the added line, starting under "copy:". It's cut short with "…" only if it would run into the barcode.
  - **Repeated notes are left out** (the user's ask): a note, or one "; " part of it, that the item's own lines already show as a whole word or phrase (ignoring case) isn't printed (`withoutRepeats`), like "ROCK" under call number "ROCK .G118 U". Partial overlaps stay: "BLUES" under "R&B .B697 D" is kept because it says where the item is really shelved. On the real list this drops 3 of 20 notes.
  - **Item ID moves under the barcode** (the user's choice): "item ID:…" is removed from the ID line by drawing that band in two pieces, with the part after the ID slid left to close the gap. The ID's digits are printed centered under the barcode on the added line. This is skipped (the ID stays in the line) if other text shares that band.
  - **Barcode:** Code 128 vector bars to the right of the title line and the ID line. **Every barcode starts at the same spot on every page of every list** (the user asked for this): `BARCODE_LEFT`, 416pt from the left edge, where the real list's barcodes sat when they followed its widest item text (404pt, after "item ID:…" is removed). The user chose this spot. Only an item whose text reaches into that space has its barcode start after its own text instead. Bar widths and the barcode's left edge snap to 300-dpi printer dots (0.96pt bars = 4 dots at 300 dpi, 8 at 600), because off-grid bars once caused a misread. All 127 barcodes on the real list decode with no misreads at 200, 300 and 600 dpi. At 150 dpi (screen resolution) some don't, so always check at print resolution and treat any unexpected decode as a failure.
  - **Checking output:** render pages to look at them, and use `pdftotext` to confirm the text layer: each item ID should appear exactly once (under its barcode), with no "item ID:" and one footer per page.
  - **Already processed:** the output PDF gets a `better-send-list:processed` keyword, and uploading such a file again is refused with a message.
- `src/circ-notes.js`: circ notes in SQLite (`node:sqlite`, `NOTES_DB`, default `data/notes.db`, never committed). Each week IT drops a new pipe-separated export of every item into `NOTES_DIR` (default `data/notes-import/`). The real file (`ChiAllMat.txt`, ~151k lines, 3.5 MB, never commit it) has one line per item: `itemID   |noteA|noteB|` (IT switched to this from an older format that also had two dates, a staff-comment field and the call number). Kept as light as possible (the user's ask):
  - On startup and then hourly, the newest `.txt` there is checked; if its name, size and modified time match the last import, nothing else happens. A file changed in the last minute is left until it settles (it may still be copying).
  - Only items **with** a note are stored. The file is streamed a line at a time, written to a fresh table, and swapped in with one transaction, so lookups never see half an import. The real file imports ~20.3k notes in ~0.3 s.
  - An export with no notes in it (wrong or empty file) is not imported; the old notes stay. A failed import also keeps the old notes. Each import is logged in the `imports` table.
  - Parsing: the note is the **two note fields** (2nd and 3rd) joined with "; ", with empty fields and repeats ("POP|POP") left out. Only lines that split into exactly 4 fields are read, so a file in the old format imports nothing and the stored notes are kept. IDs are trimmed (they're space-padded) and matched without leading zeros. A line whose first field has no digits is skipped (one real line has `DORA'S PICNIC-RI` as its ID).
  - `getCircNotes` keeps its shape: item IDs in, a `Map` of ID → note out.
- `public/`: the front end. `index.html` has the markup (one upload and preview view), `styles.css` the styles, `app.js` the behavior, and `send-list.js`/`pdf-content.js` the builder. It previews with PDF.js (the same copy the builder uses).
- Run it with `npm run dev`, which restarts when files in `src/` change, or `npm start`. It serves http://localhost:3000. Changes in `public/` need only a browser refresh.

## Circ notes from library IT

- There is no live Symphony (ILSWS) connection. Library IT supplies the weekly export file and hosts the app.
- **Do not guess hostnames or client IDs or attempt logins against the live system.**

## Running it on the server

The app runs on the Linux server `archlinux` as user `derek`, in `~/better-send-list`, on the `main-page` branch, at port 3000. There is **no sudo** there, so pm2 (which keeps the app running) is installed in its own folder, `~/tools`, **not in the project**: the project's `npm install` would remove it and break pm2. Never run `npm install pm2` inside `~/better-send-list`.

Run every command below from `~/better-send-list` (the prompt ends in `better-send-list]$`, not `data]$` or `tools]$`), one line at a time. `pm2` is short for `~/tools/node_modules/.bin/pm2` (if `pm2` alone isn't found, use the full path, or add `export PATH="$HOME/tools/node_modules/.bin:$PATH"` to `~/.bashrc`).

**Update after a PR is merged:**

```
cd ~/better-send-list
git pull
npm install
pm2 restart sendlist
```

`npm install` is only needed when `package.json` changed, and the restart only when `src/` or `package.json` changed (changes in `public/` show on a browser refresh), but running all four is always safe.

**Weekly circ notes:** from the computer that has the file (not on the server):

```
scp ChiAllMat.txt derek@archlinux:~/better-send-list/data/notes-import/
```

The app imports it within the hour; `pm2 restart sendlist` imports it now. Overwriting last week's file is fine. If scp says the folder doesn't exist, on the server run `mkdir -p ~/better-send-list/data/notes-import` (`data/` isn't in git, so a fresh clone doesn't have it).

**Running it:**

| To | Run |
|---|---|
| See if it's running | `pm2 list` |
| See its messages | `pm2 logs sendlist` (`Ctrl+C` stops watching, not the app) |
| Restart | `pm2 restart sendlist` |
| Stop / start again | `pm2 stop sendlist` / `pm2 start sendlist` |
| Start from scratch (after `pm2 kill` or `pm2 delete`) | `pm2 start src/server.js --name sendlist --node-args="--no-warnings=ExperimentalWarning"` then `pm2 save` |

A good start logs `Send List Builder running at http://localhost:3000` and, when there's a new notes file, `Circ notes: imported … notes from ChiAllMat.txt.` (about 20,300).

**If something goes wrong:**

- **`git pull` says local changes would be overwritten** (usually `package.json`/`package-lock.json`): throw them away with `git restore --staged --worktree package.json package-lock.json`, then pull again. (Plain `git restore` doesn't work if the changes were staged.)
- **`git pull` says the branches have diverged:** there's a local commit that isn't on GitHub. If it's only a lock file change, match GitHub with `git reset --hard origin/main-page` (this deletes local commits), then `npm install`.
- **`Cannot find module 'multer'`** (or any module) after switching branches or pulling: run `npm install`.
- **`Cannot find module …/node_modules/pm2/…`:** pm2 was run from the project's `node_modules`. Run `pm2 kill` with the `~/tools` copy, then start from scratch as above.
- **`Script not found: …/src/server.js`** or **`pathspec … did not match`:** you're in the wrong folder; `cd ~/better-send-list`.
- **pm2 doesn't come back after a reboot** (`pm2 startup` needs sudo): start it by hand with `pm2 resurrect`, or add `@reboot /home/derek/tools/node_modules/.bin/pm2 resurrect` with `crontab -e` if cron is available.

## Sign-in

- **There is none,** at the user's request: the page opens straight to the upload view. Anyone who can reach the server can use it, so it belongs on the library's internal network. Don't add accounts or sign-in back without asking.

## Testing without real data

- The layout was checked against a real 17-page, 127-item export (not in the repo; it holds real library data). Never commit real send lists.
- Check barcodes by decoding a rendered page, not just by looking at it.

## UI decisions to keep

These came from the user; don't undo them without asking.

- **One screen on desktop.** The page fits the window with no page scroll, and only the PDF preview scrolls. Below 900px wide, the cards stack and the page may scroll.
- **One view:** the upload card on the left and the preview on the right, with an even 24px around and between the cards.
  - **The preview gets the space:** side margins shrink with the window (`clamp(16px, 4vw, 80px)`) and the upload column flexes from 280 to 380px, so on a ~900px split-screen window the preview stays usable. The preview opens fitted to its width but **no bigger than 100%** (the user asked to see more of the list; on a wide window full width was ~126%), and the "Fit width" button fills the whole width, and in a narrow preview the toolbar stays on one line ("Fit width" becomes icon-only, via a container query).
- **Generation starts on upload.** There is no Generate button; a spinner shows in the preview while it runs.
- **No "Need help?" link or dialog** (the user removed it).
- **Downloads are named `YYYY-MM-DD - Send List.pdf`.**
- **Palette:** one gray (`--page`, also behind the PDF pages), the logo's indigo (`--accent`) for buttons and links, and white for cards and the header. Check text contrast on the gray.
