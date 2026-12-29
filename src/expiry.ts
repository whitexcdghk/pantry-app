// Reads the expiry date from a photo with Cloudflare's own AI. The photo is used once and not stored.
import { choose, type Reading } from './dates.ts';

export const PROMPT = `This is a photo of food packaging. Copy every date that is printed or stamped on it, exactly as it appears, character by character. Do not translate, reorder, complete or correct anything.
Dates may be made of dots, embossed, faint, upside down or next to a batch number. A batch number or a time is not a date. If a character cannot be read, leave that date out. If there is no date, give an empty list.
"role" is "expiry" when the text beside it says so (scad., da consumarsi entro, preferibilmente entro, best before, use by, EXP, BB, TMC, MHD) or when it is the only date, "production" when it says produced, packed, prod., conf., MFG or PRD, and otherwise "unknown".
Answer only with JSON: {"dates":[{"text":"...","role":"expiry"}]}`;

export function request(photo: string): Record<string, unknown> {
  return { messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: photo } }, { type: 'text', text: PROMPT }] }],
    temperature: 0, max_completion_tokens: 400, chat_template_kwargs: { enable_thinking: false } };
}

// The models wrap their answer in different ways, and sometimes add words around the JSON.
export function answer(v: unknown): { text: string; role: string }[] {
  const o = v as { response?: unknown; choices?: { message?: { content?: unknown } }[] } | null;
  let said = o?.choices?.[0]?.message?.content ?? o?.response;
  if (typeof said === 'string') { const m = said.match(/\{[\s\S]*\}/); try { said = JSON.parse(m?.[0] ?? ''); } catch { throw new Error('the answer was not JSON'); } }
  const dates = (said as { dates?: unknown } | null)?.dates;
  if (!Array.isArray(dates)) throw new Error('the answer had no dates');
  return dates.slice(0, 10).filter(d => typeof d?.text === 'string').map(d => ({ text: d.text.slice(0, 40), role: String(d.role) }));
}

// Two models read the same photo. In a test on 148 real packs each made a few mistakes (2 and 4), but whenever
// they agreed the date was right. So only then it is called sure. When they differ, the first model also reads a copy
// with the dots of ink-jet dates merged (made by the page, public/merge.js): alone that copy reads worse (81 of 90
// against 88), but as a third opinion it settled all 3 disagreements correctly, and read the dotted pack the others missed.
const WAIT = 25_000, SECOND = 6000;                       // for an answer; for the second one after the first
export interface Read { dates: Reading[]; sure: boolean; likely: boolean }
export async function readPhoto(env: Env & { AI_STUB?: string }, photo: string, today: string, merged?: string): Promise<Read> {
  const asked = Date.now(), models = env.EXPIRY_MODELS.split(',');
  const log: Record<string, unknown> = {};
  const one = async (model: string, image: string, tag = model): Promise<Reading[]> => {
    const body = request(image);
    try {
      const v = env.AI_STUB                               // only in tests
        ? await (await fetch(`${env.AI_STUB}?${tag}`, { method: 'POST', body: JSON.stringify(body) })).json()
        : await env.AI.run(model as Parameters<Ai['run']>[0], body as never, { signal: AbortSignal.timeout(WAIT) });
      const found = answer(v); log[tag] = { ms: Date.now() - asked, found };
      return choose(found, today);
    } catch (e) { log[tag] = { ms: Date.now() - asked, error: String(e).slice(0, 300) }; throw e; }
  };
  const all = models.map(m => one(m, photo)), done = Promise.allSettled(all);
  let timer: ReturnType<typeof setTimeout> | null = null;
  await Promise.any(all).catch(() => {});                 // both failing is dealt with below
  const got = await Promise.race([done, new Promise<null>(ok => { timer = setTimeout(() => ok(null), SECOND); })]);
  if (timer) clearTimeout(timer);
  const lists = got ? got.flatMap(r => r.status === 'fulfilled' ? [r.value] : []) : await Promise.any(all).then(l => [l], () => []);
  const sure = lists.length === models.length && !!lists[0].length && lists.every(l => l[0]?.on === lists[0][0].on);
  let third: Reading[] = [];
  if (!sure && merged) third = await one(models[0], merged, models[0] + '&merged').catch(() => []);
  if (!lists.length && !third.length) { console.error(JSON.stringify({ msg: 'expiry photo', log })); throw new Error('no model answered'); }
  // Two readings of three that agree come first.
  const firsts = [...lists, third].map(l => l[0]?.on).filter(Boolean), likely = !sure && !!third[0] && firsts.filter(x => x === third[0].on).length >= 2;
  const dates: Reading[] = [];
  for (const r of [...(likely ? third.slice(0, 1) : []), ...lists.flatMap(l => l.slice(0, 1)), ...third.slice(0, 1), ...lists.flatMap(l => l.slice(1))]) if (!dates.some(d => d.on === r.on)) dates.push(r);
  console.log(JSON.stringify({ msg: 'expiry photo', ms: Date.now() - asked, sure, likely, dates, log }));
  return { dates: dates.slice(0, 3), sure, likely };
}
