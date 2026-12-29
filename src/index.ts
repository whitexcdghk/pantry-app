import { userEmail } from './access';
import { categoryOf, isCategory } from './category';
import { localDay } from './day';
import { readPhoto } from './expiry';
import { lookup, normaliseCode, type Location } from './products';
import { learnNames } from './names';
import { moreNames, amountLeft, isNothing, addItem, bump, addCookware, changeKept, newSpice, type Recipe, setSpice, spiceCode, type Spice, type SpiceState, confirmCooking, eventByOp, howMany, listAdd, listDone, moveItems, now, Refused, rename, shownName, undo, useItem, type EventData, type EventRow, type Item, type Pending, type Product } from './store';

type Body = Record<string, unknown>;
type Later = (work: Promise<unknown>) => void;   // what goes on after the reply

const bad = (m: string) => new Refused(400, m);

const json = (v: unknown, status = 200) => Response.json(v, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const isLocation = (v: unknown): v is Location => v === 'fridge' || v === 'freezer' || v === 'pantry';
const isPending = (v: unknown): v is Pending => v === 'used' || v === 'some_left';

function text(b: Body, key: string, max: number): string {
  const v = b[key];
  if (typeof v !== 'string' || !v.trim()) throw bad(`${key} is missing`);
  if (v.trim().length > max) throw bad(`${key} is too long`);
  return v.trim();
}
function days(v: unknown): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 3650) throw bad('days must be a whole number');
  return v;
}
const dayFromNow = (env: Env, n: number) => localDay(env.TIME_ZONE, n);
function date(v: unknown): string {
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(v)) throw bad('that is not a date');
  const d = new Date(v + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw bad('that is not a date');
  return v;
}

async function state(env: Env, email: string, known: string | null) {
  const v = await env.DB.prepare('SELECT version FROM meta').first<number>('version');
  if (known !== null && known === String(v)) return { version: v, same: true };
  const [items, products, shopping, events, spices, recipes, cookware] = await env.DB.batch([
    env.DB.prepare(`SELECT id, product_id, location, added_at, expires_on, expires_kind, opened_at, amount_left, pending, pending_at FROM items
      WHERE used_at IS NULL ORDER BY expires_on IS NULL, expires_on, added_at`),
    env.DB.prepare('SELECT id, code, name, brand, size, image, location, shelf_days, staple, source, category, aka FROM products ORDER BY name COLLATE NOCASE'),
    env.DB.prepare('SELECT id, product_id, spice_id, text, auto, done_at FROM shopping WHERE done_at IS NULL OR done_at > ? ORDER BY added_at')
      .bind(new Date(Date.now() - 12 * 3600_000).toISOString()),
    env.DB.prepare(`SELECT id, at, who, action, item_id, product_id, json_extract(data, '$.to') AS place, json_extract(data, '$.kinds') AS kinds, json_extract(data, '$.was') AS was,
      json_extract(data, '$.note') AS note, json_extract(data, '$.name') AS spice_name, json_extract(data, '$.to_state') AS spice_state,
      CASE action WHEN 'move' THEN (SELECT count(*) FROM json_each(data, '$.from')) WHEN 'edit' THEN max(1, (SELECT count(*) FROM json_each(data, '$.items'))) ELSE 1 + coalesce(json_array_length(data, '$.more'), 0) END AS count FROM events WHERE undone_at IS NULL ORDER BY seq DESC LIMIT 12`),
    env.DB.prepare('SELECT id, name, aka, kind, code, state FROM spices ORDER BY name COLLATE NOCASE'),
    // Without the steps and notes: those come when one is opened.
    env.DB.prepare(`SELECT id, name, servings, rating, tags, cooked, cooked_on, (SELECT json_group_array(json_extract(value, '$.item')) FROM json_each(ingredients)) AS needs
      FROM recipes WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE`),
    env.DB.prepare('SELECT id, name, note FROM cookware WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE'),
  ]);
  return { version: v, me: email, today: dayFromNow(env, 0), items: items.results, products: products.results, shopping: shopping.results, events: events.results, spices: spices.results,
    recipes: (recipes.results as { tags: string; needs: string }[]).map(r => ({ ...r, tags: JSON.parse(r.tags), needs: JSON.parse(r.needs) })), cookware: cookware.results };
}

