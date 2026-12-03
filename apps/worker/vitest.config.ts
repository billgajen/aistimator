import { defineConfig } from 'vitest/config'
import path from 'path'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/index.ts'],
    },
  },
  resolve: {
    alias: {
      // T-226: modules kept out of the package's index (countries: its data must not reach the customer's pages)
      '@qolumns/shared/src': path.resolve(__dirname, '../../packages/shared/src'),
      '@qolumns/shared': path.resolve(__dirname, '../../packages/shared/src'),
    },
  },
})
