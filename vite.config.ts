import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  const buildId =
    process.env.FLUENTRA_BUILD_ID?.trim() ||
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    define: {
      __FLUENTRA_BUILD_ID__: JSON.stringify(buildId),
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'fluentra-build-meta',
        apply: 'build',
        transformIndexHtml(html: string): string {
          const metaTag = `<meta name="fluentra-build" content="${buildId}" />`;
          if (html.includes('name="fluentra-build"')) {
            return html.replace(/<meta\s+name="fluentra-build"[^>]*>/i, metaTag);
          }
          return html.replace('</head>', `    ${metaTag}\n  </head>`);
        },
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(__dirname, 'dist');
          if (fs.existsSync(distDir)) {
            fs.writeFileSync(
              path.join(distDir, 'build-meta.json'),
              JSON.stringify({ buildId, builtAt: new Date().toISOString() }, null, 2),
              'utf8'
            );
          }
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    // Pre-bundle all client dependencies together at boot so lazy routes
    // (with HMR disabled) cannot trigger mid-session re-optimization that
    // splits React across mismatched .vite/deps?v= hashes.
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        'framer-motion',
        'recharts',
        'firebase/app',
        'firebase/auth',
        'firebase/firestore',
        'livekit-client',
        'jspdf',
      ],
    },
    resolve: {
      dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      target: ['es2020', 'safari14', 'chrome87'],
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
