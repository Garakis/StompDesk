/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({ plugins: [react()], server: { port: 5199 },
  test: { setupFiles: ['src/lib/__tests__/setup.ts'] },
})
