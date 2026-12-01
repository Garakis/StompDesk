// Copies the model data StompDesk needs out of your own HX Edit install into
// public/catalog.local.json (gitignored: it is Line 6's data, never commit or publish it).
//   node scripts/import-catalog.mjs ["/Applications/Line6/HX Edit.app"]
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const app = process.argv[2] || '/Applications/Line6/HX Edit.app'
const res = join(app, 'Contents', 'Resources')
if (!existsSync(join(res, 'Helix.sym'))) {
  console.error(`Helix.sym não encontrado em ${res}. Passe o caminho do HX Edit.app.`)
  process.exit(1)
}
const files = {}
for (const f of readdirSync(res)) {
  if (f === 'Helix.sym' || f === 'HX_ModelCatalog.json' || f.endsWith('.models')) files[f] = readFileSync(join(res, f), 'utf8')
}
const version = (readFileSync(join(app, 'Contents', 'Info.plist'), 'utf8').match(/CFBundleShortVersionString<\/key>\s*<string>([^<]+)/) || [])[1]
writeFileSync('public/catalog.local.json', JSON.stringify({ source: `HX Edit ${version ?? ''}`.trim(), files }))
console.log(`ok: ${Object.keys(files).length} arquivos do HX Edit ${version ?? ''} -> public/catalog.local.json`)
