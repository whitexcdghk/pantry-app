// Barcodes, the Open Food Facts lookup, and how long things usually keep.
import { categoryOf, type Category } from './category';
export type Location = 'fridge' | 'freezer' | 'pantry';
export interface Found { name: string; brand: string; size: string; image: string; location: Location; days: number; category: Category; aka: string[] }

// Returns the code we store, or null when it is not a valid retail barcode.
export function normaliseCode(raw: string): { code: string; weighed: boolean } | null {
  let c = raw.replace(/\s/g, '');
  if (!/^\d+$/.test(c)) return null;
  if (c.length === 14 && c[0] === '0') c = c.slice(1);
  if (c.length === 12) c = '0' + c;
  if (c.length !== 8 && c.length !== 13) return null;
  let sum = 0;
  for (let i = c.length - 2, w = 3; i >= 0; i--, w = 4 - w) sum += Number(c[i]) * w;
  if ((10 - sum % 10) % 10 !== Number(c[c.length - 1])) return null;
  // 13 digits starting with 2: printed in the shop, the last digits are the weight or price.
  if (c.length === 13 && c[0] === '2') return { code: 'shop:' + c.slice(0, 7), weighed: true };
  return { code: c, weighed: false };
}

// First match wins, so special cases come before the wide groups they belong to.
const RULES: [RegExp, Location, number][] = [
  [/frozen|ice-cream|surgelat|gelat/, 'freezer', 180],
  [/uht|long-life-milk|sterilized-milk|plant-based-milk|plant-milk|milk-substitute/, 'pantry', 90],
  [/biscuit|snack|chocolate|cracker|cake|sweet|confectioner/, 'pantry', 180],
  [/yogurt|yoghurt|kefir/, 'fridge', 21],
  [/mozzarella|ricotta|stracchino|fresh-cheese|cream-cheese/, 'fridge', 10],
  [/cheese/, 'fridge', 30],
  [/fresh-pasta|gnocchi|stuffed-pasta/, 'fridge', 20],
  [/canned|preserve|jam|honey|honeys|tomato-sauce|passata|tomato-puree|pesto|condiment|spread/, 'pantry', 365],
  [/bread/, 'pantry', 7],
  [/pasta|rice|flour|legume|breakfast-cereal|sugar|salt|spice|vinegar|oil|olive-oil|coffee|tea|couscous/, 'pantry', 365],
  [/butter/, 'fridge', 60],
  [/cream/, 'fridge', 14],
  [/milk/, 'fridge', 7],
  [/egg/, 'fridge', 21],
  [/prosciutto|ham|salami|sausage|cured-meat|prepared-meat|charcuterie/, 'fridge', 21],
  [/fish|seafood/, 'fridge', 2],
  [/poultry|poultries|chicken|beef|pork|meat/, 'fridge', 3],
  [/salad|fresh-vegetable|fresh-fruit/, 'fridge', 5],
  [/water|soda|juice|beer|wine/, 'pantry', 270],
];

// Exact tag words, so "ham" does not match "champagne" and "egg" does not match "eggplant".
export function estimate(tags: string[]): { location: Location; days: number } {
  const text = tags.map(t => '-' + t.replace(/^\w\w:/, '') + '-').join(' ');
  for (const [re, location, days] of RULES)
    if (new RegExp(`-(?:${re.source})(?:s|es)?-`).test(text)) return { location, days };
  return { location: 'pantry', days: 180 };
}

// Some entries hold web codes such as &quot; instead of the character.
const CODES: Record<string, string> = { quot: '"', amp: '&', '#39': "'", apos: "'", lt: '<', gt: '>', nbsp: ' ' };
const unescape = (s: string) => s.replace(/&(quot|amp|#39|apos|lt|gt|nbsp);/g, (_, c: string) => CODES[c]);

export async function lookup(env: Env, code: string): Promise<Found | 'none' | 'offline'> {
  const url = `${env.OFF_BASE}/api/v2/product/${code}.json?fields=product_name,product_name_it,product_name_en,brands,quantity,categories_tags,image_front_small_url`;
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'PantryInventory/1.0' }, signal: AbortSignal.timeout(5000) });
    if (r.status === 404) return 'none';
    if (!r.ok) throw new Error('status ' + r.status);
    const p = (await r.json() as { product?: Record<string, unknown> }).product;
    const str = (k: string, n: number) => typeof p?.[k] === 'string' ? unescape(p[k] as string).trim().slice(0, n) : '';
    const name = str('product_name_it', 120) || str('product_name', 120);
    if (!name) return 'none';
    const image = str('image_front_small_url', 300);
    const tags = Array.isArray(p?.categories_tags) ? p.categories_tags.filter((t): t is string => typeof t === 'string') : [];
    return { name, aka: [str('product_name_en', 80), str('product_name', 80)].filter(Boolean), brand: str('brands', 200).split(',')[0].trim(), size: str('quantity', 40),
      image: image.startsWith('https://images.openfoodfacts.org/') ? image : '', category: categoryOf(name, tags), ...estimate(tags) };
  } catch (e) {
    console.warn(JSON.stringify({ msg: 'product lookup failed', code, error: String(e) }));
    return 'offline';
  }
}
