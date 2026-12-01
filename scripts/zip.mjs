// Packs dist/ into otp-local-<version>.zip (run `pnpm zip`, which builds first).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
if (!existsSync(path.join(dist, 'manifest.json'))) {
  console.error('dist/ is missing — run `pnpm build` first.');
  process.exit(1);
}
const { version } = JSON.parse(readFileSync(path.join(dist, 'manifest.json'), 'utf8'));
const out = path.join(root, `otp-local-${version}.zip`);
rmSync(out, { force: true });
// The pinned "key" is kept: it only fixes the ID for unpacked installs. Remove it before
// uploading to the Chrome Web Store, which assigns its own ID.
execFileSync('zip', ['-qr', '-X', out, '.', '-x', '.*'], { cwd: dist, stdio: 'inherit' });
console.log(`Wrote ${path.relative(root, out)}`);
