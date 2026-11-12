import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * No inline or foreign scripts, in the app's page and in blob: pages it opens
 * itself. Pages the browser opens (a blob: URL put in a new tab by hand) don't
 * inherit this, so it doesn't replace createImageUrl. Only in builds: the dev
 * server needs an inline script for hot reload.
 */
const CONTENT_SECURITY_POLICY = "script-src 'self'; object-src 'none'; base-uri 'self'";

function contentSecurityPolicy(): Plugin {
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: CONTENT_SECURITY_POLICY },
        injectTo: 'head-prepend',
      },
    ],
  };
}

export default defineConfig({
  define: {
    // Shown in bug reports. Vercel or Cloudflare Pages sets one of these when it builds.
    'import.meta.env.VITE_BUILD_ID': JSON.stringify(
      (process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.CF_PAGES_COMMIT_SHA)?.slice(0, 7) ?? 'dev',
    ),
  },
  build: {
    // The licenses of bundled dependencies ask that their notices ship with the app.
    // The service worker is built separately: public/service-worker-licenses.md covers it.
    license: { fileName: 'third-party-licenses.md' },
  },
  plugins: [
    contentSecurityPolicy(),
    react(),
    VitePWA({
      // The plugin injects a small script that registers the service worker,
      // so the app code does not need to know about it. A new version takes
      // over on the next page load.
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'Accessible Campaign Notes',
        short_name: 'AC Notes',
        description: 'Campaign notes for game masters.',
        theme_color: '#1f2933',
        background_color: '#1f2933',
        display: 'standalone',
        // The PNGs are rendered from favicon.svg. Browsers need 192px and
        // 512px PNG icons to offer installing the app.
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        // Precache everything the app needs so it works fully offline after first load.
        // That includes the license notices (md), which installed copies must carry too.
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest,md}'],
      },
    }),
  ],
});
