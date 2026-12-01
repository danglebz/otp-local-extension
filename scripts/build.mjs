// Bundles the extension into dist/ with esbuild and copies static assets.
//   node scripts/build.mjs           production build
//   node scripts/build.mjs --watch   rebuild on change, with inline source maps
import * as esbuild from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src');
const dist = path.join(root, 'dist');
const watch = process.argv.includes('--watch');

async function copyStatic() {
  await mkdir(path.join(dist, 'popup'), { recursive: true });
  await cp(path.join(src, 'icons'), path.join(dist, 'icons'), { recursive: true });
  for (const file of ['popup/popup.html', 'popup/popup.css']) {
    await cp(path.join(src, file), path.join(dist, file));
  }
  // package.json is the single source of truth for the version.
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const manifest = JSON.parse(await readFile(path.join(src, 'manifest.json'), 'utf8'));
  manifest.version = pkg.version;
  await writeFile(path.join(dist, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

/** @type {esbuild.BuildOptions} */
const options = {
  absWorkingDir: root,
  entryPoints: {
    background: 'src/background.ts',
    'popup/popup': 'src/popup/main.ts',
  },
  outdir: dist,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome116',
  // Not minified: extensions are easier to audit, and the size gain is negligible.
  minify: false,
  // keepNames would inject a helper into fillOtpInPage, which Chrome serialises on its own.
  keepNames: false,
  sourcemap: watch ? 'inline' : false,
  legalComments: 'none',
  logLevel: 'info',
  plugins: [
    {
      name: 'copy-static',
      setup(build) {
        build.onEnd(async (result) => {
          if (result.errors.length === 0) await copyStatic();
        });
      },
    },
  ],
};

await rm(dist, { recursive: true, force: true });
if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log('Watching src/ — reload the extension in chrome://extensions after changes.');
} else {
  await esbuild.build(options);
}
