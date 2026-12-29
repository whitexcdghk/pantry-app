// The hidden Italian and English names of a product (products.aka), so that it is found in either language.
import { bump, moreNames, type Product } from './store';

const MODEL = '@cf/google/gemma-4-26b-a4b-it';
export const question = (name: string) => `A food product at home is called ${JSON.stringify(name)}. Translate what the product is into plain Italian and plain English, without brand or size. `
  + 'It must be exactly the same product, never a similar one or a wider group. If the name is used as it is in a language, such as mozzarella, keep it.\nAnswer only with JSON: {"it":"...","en":"..."}';

export function answer(v: unknown): string[] {
  const o = v as { response?: unknown; choices?: { message?: { content?: unknown } }[] } | null, said = o?.choices?.[0]?.message?.content ?? o?.response;
  const got = (typeof said === 'string' ? JSON.parse(said.match(/\{[\s\S]*\}/)?.[0] ?? 'null') : said) as { it?: unknown; en?: unknown } | null;
  return [got?.it, got?.en].filter((x): x is string => typeof x === 'string' && x.length <= 80);
}

// Runs after the reply, so nobody waits for it. If the AI does not answer, the next addition of the product asks again.
export async function learnNames(env: Env & { AI_STUB?: string }, id: string): Promise<void> {
  try {
    const p = await env.DB.prepare('SELECT * FROM products WHERE id = ?').bind(id).first<Product>();
    if (!p) return;
    const body = { messages: [{ role: 'user', content: question(p.name) }], temperature: 0, max_completion_tokens: 120, chat_template_kwargs: { enable_thinking: false } };
    const v = env.AI_STUB                               // only in tests
      ? await (await fetch(`${env.AI_STUB}/names`, { method: 'POST', body: JSON.stringify(body) })).json()
      : await env.AI.run(MODEL as Parameters<Ai['run']>[0], body as never, { signal: AbortSignal.timeout(20_000) });
    const aka = moreNames(p.name, p.aka, answer(v));
    // Not if the product was renamed or got other names meanwhile.
    if (aka !== p.aka) await env.DB.batch([env.DB.prepare('UPDATE products SET aka = ? WHERE id = ? AND name = ? AND aka = ?').bind(aka, id, p.name, p.aka), bump(env)]);
  } catch (e) { console.warn(JSON.stringify({ msg: 'no names from the AI', product: id, error: String(e).slice(0, 300) })); }
}
