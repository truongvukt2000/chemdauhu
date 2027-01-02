import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => ({
  base: './',
  // Test runs load fresh files on every visit but never reload a page in the middle of a check.
  server: mode === 'e2e' ? { hmr: false } : undefined,
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'three-core', test: /three\/build\/three\.core/ },
            { name: 'three-renderer', test: /three\/build\/three\.module/ },
          ],
        },
      },
    },
  },
}))
