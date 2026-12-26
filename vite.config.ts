import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { fillServiceWorker, versionOf } from './src/sw/fill.ts'

/** Emits sw.js with every built file (lazy chunks and public/ included) and a version that changes with any content. */
function serviceWorker(): Plugin {
  return {
    name: 'raqib-sw',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const publicDir = path.resolve(import.meta.dirname, 'public')
      const content = new Map<string, string | Uint8Array>()
      for (const [name, out] of Object.entries(bundle)) content.set(name, out.type === 'chunk' ? out.code : out.source)
      for (const f of readdirSync(publicDir, { recursive: true }).map(String)) {
        const file = path.join(publicDir, f)
        if (statSync(file).isFile()) content.set(f.split(path.sep).join('/'), readFileSync(file))
      }
      // the link preview picture and the licence list are not part of the app's pages: phones don't keep them
      const online = ['sw.js', 'brand/link-preview.png', 'third-party-licences.txt']
      const files = [...content.keys()].filter((f) => !online.includes(f) && !f.endsWith('.map')).sort()
      const version = versionOf(files.flatMap((f) => [f, content.get(f)!]))
      const template = readFileSync(path.resolve(import.meta.dirname, 'src/sw/sw.js'), 'utf8')
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: fillServiceWorker(template, files, version) })
    },
  }
}

/**
 * Content-Security-Policy as a meta tag (GitHub Pages can't send headers), built site only: Vite's dev server needs
 * inline scripts. No inline or third-party scripts; network only to this origin and Supabase. 'self' is the app's own address.
 * Inline styles stay allowed (React style props, Radix).
 */
function csp(supabaseUrl: string | undefined): Plugin {
  const policy = [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
    `connect-src 'self'${supabaseUrl ? ` ${new URL(supabaseUrl).origin}` : ''}`,
    // pictures (profile photos) come from Supabase Storage as signed links
    `img-src 'self' data: blob:${supabaseUrl ? ` ${new URL(supabaseUrl).origin}` : ''}`, "font-src 'self' data:", "worker-src 'self'", "manifest-src 'self'",
    "object-src 'none'", "base-uri 'self'", "form-action 'self'",
  ].join('; ')
  return {
    name: 'raqib-csp',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' },
      // the first data request skips its connection setup
      ...(supabaseUrl ? [{ tag: 'link', attrs: { rel: 'preconnect', href: new URL(supabaseUrl).origin, crossorigin: '' }, injectTo: 'head' as const }] : []),
    ],
  }
}

export default defineConfig(({ mode }) => ({
  // Relative base + HashRouter: works on any GitHub Pages path, no 404 on refresh.
  base: './',
  plugins: [react(), tailwindcss(), serviceWorker(), csp(loadEnv(mode, import.meta.dirname, 'VITE_').VITE_SUPABASE_URL)],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  build: {
    rolldownOptions: {
      output: {
        // Libraries in files of their own: they rarely change, so after an update the service worker keeps them
        // (their names follow their content) and only the app's own files are downloaded again.
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/ },
            { name: 'supabase', test: /node_modules[\\/](@supabase|iceberg-js|tslib)[\\/]/ },
            // icons stay with the pages that use them
            { name: 'ui', test: /node_modules[\\/](?!lucide-react[\\/])/ },
          ],
        },
      },
    },
  },
}))
