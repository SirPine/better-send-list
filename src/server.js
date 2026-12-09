const path = require("node:path");
const express = require("express");
const { getCircNotes, startNotesImport, NOTES_DIR } = require("./circ-notes");

/* The send list is built in the browser (public/send-list.js), so the PDF never comes here.
   The server hands out the page and its libraries, and looks up circ notes for the item IDs
   the browser found. */

const PORT = process.env.PORT || 3000;
const MAX_IDS = 2000;   // matches MAX_ITEMS in public/send-list.js

const app = express();
const modules = path.join(__dirname, "..", "node_modules");

app.use(express.static(path.join(__dirname, "..", "public")));
// The libraries the browser builds the list with (mapped by the import map in index.html).
app.use("/vendor/pdf-lib", express.static(path.join(modules, "pdf-lib", "dist")));
app.use("/vendor/bwip-js", express.static(path.join(modules, "bwip-js", "dist")));
app.use("/vendor/pdfjs/build", express.static(path.join(modules, "pdfjs-dist", "legacy", "build")));
app.use("/vendor/pdfjs/standard_fonts", express.static(path.join(modules, "pdfjs-dist", "standard_fonts")));

// POST { ids: ["00021428194821", …] } -> { notes: { "00021428194821": "Shelved in Openshelf", … } }
// Only IDs that have a note are in the answer.
app.post("/api/circ-notes", express.json({ limit: "100kb" }), async (req, res) => {
  const ids = req.body?.ids;
  if (!Array.isArray(ids) || ids.length > MAX_IDS || !ids.every((id) => typeof id === "string" && /^\d{1,30}$/.test(id))) {
    return res.status(400).json({ error: `Send up to ${MAX_IDS} item IDs as { ids: [...] }.` });
  }
  const notes = await getCircNotes(ids);
  res.set("Cache-Control", "no-store");
  res.json({ notes: Object.fromEntries(notes) });
});

app.use((err, req, res, next) => {
  if (err.type === "entity.too.large" || err.type === "entity.parse.failed") {
    return res.status(err.status).json({ error: err.message });
  }
  console.error(err);
  res.status(500).json({ error: "Internal server error." });
});

app.listen(PORT, () => {
  console.log(`Send List Builder running at http://localhost:${PORT}`);
  console.log(`Circ notes: the newest .txt file in ${NOTES_DIR} is imported (checked hourly).`);
  startNotesImport();
});
