import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// Serve fonts and decoding resources from the application itself, not a CDN.
const root = fileURLToPath(new URL('../', import.meta.url));
const source = join(root, 'node_modules', 'pdfjs-dist');
const target = join(root, 'public', 'pdfjs');
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(join(source, dir), join(target, dir), { recursive: true });
}
cpSync(join(source, 'LICENSE'), join(target, 'LICENSE'));
