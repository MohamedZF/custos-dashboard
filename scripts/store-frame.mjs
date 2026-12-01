#!/usr/bin/env node
// Adds Sigfox frames to the encrypted frame store: one from the backend's callback (a GitHub
// repository_dispatch), or a list given by hand (workflow_dispatch, for frames the callback missed).
// Store: FRAMES_DIR/<ID>/<YYYY-MM>.enc.json (UTC month of the frame) = { device, month, frames: [{ time,
// seq, data, rssi, snr, station }] }, kept for good. A tag's old single file FRAMES_DIR/<ID>.enc.json
// (before 1 Dec 2026, which kept 62 days) is split into months the next time a frame of that tag arrives.
// Env: PAYLOAD (the dispatch's client_payload, or a JSON list of frames like it), SITE_PASSWORD, FRAMES_DIR (default _frames/frames).
// Frames from devices not in sigfox_tags.txt are ignored; repeats of a frame are stored once.
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { encrypt, decrypt, sigfoxTags, normId } from './sitecrypto.mjs';

const OUT = process.env.FRAMES_DIR || '_frames/frames';
const PASSWORD = process.env.SITE_PASSWORD || '';
function fail(msg) { console.error('ERROR: ' + msg); if (process.env.GITHUB_ACTIONS) console.log('::error::' + msg); process.exit(1); }
if (!PASSWORD) fail('SITE_PASSWORD is not set. Add it as a repository secret.');

let p;
try { p = JSON.parse(process.env.PAYLOAD || ''); } catch (e) { fail('The callback body is not JSON. Check the Sigfox callback body.'); }
// One frame (the callback), or a list of them (frames added by hand: "Run workflow" on Store Sigfox frame)
if (typeof p === 'string') { try { p = JSON.parse(p); } catch (e) { fail('The frames given are not JSON.'); } }
const list = Array.isArray(p) ? p : [p];
if (!list.length) fail('No frames given.');
const num = v => (v === null || v === undefined || v === '' || isNaN(+v) ? null : +v);
const tags = await sigfoxTags();
const byDev = new Map();
for (const q of list) {
  const f = {
    time: num(q.time), seq: num(q.seq), data: String(q.data ?? '').toLowerCase(),
    rssi: num(q.rssi), snr: num(q.snr), station: /^[0-9A-Fa-f]{1,8}$/.test(String(q.station ?? '')) ? String(q.station).toUpperCase() : null,
  };
  const dev = normId(q.device ?? '');
  if (!/^[0-9A-F]{1,8}$/.test(dev)) fail(`Bad device ID in the callback: ${JSON.stringify(q.device)}`);
  if (!f.time || f.time < 1.6e9 || f.time > Date.now() / 1000 + 3600) fail(`Bad time in the callback: ${JSON.stringify(q.time)} (expected Unix seconds)`);
  if (!/^([0-9a-f]{2}){0,12}$/.test(f.data)) fail(`Bad data in the callback: ${JSON.stringify(q.data)}`);
  if (!tags.some(t => t.id === dev)) { console.log(`Frame from ${dev} ignored: not in sigfox_tags.txt`); continue; }
  if (!byDev.has(dev)) byDev.set(dev, []);
  byDev.get(dev).push(f);
}

const monthOf = t => new Date(t * 1000).toISOString().slice(0, 7);
async function openStore(file, dev) {
  try { return await decrypt(await readFile(file, 'utf8'), PASSWORD); }
  catch (e) { if (e.code !== 'ENOENT') fail(`Could not open ${file} (has SITE_PASSWORD changed?): ${e.message}`); }
  return null;
}
for (const [dev, frames] of byDev) {
  const dir = join(OUT, dev);
  await mkdir(dir, { recursive: true });
  // The old single file: its frames go into the month files with the new ones
  const legacyFile = join(OUT, `${dev}.enc.json`);
  const legacy = await openStore(legacyFile, dev);
  const incoming = [...(legacy?.frames || []), ...frames.map(f => ({ ...f, isNew: true }))];
  const byMonth = new Map();
  for (const f of incoming) {
    const m = monthOf(f.time);
    if (!byMonth.has(m)) byMonth.set(m, []);
    byMonth.get(m).push(f);
  }
  for (const [month, list] of byMonth) {
    const file = join(dir, `${month}.enc.json`);
    const store = (await openStore(file, dev)) || { device: dev, month, frames: [] };
    let added = 0;
    for (const { isNew, ...f } of list) {
      if (store.frames.some(x => x.time === f.time && x.seq === f.seq)) {
        if (isNew) console.log(`${dev}: frame seq ${f.seq} already stored`);
        continue;
      }
      store.frames.push(f); added++;
      if (isNew) console.log(`${dev}: stored frame seq ${f.seq} at ${new Date(f.time * 1000).toISOString()} (${f.data || 'no data'})`);
    }
    if (!added) continue;
    store.frames.sort((a, b) => a.time - b.time);
    await writeFile(file, await encrypt(store, PASSWORD));
    console.log(`${dev}: ${month} has ${store.frames.length} frames`);
  }
  if (legacy) {
    await unlink(legacyFile);
    console.log(`${dev}: the old single file (${legacy.frames.length} frames) is now split into months`);
  }
}