async function outcome(env: Env, ev: EventRow) {
  const product = await env.DB.prepare('SELECT * FROM products WHERE id = ?').bind(ev.product_id).first<Product>();
  const item = await env.DB.prepare('SELECT * FROM items WHERE id = ?').bind(ev.item_id).first<Item>();
  const left = await env.DB.prepare('SELECT count(*) AS n FROM items WHERE product_id = ? AND used_at IS NULL').bind(ev.product_id).first<number>('n');
  const data = JSON.parse(ev.data) as EventData;
  return { result: ev.action, event: ev.id, product, item, left, listed: !!data.shopping_added, count: 1 + (data.more?.length || 0), undone: !!ev.undone_at };
}

async function scan(env: Env, who: string, b: Body, later: Later) {
  const op = text(b, 'op', 64), mode = b.mode;
  if (mode !== 'add' && mode !== 'use') throw bad('mode must be add or use');
  const before = await eventByOp(env, op);
  if (before?.action === 'spice') return { result: 'spice', spice: await env.DB.prepare('SELECT * FROM spices WHERE id = ?').bind((JSON.parse(before.data) as EventData).spice).first<Spice>(), event: before.id };
  if (before) return outcome(env, before);

  // The barcode of a spice or condiment: added means have it, used up means it is out.
  const sc = typeof b.code === 'string' ? normaliseCode(b.code) : null;
  const sp = sc && await env.DB.prepare('SELECT * FROM spices WHERE code = ?').bind(sc.code).first<Spice>();
  if (sp) {
    const r = await setSpice(env, who, op, sp.id, mode === 'add' ? 'have' : 'out');
    return { result: 'spice', spice: r?.spice ?? sp, event: r?.event ?? null };
  }
  let p: Product | null, isNew = false;
  if (typeof b.product === 'string') {
    p = await env.DB.prepare('SELECT * FROM products WHERE id = ?').bind(b.product).first<Product>();
    if (!p) throw new Refused(404, 'that product is not known');
  } else {
    const n = normaliseCode(text(b, 'code', 64));
    if (!n) return { result: 'invalid' };
    p = await env.DB.prepare('SELECT * FROM products WHERE code = ?').bind(n.code).first<Product>();
    if (!p) {
      const given = typeof b.name === 'string' && b.name.trim() ? text(b, 'name', 120) : null;
      const f = given || n.weighed ? 'none' : await lookup(env, n.code);
      if (mode === 'use') return { result: 'not_in_stock', name: typeof f === 'object' ? f.name : null };
      if (typeof f !== 'object' && !given) return { result: 'unknown', code: String(b.code), weighed: n.weighed, offline: f === 'offline' };
      const base = { id: crypto.randomUUID(), code: n.code, staple: 0 };
      p = typeof f === 'object'
        ? { ...base, name: f.name, brand: f.brand, size: f.size, image: f.image, location: f.location, shelf_days: f.days, source: 'off', category: f.category, aka: moreNames(f.name, '', f.aka) }
        : { ...base, name: given!, brand: '', size: '', image: '', location: isLocation(b.location) ? b.location : n.weighed ? 'fridge' : 'pantry',
            shelf_days: n.weighed ? 4 : 180, source: 'manual', category: categoryOf(given!), aka: '' };
      isNew = true;
    }
  }
  try {
    if (mode === 'add') await addItem(env, who, op, p, isNew, { location: isLocation(b.location) ? b.location : undefined, days: b.days === undefined ? undefined : days(b.days) });
    else if (!await useItem(env, who, op, p, null, 'used')) return { result: 'not_in_stock', name: p.name, product: p };
  } catch (e) {
    const done = await eventByOp(env, op);        // same request sent twice at once
    if (!done) throw e;
  }
  if (mode === 'add' && (isNew || !p.aka)) later(learnNames(env, p.id));
  return outcome(env, (await eventByOp(env, op))!);
}

