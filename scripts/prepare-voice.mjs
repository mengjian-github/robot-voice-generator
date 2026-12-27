// Build-only. Copy the locked voice engine and its license into the site's own static files.
import { resolve, sep, dirname } from 'node:path';
import { lstat, readFile, mkdir, realpath, writeFile } from 'node:fs/promises';
const root = await realpath(resolve(import.meta.dirname, '..'));
const out = resolve(root, 'public/robot-voice/v1');
const wasm = 'f975276f4f2a6de78613f197533aac2167d181b77020866d142d594bcc2a0e80';
async function directory(dir) {
  if (dir === root) return;
  if (!dir.startsWith(root + sep)) throw Error('Invalid voice directory');
  await directory(dirname(dir));
  try { await mkdir(dir); } catch (err) { if (err.code !== 'EEXIST') throw err; }
  if (!(await lstat(dir)).isDirectory()) throw Error('Invalid voice output');
}
async function stage(source, name) {
  const src = resolve(root, 'node_modules', source);
  const dest = resolve(out, name);
  if (!(await lstat(src)).isFile() || await realpath(src) !== src || !dest.startsWith(out + sep)) throw Error('Invalid voice file');
  const data = await readFile(src);
  if (name === 'flite.wasm') {
    const hash = Buffer.from(await globalThis.crypto.subtle.digest('SHA-256', data)).toString('hex');
    if (hash !== wasm) throw Error('Voice engine version mismatch');
  }
  await directory(dirname(dest));
  const old = await lstat(dest).catch(err => { if (err.code !== 'ENOENT') throw err; });
  if (old && (!old.isFile() || old.nlink !== 1)) throw Error('Invalid voice output file');
  if (!old || !data.equals(await readFile(dest))) await writeFile(dest, data);
}
await stage('@echogarden/flite-wasi/flite.wasm', 'flite.wasm');
await stage('@echogarden/flite-wasi/COPYING', 'COPYING.txt');
