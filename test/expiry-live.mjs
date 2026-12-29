// The real app with Cloudflare's real AI, on photos already cropped by expiry-bench.mjs: node test/expiry-live.mjs RESULTS.json COUNT
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { start } from './server.mjs';
const [file, count] = process.argv.slice(2);              // needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID
const s = await start({ AI_STUB: '' }, { online: true });
try {
  for (const r of JSON.parse(readFileSync(file, 'utf8')).slice(-count)) {
    const t0 = Date.now(), v = await s.post('expiry', { photo: 'data:image/jpeg;base64,' + readFileSync(join(dirname(file), r.file), 'base64') });
    console.log(r.file, '| printed', r.printed, '|', v.status, v.sure ? 'sure' : 'not sure', v.dates?.map(d => d.on).join(', ') || v.error || 'none', '|', Date.now() - t0, 'ms');
  }
} catch (e) { console.log(String(e), s.log().slice(-1500)); } finally { await s.stop(); }