async function itemAction(env: Env, who: string, id: string, b: Body) {
  const it = await env.DB.prepare('SELECT * FROM items WHERE id = ? AND used_at IS NULL').bind(id).first<Item>();
  if (typeof b.use === 'string') {
    const op = text(b, 'op', 64), before = await eventByOp(env, op);
    if (before) return outcome(env, before);
    const p = it && await env.DB.prepare('SELECT * FROM products WHERE id = ?').bind(it.product_id).first<Product>();
    if (!p || !await useItem(env, who, op, p, id, b.use === 'thrown' ? 'thrown' : 'used')) throw new Refused(409, 'that package is already gone');
    return outcome(env, (await eventByOp(env, op))!);
  }
  if (!it) throw new Refused(409, 'that package is already gone');
  // Right after adding several, a date or place is meant for all of them.
  const added = typeof b.event === 'string' ? await env.DB.prepare("SELECT * FROM events WHERE id = ? AND action = 'add' AND item_id = ?").bind(b.event, id).first<EventRow>() : null;
  const ids = [id, ...(added && (JSON.parse(added.data) as EventData).more || [])], q: D1PreparedStatement[] = [];
  if (b.location !== undefined) {
    if (!isLocation(b.location)) throw bad('unknown place');
    for (const x of ids) q.push(env.DB.prepare('UPDATE items SET location = ? WHERE id = ? AND used_at IS NULL').bind(b.location, x));
    if (added && b.location !== it.location) {
      // Corrected right after adding: next time it goes there by itself. The freezer stays a special case.
      const p = (await env.DB.prepare('SELECT * FROM products WHERE id = ?').bind(it.product_id).first<Product>())!;
      if (b.location !== 'freezer') q.push(env.DB.prepare('UPDATE products SET location = ? WHERE id = ?').bind(b.location, p.id));
      // Into or out of the freezer an estimated date changes with it.
      if (it.expires_kind === 'estimate' && (b.location === 'freezer' || it.location === 'freezer') && p.location !== 'freezer')
        for (const x of ids) q.push(env.DB.prepare('UPDATE items SET expires_on = ? WHERE id = ? AND used_at IS NULL')
          .bind(dayFromNow(env, b.location === 'freezer' ? Math.max(90, p.shelf_days) : p.shelf_days), x));
    }
  }
  if (b.days !== undefined) {
    const n = days(b.days);
    for (const x of ids) q.push(env.DB.prepare("UPDATE items SET expires_on = ?, expires_kind = 'estimate' WHERE id = ? AND used_at IS NULL").bind(dayFromNow(env, n), x));
    // Remember the choice for next time, except in the freezer where it is a special case.
    if (it.location !== 'freezer') q.push(env.DB.prepare('UPDATE products SET shelf_days = ? WHERE id = ?').bind(n, it.product_id));
  }
  if (b.expires_on !== undefined)
    for (const x of ids) q.push(env.DB.prepare("UPDATE items SET expires_on = ?, expires_kind = 'typed' WHERE id = ? AND used_at IS NULL").bind(b.expires_on === null ? null : date(b.expires_on), x));
  // Only this package, also right after adding several. An unopened one is full; one with something taken out is opened.
  if (typeof b.opened === 'boolean') q.push(env.DB.prepare('UPDATE items SET opened_at = ?1, amount_left = CASE WHEN ?1 IS NULL THEN NULL ELSE amount_left END WHERE id = ?2').bind(b.opened ? now() : null, id));
  if (b.amount_left !== undefined) {
    const left = b.amount_left === null ? '' : amountLeft(text(b, 'amount_left', 30));
    if (isNothing(left)) throw bad('an empty package is used up');
    q.push(left ? env.DB.prepare('UPDATE items SET amount_left = ?, opened_at = COALESCE(opened_at, ?) WHERE id = ?').bind(left, now(), id) : env.DB.prepare('UPDATE items SET amount_left = NULL WHERE id = ?').bind(id));
  }
  if (b.pending !== undefined) {
    if (b.pending !== null && !isPending(b.pending)) throw bad('unknown choice');
    q.push(env.DB.prepare('UPDATE items SET pending = ?1, pending_at = CASE WHEN ?1 IS NULL THEN NULL ELSE COALESCE(pending_at, ?2) END WHERE id = ?3 AND used_at IS NULL').bind(b.pending, now(), id));
  }
  if (!q.length) throw bad('nothing to change');
  await env.DB.batch([...q, bump(env)]);
  return { item: await env.DB.prepare('SELECT * FROM items WHERE id = ?').bind(id).first<Item>() };
}

async function move(env: Env, who: string, b: Body) {
  const op = text(b, 'op', 64);
  if (!isLocation(b.location)) throw bad('unknown place');
  if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > 500 || !b.ids.every(x => typeof x === 'string')) throw bad('nothing was chosen');
  return await moveItems(env, who, op, b.ids as string[], b.location) || { event: null, moved: 0 };
}

async function cooking(env: Env, who: string, b: Body) {
  const op = text(b, 'op', 64);
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 100) throw bad('items are missing');
  return confirmCooking(env, who, op, (b.items as unknown[]).map(x => {
    const i = x as { id?: unknown; pending?: unknown } | null;
    if (typeof i?.id !== 'string' || !isPending(i.pending)) throw bad('bad item');
    return { id: i.id, pending: i.pending };
  }));
}

