#!/usr/bin/env node
// Puts the downlink server's dashboard key (DASH_KEY) on the site, encrypted with the site password like
// every data file (site/downlink-key.enc.json), so anyone who can unlock the dashboard can queue
// downlinks from the V12 page without a key of their own. Run it again after changing SITE_PASSWORD or
// the server's DASH_KEY. It asks for the site password itself and checks it against the stored frames.
//   node scripts/downlink-key.mjs [keys file, default ~/.custos-keys/downlink-keys.env]
// Then commit site/downlink-key.enc.json and push.
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { encrypt, decrypt } from './sitecrypto.mjs';

const keysPath = process.argv[2] || join(homedir(), '.custos-keys', 'downlink-keys.env');
const die = m => { console.error('ERROR: ' + m); process.exit(1); };
const env = await readFile(keysPath, 'utf8').catch(() => die(`cannot read ${keysPath}`));
const dashKey = (env.match(/^DASH_KEY=(\S+)/m) || [])[1];
if (!dashKey) die(`no DASH_KEY= line in ${keysPath}`);

async function askPassword() {
  if (process.env.SITE_PASSWORD) return process.env.SITE_PASSWORD;
  if (!process.stdin.isTTY) die('run this in a terminal so it can ask for the site password');
  process.stdout.write('Site password: ');
  process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
  return new Promise(res => {
    let pw = '';
    process.stdin.on('data', function on(ch) {
      for (const c of ch) {
        if (c === '\r' || c === '\n') { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', on); process.stdout.write('\n'); return res(pw); }
        if (c === '\u0003') { process.stdout.write('\n'); process.exit(130); }
        if (c === '\u007f') pw = pw.slice(0, -1); else pw += c;
      }
    });
  });
}
const PASSWORD = await askPassword();

// Check the password: it must open the frames the site already stores
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const wt = await mkdtemp(join(tmpdir(), 'custos-key-'));
try {
  git('fetch', '-q', 'origin', 'frames');
  git('worktree', 'add', '-q', '--force', '--detach', wt, 'origin/frames');
  const files = git('-C', wt, 'ls-files', 'frames').split('\n').filter(f => f.endsWith('.enc.json'));
  if (!files.length) die('no stored frames to check the password against');
  try { await decrypt(await readFile(join(wt, files[0]), 'utf8'), PASSWORD); }
  catch { die('that is not the site password (it does not open the stored frames)'); }
} finally {
  try { git('worktree', 'remove', '--force', wt); } catch {}
  await rm(wt, { recursive: true, force: true });
}

await writeFile('site/downlink-key.enc.json', await encrypt({ key: dashKey }, PASSWORD));
console.log('Wrote site/downlink-key.enc.json. Commit it and push; the V12 page then queues downlinks without a key.');
