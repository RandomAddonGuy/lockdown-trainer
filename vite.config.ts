import { defineConfig, type Plugin } from 'vitest/config';
import three from './node_modules/three/package.json' with { type: 'json' };

/**
 * `vite build --mode artifact` (npm run build:artifact) makes a preview for a claude.ai artifact in
 * dist-artifact/: its frame allows scripts only from a few CDNs, so Three.js comes from jsDelivr
 * (the installed version, through an import map) instead of the bundle.
 */
function threeFromCdn(): Plugin {
  const cdn = `https://cdn.jsdelivr.net/npm/three@${three.version}/`;
  return {
    name: 'three-from-cdn',
    transformIndexHtml: (html) => ({
      html: html.replace(/^<!doctype html>/i, '<!DOCTYPE html>'),
      tags: [{
        tag: 'script', attrs: { type: 'importmap' }, injectTo: 'head-prepend',
        children: JSON.stringify({ imports: { three: `${cdn}build/three.module.js`, 'three/addons/': `${cdn}examples/jsm/` } }),
      }],
    }),
  };
}

// Relative base so the built site works from any sub-path (e.g. https://<user>.github.io/<repo>/).
export default defineConfig(({ mode }) => {
  const artifact = mode === 'artifact';
  return {
    base: './',
    plugins: artifact ? [threeFromCdn()] : [],
    // Three.js's WebGL renderer is most of the bundle (~150 kB gzipped); that's expected.
    build: {
      outDir: artifact ? 'dist-artifact' : 'dist', target: 'es2022', chunkSizeWarningLimit: 800,
      ...(artifact ? { modulePreload: { polyfill: false } } : {}),
      rolldownOptions: {
        // two pages: the Lockdown trainer (index) and the original puzzle
        input: { trainer: 'index.html', puzzle: 'puzzle.html' },
        ...(artifact ? { external: [/^three(\/.*)?$/] } : {}),
      },
    },
    test: { include: ['tests/**/*.test.ts'] },
  };
});
