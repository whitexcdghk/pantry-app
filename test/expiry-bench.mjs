// Compares AI models on real expiry-date photos (ExpDate, Seker and Ahn, KIST, CC BY 4.0), cropped like the app does.
// node test/expiry-bench.mjs PHOTO_DIR COUNT MODEL...   (PHOTO_DIR holds annotations.json and images/)
// TURN=180 turns the photos, SMALL=200 makes them that wide first, as a bad photo would be.
// MERGE=1 prepares them as the app would with merged dots (public/merge.js).
import { readFileSync, mkdirSync, existsSync, writeFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const { TURN = '', SMALL = '', MERGE = '', LIMIT = '999' } = process.env;     // LIMIT: only the first ones, to spare the daily allowance
import { request, answer, PROMPT } from '../src/expiry.ts';
import { choose } from '../src/dates.ts';
const [dir, count, ...models] = process.argv.slice(2);
const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account } = process.env;
// Some models want the question in another shape.
const shaped = (m, photo) => { if (m.includes('moondream')) return { task: 'query', image: photo, question: PROMPT, reasoning: false }; const q = request(photo); if (m.includes('mistral')) delete q.chat_template_kwargs; return q; };
const TODAY = '2021-01-15', cut = join(tmpdir(), `pantry-bench${TURN}-${SMALL}${MERGE && '-merge'}`); mkdirSync(cut, { recursive: true });
// Printed the European way: day before month, or month and year.
const all = Object.entries(JSON.parse(readFileSync(join(dir, 'annotations.json'), 'utf8'))).flatMap(([file, v]) => {
  const e = v.ann.find(x => x.cls === 'exp'), t = e.transcription; if (/^\d{4}/.test(t) || /^[A-Z]{3}.\d\d.\d/.test(t) || t.length < 6) return [];
  const want = choose([{ text: t, role: 'expiry' }], TODAY)[0]?.on; return want ? [{ file, v, box: e.bbox, t, want }] : [];
});
const step = all.length / Math.min(all.length, Number(count)), pick = Array.from({ length: Math.min(all.length, Number(count)) }, (_, i) => all[Math.floor(i * step)]);
for (const p of pick) {
  // The answers of a few photos were noted on a turned copy: those cannot be cropped.
  const size = execFileSync('sips', ['-g', 'pixelWidth', join(dir, 'images', p.file)]).toString().match(/pixelWidth: (\d+)/)[1]; p.turned = Number(size) !== p.v.width; if (p.turned) continue;
  p.jpg = join(cut, p.file); if (existsSync(p.jpg)) continue;
  const [x1, y1, x2, y2] = p.box, w = Math.min(p.v.width, Math.round((x2 - x1) * 2.2)), h = Math.min(p.v.height, Math.round(w * .63));
  const x = Math.max(0, Math.min(p.v.width - w, Math.round((x1 + x2 - w) / 2))), y = Math.max(0, Math.min(p.v.height - h, Math.round((y1 + y2 - h) / 2)));
  execFileSync('sips', ['-c', h, w, '--cropOffset', y, x, join(dir, 'images', p.file), '-o', p.jpg].map(String), { stdio: 'pipe' });
  if (SMALL) execFileSync('sips', ['--resampleWidth', SMALL, '-s', 'formatOptions', '40', p.jpg], { stdio: 'pipe' });
  if (TURN) execFileSync('sips', ['-r', TURN, p.jpg], { stdio: 'pipe' });
}
const good = pick.filter(p => !p.turned).slice(0, Number(LIMIT));
if (MERGE) {      // through a real browser, with the app's own code
  const { launch } = await import('./browser.mjs');
  const b = await launch(), pg = await b.newPage();
  await pg.addScriptTag({ content: readFileSync(new URL('../public/merge.js', import.meta.url), 'utf8') });
  for (const p of good) {
    const out = p.jpg.replace(/\.jpg$/, '.m.jpg'); if (existsSync(out)) { p.jpg = out; continue; }
    const u = await pg.evaluate(async src => { const i = new Image(); i.src = src; await i.decode(); return mergeDots(i, i.width, i.height, 0, 0, i.width, i.height).toDataURL('image/jpeg', .9); }, 'data:image/jpeg;base64,' + readFileSync(p.jpg, 'base64'));
    writeFileSync(out, Buffer.from(u.split(',')[1], 'base64')); p.jpg = out;
  }
  await b.close();
}
console.log(`${good.length} of ${all.length} photos ${TURN && 'turned ' + TURN} ${SMALL && SMALL + ' wide'}`);
await Promise.all(models.map(async m => {
  const rows = [], todo = [...good];
  await Promise.all([1, 2, 3, 4].map(async () => {
    for (let p; (p = todo.shift());) {
      const t0 = Date.now(), row = { file: p.file, printed: p.t, want: p.want }; rows.push(row);
      try {
        const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${m}`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify(shaped(m, 'data:image/jpeg;base64,' + readFileSync(p.jpg, 'base64'))), signal: AbortSignal.timeout(40_000) });
        const v = await r.json(); if (!r.ok) throw new Error(JSON.stringify(v.errors).slice(0, 200));
        row.ms = Date.now() - t0; row.usage = v.result.usage ?? v.result.metrics; row.read = answer(v.result.answer ? { response: v.result.answer } : v.result); row.got = choose(row.read, TODAY).map(x => x.on);
      } catch (e) { row.error = String(e).slice(0, 220); }
      writeFileSync(join(cut, m.replace(/\W/g, '_') + '.json'), JSON.stringify(rows, null, 1));   // as it goes, so a stopped run is not wasted
    }
  }));
  const ok = rows.filter(r => r.got?.[0] === r.want).length, also = rows.filter(r => r.got?.slice(1).includes(r.want)).length, none = rows.filter(r => r.got && !r.got.length).length, err = rows.filter(r => r.error);
  const used = k => Math.round(rows.reduce((n, r) => n + (r.usage?.[k] || 0), 0) / rows.length);
  const ms = rows.map(r => r.ms).filter(Boolean).sort((a, b) => a - b);
  console.log(`${m}: right ${ok}, right as second choice ${also}, no date ${none}, wrong ${rows.length - ok - also - none - err.length}, errors ${err.length}; middle ${ms[ms.length >> 1]} ms, slowest ${ms.at(-1)} ms; tokens per photo ${used('prompt_tokens')} in, ${used('completion_tokens')} out${err.length ? '; ' + err[0].error : ''}`);
  writeFileSync(join(cut, m.replace(/\W/g, '_') + '.json'), JSON.stringify(rows, null, 1));
}));
