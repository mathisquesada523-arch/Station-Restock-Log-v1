import process from 'node:process'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  if (mode === 'demo') {
    const ref = process.env.DEMO_PROJECT
    if (ref !== 'zcvemhmzupaizenvkmlm'
      || process.env.VITE_SUPABASE_URL !== 'https://' + ref + '.supabase.co'
      || !process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_')
      || process.env.VITE_TEST_COPY !== '1') throw Error('Explicit isolated demo settings required')
  }
  return {
    build: mode === 'demo' ? { outDir: 'supabase/testcopy/admin-demo/site' } : {},
    plugins: [react()],
  }
})
