import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Bản thử trên máy (e2e): thêm quyền cố định cho máy thử localhost để khỏi cần bấm cấp quyền. KHÔNG phát hành bản này.
const e2e = process.argv.includes('--e2e');
const out = join(root, e2e ? 'dist-e2e' : 'dist');

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

// Mỗi điểm vào là một tệp tự đủ (content script không dùng được module); không tải mã từ xa.
await build({
  entryPoints: {
    background: join(root, 'src/background.ts'),
    'content-lo': join(root, 'src/content-lo.ts'),
    'content-ethv': join(root, 'src/content-ethv.ts'),
    options: join(root, 'src/options.ts'),
  },
  outdir: out,
  bundle: true,
  format: 'iife',
  target: 'chrome137',
  platform: 'browser',
  sourcemap: false,
  minify: false,
  legalComments: 'none',
  logLevel: 'info',
});

const manifest = JSON.parse(await readFile(join(root, 'src/manifest.json'), 'utf8'));
const versionSrc = await readFile(join(root, 'src/lib/version.ts'), 'utf8');
const declared = /EXTENSION_VERSION = '([^']+)'/.exec(versionSrc)?.[1];
if (declared !== manifest.version) {
  throw new Error(`Phiên bản không khớp: manifest ${manifest.version}, mã nguồn ${declared}`);
}
if (e2e) manifest.host_permissions = ['http://localhost/*', 'http://127.0.0.1/*'];
await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
await cp(join(root, 'src/options.html'), join(out, 'options.html'));
