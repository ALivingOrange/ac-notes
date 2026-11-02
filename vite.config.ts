import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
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
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
      },
    }),
  ],
});