async function productChange(env: Env, who: string, id: string, b: Body, later: Later) {
  const q: D1PreparedStatement[] = [];
  if (b.name !== undefined) {
    const name = text(b, 'name', 120);
    if (!await env.DB.prepare('SELECT 1 FROM products WHERE id = ?').bind(id).first()) throw new Refused(404, 'that product is not known');
    if (await rename(env, who, id, name)) later(learnNames(env, id));
    if (['staple', 'brand', 'size', 'category'].every(k => b[k] === undefined)) return { ok: true };
  }
  for (const [k, max] of [['brand', 80], ['size', 40]] as const) if (b[k] !== undefined) {
    const v = b[k];
    if (typeof v !== 'string' || v.trim().length > max) throw bad(`${k} is too long`);     // empty is fine: not known
    q.push(env.DB.prepare(`UPDATE products SET ${k} = ? WHERE id = ?`).bind(v.trim(), id));
  }
  if (b.category !== undefined) {
    if (!isCategory(b.category)) throw bad('unknown category');
    q.push(env.DB.prepare('UPDATE products SET category = ? WHERE id = ?').bind(b.category, id));
  }
  if (typeof b.staple === 'boolean') q.push(env.DB.prepare('UPDATE products SET staple = ? WHERE id = ?').bind(b.staple ? 1 : 0, id));
  if (!q.length) throw bad('nothing to change');
  const r = await env.DB.batch([...q, bump(env)]);
  if (!r[0].meta.changes) throw new Refused(404, 'that product is not known');
  return { ok: true };
}

// A barcode scanned on the spice page: the one it belongs to, or the product's name, to choose or add one.
async function spiceScan(env: Env, b: Body) {
  const n = normaliseCode(text(b, 'code', 64));
  if (!n || n.weighed) return { result: 'invalid' };
  const sp = await env.DB.prepare('SELECT * FROM spices WHERE code = ?').bind(n.code).first<Spice>();
  if (sp) return { result: 'known', spice: sp };
  const p = await env.DB.prepare('SELECT name, brand FROM products WHERE code = ?').bind(n.code).first<{ name: string; brand: string }>();
  const f = p ?? await lookup(env, n.code);
  return { result: 'new', code: n.code, name: typeof f === 'object' ? f.name : null, brand: typeof f === 'object' ? f.brand : '', offline: f === 'offline' };
}

// Only reads: the date is saved when the person confirms it.
async function expiry(env: Env, b: Body) {
  const photo = (v: unknown) => typeof v === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(v);
  if (!photo(b.photo) || (b.merged !== undefined && !photo(b.merged))) throw bad('that is not a photo');
  try { return await readPhoto(env, b.photo as string, dayFromNow(env, 0), b.merged as string | undefined); }
  catch (e) {
    console.error(JSON.stringify({ msg: 'expiry photo failed', error: String(e) }));
    throw new Refused(502, 'The date reader did not answer. Try again, or type the date.');
  }
}

async function cookware(env: Env, who: string, id: string | undefined, b: Body) {
  if (id && b.delete === true) return { event: await changeKept(env, who, 'cookware', id, { deleted_at: now() }, 'removed') };
  const name = text(b, 'name', 60), note = typeof b.note === 'string' ? b.note.trim() : '';
  if (note.length > 200) throw bad('note is too long');
  if (id) return { event: await changeKept(env, who, 'cookware', id, { name, note }, 'changed') };
  const event = await addCookware(env, who, name, note);
  if (!event) throw new Refused(409, `${name} is on the list already.`);
  return { event };
}

async function newLoose(env: Env, b: Body, later: Later) {
  const name = text(b, 'name', 60);
  const old = await env.DB.prepare('SELECT id FROM products WHERE code IS NULL AND name = ? COLLATE NOCASE').bind(name).first<{ id: string }>();
  if (old) return { id: old.id };
  const id = crypto.randomUUID(), location = isLocation(b.location) ? b.location : 'fridge';
  await env.DB.batch([env.DB.prepare("INSERT INTO products (id, name, location, shelf_days, source, created_at, category) VALUES (?,?,?,7,'loose',?,?)").bind(id, name, location, now(), categoryOf(name)), bump(env)]);
  later(learnNames(env, id));
  return { id };
}

async function shoppingAdd(env: Env, b: Body) {
  let product: string | null = null, label: string;
  if (typeof b.product === 'string') {
    const p = await env.DB.prepare('SELECT * FROM products WHERE id = ?').bind(b.product).first<Product>();
    if (!p) throw new Refused(404, 'that product is not known');
    product = p.id; label = shownName(p);
  } else label = text(b, 'text', 120);
  return { id: await listAdd(env, product, label) };
}

