// Docusaurus writes small scripts inside its pages (light/dark theme). Sika's security policy
// (script-src 'self') refuses those: after the build, they are moved to files of their own, so
// the policy stays as strict as it is, on the Node server and on Netlify alike.
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const INLINE = /<script(?![^>]*\ssrc=)(?![^>]*application\/(?:ld\+)?json)[^>]*>([\s\S]*?)<\/script>/g;

export default function externalScripts() {
  return {
    name: 'sika-external-scripts',
    async postBuild({ outDir, baseUrl }) {
      const pages = (await readdir(outDir, { recursive: true })).filter((f) => f.endsWith('.html'));
      const files = new Map();
      for (const page of pages) {
        const file = path.join(outDir, page);
        const html = await readFile(file, 'utf8');
        const out = html.replace(INLINE, (tag, code) => {
          if (!code.trim()) return tag;
          const name = `inline.${createHash('sha256').update(code).digest('hex').slice(0, 10)}.js`;
          files.set(name, code);
          return `<script src="${baseUrl}assets/js/${name}"></script>`;
        });
        if (out !== html) await writeFile(file, out);
      }
      for (const [name, code] of files) await writeFile(path.join(outDir, 'assets/js', name), code);
    },
  };
}
