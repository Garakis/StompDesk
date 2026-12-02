/// <reference types="vitest/config" />
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * public/catalog.local.json is Line 6's data (scripts/import-catalog.mjs builds it from the
 * installed HX Edit). The dev server serves it, but it must never end up in a build that gets
 * published, so it is removed from the output after Vite copies public/.
 */
function dropLocalCatalog(): Plugin {
  let outDir = 'dist'
  return {
    name: 'drop-local-catalog',
    apply: 'build',
    configResolved(c) { outDir = c.build.outDir },
    writeBundle() { rmSync(join(outDir, 'catalog.local.json'), { force: true }) },
  }
}

export default defineConfig({ plugins: [react(), dropLocalCatalog()], server: { port: 5199 },
  test: { setupFiles: ['src/lib/__tests__/setup.ts'] },
})