async function api(req: Request, env: Env, url: URL, later: Later): Promise<Response> {
  let who: string;
  try { who = await userEmail(env, req); }
  catch (e) { console.warn(JSON.stringify({ msg: 'login refused', reason: String(e) })); return json({ error: 'Please sign in again.' }, 401); }
  const path = url.pathname.slice(5);
  if (req.method === 'GET' && path === 'state') return json(await state(env, who, url.searchParams.get('v')));
  if (req.method === 'GET' && path.startsWith('recipe/')) {
    const r = await env.DB.prepare('SELECT * FROM recipes WHERE id = ? AND deleted_at IS NULL').bind(path.slice(7)).first<Recipe>();
    if (!r) throw new Refused(404, 'That recipe is not there any more.');
    return json({ ...r, ingredients: JSON.parse(r.ingredients), equipment: JSON.parse(r.equipment), steps: JSON.parse(r.steps), tags: JSON.parse(r.tags) });
  }
  if (req.method !== 'POST') return json({ error: 'not found' }, 404);
  // Only this page may send changes.
  if (req.headers.get('Origin') !== url.origin || !req.headers.get('Content-Type')?.startsWith('application/json')) return json({ error: 'not allowed' }, 403);
  if (Number(req.headers.get('Content-Length') || 0) > (path === 'expiry' ? 2_000_000 : 10_000)) return json({ error: 'too large' }, 413);
  const raw = await req.json().catch(() => null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad('bad request');
  const b = raw as Body;
  const [what, id, extra] = path.split('/');
  if (extra === undefined) {
    if (what === 'scan' && !id) return json(await scan(env, who, b, later));
    if (what === 'loose' && !id) return json(await newLoose(env, b, later));
    if (what === 'shopping' && !id) return json(await shoppingAdd(env, b));
    if (what === 'expiry' && !id) return json(await expiry(env, b));
    if (what === 'spice' && id === 'scan') return json(await spiceScan(env, b));
    if (what === 'spice' && !id) {
      // A new one by name, or one on the list by id; with a barcode, that barcode finds it from now on.
      const code = typeof b.code === 'string' ? normaliseCode(b.code)?.code ?? null : null, kind = b.kind === 'condiment' ? 'condiment' : 'spice';
      const sp = typeof b.id === 'string' ? await env.DB.prepare('SELECT * FROM spices WHERE id = ?').bind(b.id).first<Spice>() : await newSpice(env, text(b, 'name', 60), kind, code);
      if (!sp) throw new Refused(404, 'that is not on the list');
      if (code && !sp.code) await spiceCode(env, sp.id, code);
      // A new one starts as have; one already kept is have again (just bought).
      return json({ spice: typeof b.id !== 'string' && sp.state ? sp : (await setSpice(env, who, text(b, 'op', 64), sp.id, 'have'))?.spice ?? sp });
    }
    if (what === 'spice' && id && id !== 'scan') {
      if (!(b.state === null || b.state === 'have' || b.state === 'low' || b.state === 'out')) throw bad('unknown state');
      return json(await setSpice(env, who, text(b, 'op', 64), id, b.state as SpiceState | null) ?? { event: null });
    }
    if (what === 'recipe' && id) {       // the page only deletes; saving and changing goes through Claude
      if (b.delete !== true) throw bad('nothing to change');
      return json({ event: await changeKept(env, who, 'recipe', id, { deleted_at: now() }, 'deleted') });
    }
    if (what === 'cookware') return json(await cookware(env, who, id, b));
    if (what === 'move' && !id) return json(await move(env, who, b));
    if (what === 'cooking' && !id) return json(await cooking(env, who, b));
    if (what === 'howmany' && id) {
      if (typeof b.count !== 'number' || !Number.isInteger(b.count) || b.count < 1 || b.count > 50) throw bad('choose a number from 1 to 50');
      return json(await outcome(env, await howMany(env, id, b.count)));
    }
    if (what === 'undo' && id) return json(await undo(env, id));
    if (what === 'item' && id) return json(await itemAction(env, who, id, b));
    if (what === 'product' && id) return json(await productChange(env, who, id, b, later));
    if (what === 'shopping' && id) {
      await listDone(env, id, !!b.done);
      return json({ ok: true });
    }
  }
  return json({ error: 'not found' }, 404);
}

export default {
  async fetch(req, env, ctx): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    try { return await api(req, env, url, work => ctx.waitUntil(work)); }
    catch (e) {
      if (e instanceof Refused) return json({ error: e.message }, e.status);
      console.error(JSON.stringify({ msg: 'request failed', path: url.pathname, error: String(e) }));
      return json({ error: 'Something went wrong. Please try again.' }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
