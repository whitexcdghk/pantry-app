// Starts a private copy of the app (own port, own empty database) and a stand-in for Open Food Facts.
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, rmSync, readdirSync, readFileSync, existsSync, cpSync, renameSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..'), wrangler = join(root, 'node_modules/wrangler/bin/wrangler.js');
const freePort = () => new Promise(ok => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

// Building an empty database takes seconds, so one is kept per version of the migrations and copied.
function emptyDatabase(state, opts) {
  const files = readdirSync(join(root, 'migrations')).sort(), key = createHash('sha256');
  for (const f of files) key.update(f).update(readFileSync(join(root, 'migrations', f)));
  key.update(readFileSync(join(root, 'wrangler.jsonc')));   // the local copy is filed under the database id
  const kept = join(root, '.wrangler', 'test-empty-' + key.digest('hex').slice(0, 16));
  if (!existsSync(kept)) {
    const made = state + '-new';
    execFileSync(process.execPath, [wrangler, 'd1', 'migrations', 'apply', 'pantry', '--local', '--persist-to', made], { ...opts, stdio: 'pipe' });
    mkdirSync(join(root, '.wrangler'), { recursive: true });
    cpSync(made, kept + '-' + process.pid, { recursive: true });
    try { renameSync(kept + '-' + process.pid, kept); } catch { rmSync(kept + '-' + process.pid, { recursive: true, force: true }); }
  }
  cpSync(kept, state, { recursive: true });
}

// extra.config picks the Worker; extra.sql fills its database first; extra.state shares another copy's database.
export async function start(vars = {}, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pantry-test-')), calls = [];
  const facts = {
    '8076800195057': { product_name: 'Spaghetti n.5', brands: 'Barilla, Other', quantity: '500 g', categories_tags: ['en:cereals-and-potatoes', 'en:pastas'] },
    '8005510000122': { product_name: 'Olio extra vergine di oliva', brands: 'Monini', quantity: '1 l', categories_tags: ['en:olive-oils'] },
    '8002670007503': { product_name: 'Fresh milk', product_name_it: 'Latte fresco intero', brands: 'Centrale', quantity: '1 l', categories_tags: ['en:dairies', 'en:milks'] },
  };
  const ai = { reply: null, second: undefined, third: undefined, thirdAsked: 0, late: 0, asked: [], named: [], names: {} };   // stands in for Cloudflare's AI, which reads the expiry dates; second: when the other model answers something else
  const off = createServer((q, a) => {
    if (q.url === '/ai/names') { let b = ''; return q.on('data', d => b += d).on('end', () => { const said = JSON.parse(JSON.parse(b).messages[0].content.match(/called (".*?")\. /)[1]); ai.named.push(said); a.setHeader('Content-Type', 'application/json').end(JSON.stringify({ choices: [{ message: { content: ai.names[said] ? '```json\n' + JSON.stringify(ai.names[said]) + '\n```' : 'Sorry' } }] })); }); }
    if (q.url.startsWith('/ai?')) { let b = ''; return q.on('data', d => b += d).on('end', () => { ai.asked.push(JSON.parse(b)); const other = q.url.includes('gemma'), third = q.url.includes('merged'); if (third) ai.thirdAsked++; setTimeout(() => a.setHeader('Content-Type', 'application/json').end(JSON.stringify(third && ai.third !== undefined ? ai.third : other && ai.second !== undefined ? ai.second : ai.reply)), other ? ai.late : 0); }); }
    calls.push(q.url);
    if (extra.routes?.[q.url]) return a.setHeader('Content-Type', 'application/json').end(JSON.stringify(extra.routes[q.url]));
    const code = q.url.match(/product\/(\d+)/)?.[1];
    if (code === '4006381333931') return a.writeHead(503).end();
    a.writeHead(facts[code] ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify(facts[code] ? { status: 1, product: facts[code] } : { status: 0 }));
  });
  await new Promise(ok => off.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${off.address().port}`, port = await freePort();
  writeFileSync(join(dir, 'env'), Object.entries({ ACCESS_AUD: '', ALLOWED_EMAILS: 'me@example.test,you@example.test', DEV_USER: 'me@example.test', ACCESS_CERTS_URL: base + '/certs', OFF_BASE: base, AI_STUB: base + '/ai', ...vars }).map(([k, v]) => `${k}="${v}"`).join('\n'));
  const state = extra.state || join(dir, 'state'), opts = { cwd: root, env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } };
  if (!extra.state) emptyDatabase(state, opts);
  if (extra.sql) execFileSync(process.execPath, [wrangler, 'd1', 'execute', 'pantry', '--local', '--persist-to', state, '--command', extra.sql], { ...opts, stdio: 'pipe' });
  const p = spawn(process.execPath, [wrangler, 'dev', ...(extra.online ? [] : ['--local']), '-c', extra.config || 'wrangler.jsonc', '--port', port, '--ip', '127.0.0.1', '--local-upstream', `127.0.0.1:${port}`, '--inspector-port', '0', '--persist-to', state, '--env-file', join(dir, 'env')], opts);
  let log = ''; p.stdout.on('data', d => log += d); p.stderr.on('data', d => log += d);
  const url = `http://127.0.0.1:${port}`;
  for (const began = Date.now(); ;) {      // this Mac has once needed 55 seconds just to load wrangler
    try { await fetch(url + '/api/state'); break; } catch { if (Date.now() - began > 90_000) { off.close(); p.kill('SIGTERM'); throw new Error('did not start:\n' + log); } await new Promise(r => setTimeout(r, 200)); }
  }
  const stop = async () => { off.close(); off.closeAllConnections(); const ended = new Promise(r => p.once('exit', r)); p.kill('SIGTERM'); await Promise.race([ended, new Promise(r => setTimeout(r, 5000))]); if (p.exitCode === null) p.kill('SIGKILL'); rmSync(dir, { recursive: true, force: true }); };
  const post = async (path, body, headers = {}) => { const r = await fetch(url + '/api/' + path, { method: 'POST', headers: { Origin: url, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const state_ = async () => (await fetch(url + '/api/state')).json();
  return { url, post, state: state_, database: state, stop, calls, ai, log: () => log };
}
export function checks(name) {
  let n = 0, failed = 0;
  return { is: (what, got, want) => { n++; if (JSON.stringify(got) !== JSON.stringify(want)) { failed++; console.log(`FAIL ${name}: ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`); } },
    end: () => { console.log(`${name}: ${n - failed}/${n} passed`); process.exitCode = failed ? 1 : 0; } };
}
