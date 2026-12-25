// Builds the replay page alone into one self-contained file: dist-replay/ugas-replay.html.
// All JS and CSS are inlined by the small plugin below, so the file opens from disk or any URL.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const version = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version as string;

// Replaces the emitted <script src> and <link rel=stylesheet> tags with their content and drops
// the emitted files. `<\/script` and `<\/style` stay escaped so the text cannot close its tag early.
function inlineAll(): Plugin {
  return {
    name: 'ugas-inline-all',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const html = Object.values(bundle).find((f) => f.type === 'asset' && f.fileName.endsWith('.html'));
      if (!html || html.type !== 'asset') throw new Error('inline: no HTML in the bundle');
      let text = String(html.source);
      for (const [name, file] of Object.entries(bundle)) {
        if (file === html) continue;
        if (file.type === 'chunk') {
          if (!file.isEntry || file.dynamicImports.length || file.imports.length) {
            throw new Error(`inline: ${name} is not a lone entry chunk; the replay page must build to one chunk`);
          }
          const tag = new RegExp(`<script type="module"[^>]*src="[^"]*${escape(name)}"[^>]*></script>`);
          if (!tag.test(text)) throw new Error(`inline: no script tag for ${name}`);
          const code = file.code.replace(/<\/script/gi, '<\\/script');
          text = text.replace(tag, () => `<script type="module">${code}</script>`);
        } else if (name.endsWith('.css')) {
          const tag = new RegExp(`<link rel="stylesheet"[^>]*href="[^"]*${escape(name)}"[^>]*>`);
          if (!tag.test(text)) throw new Error(`inline: no link tag for ${name}`);
          const css = String(file.source).replace(/<\/style/gi, '<\\/style');
          text = text.replace(tag, () => `<style>${css}</style>`);
        } else {
          throw new Error(`inline: unexpected asset ${name}`);
        }
        delete bundle[name];
      }
      html.source = text;
      html.fileName = 'ugas-replay.html';
    },
  };
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export default defineConfig({
  plugins: [react(), inlineAll()],
  define: { __UGAS_VERSION__: JSON.stringify(version) },
  base: './',
  build: {
    target: 'es2023',
    outDir: fileURLToPath(new URL('./dist-replay', import.meta.url)),
    emptyOutDir: true,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: { input: fileURLToPath(new URL('./replay.html', import.meta.url)) },
  },
});
