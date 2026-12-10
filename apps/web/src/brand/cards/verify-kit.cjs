// Fails when a vendored kit file was edited by hand: compares each file with the hashes written by vendor-cards.cjs. Run in the consumer's CI: node <this file>.
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const locks = fs.readdirSync(__dirname).filter((f) => /^kit\.[a-z]+\.lock\.json$/.test(f));
let bad = locks.length ? 0 : 1;
for (const lock of locks) for (const [file, hash] of Object.entries(JSON.parse(fs.readFileSync(path.join(__dirname, lock), "utf8")))) {
  const p = path.join(__dirname, file);
  if (!fs.existsSync(p) || crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex") !== hash) { console.error(`drift: ${p} (edit _brand/cards in the workspace and re-vendor)`); bad++; }
}
if (!bad) console.log(`vendored kit unchanged (${locks.length} manifest(s))`);
process.exit(bad ? 1 : 0);
