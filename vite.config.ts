import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/** After the build, tell the service worker which files make up the game, so it can store them all for offline play. */
function offline(): Plugin {
  let out = 'dist';
  return {
    name: 'offline-file-list',
    apply: 'build',
    configResolved(c) {
      out = c.build.outDir;
    },
    closeBundle() {
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const f of readdirSync(dir)) {
          const p = join(dir, f);
          if (statSync(p).isDirectory()) walk(p);
          else files.push(relative(out, p).split('\\').join('/'));
        }
      };
      walk(out);
      const list = files.filter((f) => f !== 'sw.js' && f !== 'index.html').sort();
      const hash = createHash('sha256');
      for (const f of [...list, 'index.html']) hash.update(f).update(readFileSync(join(out, f)));
      const sw = join(out, 'sw.js');
      const src = readFileSync(sw, 'utf8')
        .replace("'__VERSION__'", JSON.stringify(hash.digest('hex').slice(0, 12)))
        .replace("['__ASSETS__']", JSON.stringify(['./', ...list]));
      writeFileSync(sw, src);
    },
  };
}

// Relative base so the build works from any sub-path (e.g. GitHub Pages).
export default defineConfig({
  base: './',
  plugins: [react(), offline()],
  build: { target: 'es2020', chunkSizeWarningLimit: 900, rollupOptions: { input: { main: 'index.html', atc: 'atc/index.html' } } },
});
