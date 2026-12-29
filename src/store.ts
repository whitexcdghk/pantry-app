// What the app and the Claude connector both do to the database: use a package, keep the
// list of what was used while cooking, and keep the shopping list.
import { localDay } from './day';
import type { Location } from './products';

export type Db = { DB: D1Database; TIME_ZONE: string };
export class Refused extends Error { constructor(readonly status: number, message: string) { super(message); } }
export interface Product { id: string; code: string | null; name: string; brand: string; size: string; image: string;
  location: Location; shelf_days: number; staple: number; source: string; category: string; aka: string }
export type Pending = 'used' | 'some_left';
export type SpiceState = 'have' | 'low' | 'out';
export type SpiceKind = 'spice' | 'condiment';
export interface Spice { id: string; name: string; aka: string; kind: SpiceKind; code: string | null; state: SpiceState | null }
export interface Item { id: string; product_id: string; location: Location; added_at: string; expires_on: string | null;
  expires_kind: string; opened_at: string | null; used_at: string | null; pending: Pending | null; amount_left: string | null }
export interface EventRow { id: string; op: string; action: string; item_id: string; product_id: string; data: string; undone_at: string | null }
type Values = Record<string, string | number | null>;
export interface EventData { shopping_added?: string; shopping_done?: string[]; 
  more?: string[];                                              // further packages added in the same go
  from?: Record<string, Location>; to?: Location; kinds?: number;   // a move: where each package was, where they went, how many products
  was?: string; name?: string;                                  // a new name
  note?: string; set?: Values; items?: Record<string, Values>; products?: Record<string, Values>;   // an edit: what it says, the new values, the old ones
  recipe?: string; cookware?: string; old?: Values;             // a recipe or a piece of cookware: which, and its old values; the new ones are in set
  spice?: string; to_state?: SpiceState | null; was_state?: SpiceState | null }                  // a spice: which, its new and its old state   // an edit: what it says, the new values, the old ones

export const now = () => new Date().toISOString();
export const bump = (env: Db) => env.DB.prepare('UPDATE meta SET version = version + 1');
export const shownName = (p: Product) => p.brand && !p.name.toLowerCase().includes(p.brand.toLowerCase()) ? `${p.name} (${p.brand})` : p.name;
export const eventByOp = (env: Db, op: string) => env.DB.prepare('SELECT * FROM events WHERE op = ?').bind(op).first<EventRow>();

// Takes one package: the given one, or the one noted while cooking / opened / soonest to expire.
export async function useItem(env: Db, who: string, op: string, p: Product, itemId: string | null, reason: 'used' | 'thrown'): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const it = await (itemId
      ? env.DB.prepare('SELECT id FROM items WHERE id = ? AND used_at IS NULL').bind(itemId)
      : env.DB.prepare(`SELECT id FROM items WHERE product_id = ? AND used_at IS NULL
          ORDER BY pending IS NULL, opened_at IS NULL, expires_on IS NULL, expires_on, added_at LIMIT 1`).bind(p.id)).first<{ id: string }>();
    if (!it) return false;
    const t = now(), others = await env.DB.prepare('SELECT count(*) AS n FROM items WHERE product_id = ? AND used_at IS NULL AND id <> ?').bind(p.id, it.id).first<number>('n');
    const listed = await env.DB.prepare('SELECT id FROM shopping WHERE product_id = ? AND done_at IS NULL').bind(p.id).first();
    const shop = p.staple && !others && !listed ? crypto.randomUUID() : null;
    const stillThere = 'EXISTS (SELECT 1 FROM items WHERE id = ? AND used_at IS NULL)';
    const r = await env.DB.batch([
      env.DB.prepare(`INSERT INTO events (id, op, at, who, action, item_id, product_id, data) SELECT ?,?,?,?,?,?,?,? WHERE ${stillThere}`)
        .bind(crypto.randomUUID(), op, t, who, reason === 'thrown' ? 'throw' : 'use', it.id, p.id, JSON.stringify(shop ? { shopping_added: shop } : {}), it.id),
      ...(shop ? [env.DB.prepare(`INSERT INTO shopping (id, product_id, text, auto, added_at) SELECT ?,?,?,1,? WHERE ${stillThere}`).bind(shop, p.id, shownName(p), t, it.id)] : []),
      env.DB.prepare('UPDATE items SET used_at = ?, used_reason = ?, pending = NULL, pending_at = NULL WHERE id = ? AND used_at IS NULL').bind(t, reason, it.id),
      bump(env),
    ]);
    if (r[0].meta.changes) return true;   // otherwise the other person took it a moment earlier
  }
  return false;
}

// Puts a package on the cooking list, changes what is noted, or takes it off (to = null). False if someone else was first.
export async function note(env: Db, id: string, from: Pending | null, to: Pending | null): Promise<boolean> {
  const r = await env.DB.batch([
    env.DB.prepare('UPDATE items SET pending = ?1, pending_at = CASE WHEN ?1 IS NULL THEN NULL ELSE COALESCE(pending_at, ?2) END WHERE id = ?3 AND used_at IS NULL AND pending IS ?4')
      .bind(to, now(), id, from),
    bump(env),
  ]);
  return r[0].meta.changes > 0;
}

// Carries out the cooking list exactly as it was shown; whatever changed since then stays on the list.
export async function confirmCooking(env: Db, who: string, op: string, seen: { id: string; pending: Pending }[]) {
  const done = { used: 0, opened: 0, skipped: 0, listed: 0 };
  for (const { id, pending } of seen) {
    const before = await eventByOp(env, `${op}-${id}`);
    const p = before ? null : await env.DB.prepare('SELECT p.* FROM items i JOIN products p ON p.id = i.product_id WHERE i.id = ? AND i.used_at IS NULL AND i.pending = ?')
      .bind(id, pending).first<Product>();
    if (before) done.used++;
    else if (!p) done.skipped++;
    else if (pending === 'some_left') {
      await env.DB.batch([env.DB.prepare("UPDATE items SET opened_at = COALESCE(opened_at, ?), pending = NULL, pending_at = NULL WHERE id = ? AND used_at IS NULL AND pending = 'some_left'").bind(now(), id), bump(env)]);
      done.opened++;
    } else if (await useItem(env, who, `${op}-${id}`, p, id, 'used')) {
      done.used++;
      if ((JSON.parse((await eventByOp(env, `${op}-${id}`))!.data) as EventData).shopping_added) done.listed++;
    } else done.skipped++;
  }
  return done;
}

// Moves packages, of one or several products, as one change with one undo. Returns the event, or null if there was nothing to move.
export async function moveItems(env: Db, who: string, op: string, ids: string[], to: Location): Promise<{ event: string; moved: number } | null> {
  const before = await eventByOp(env, op);
  if (before) return { event: before.id, moved: Object.keys((JSON.parse(before.data) as EventData).from || {}).length };
  const rows = (await env.DB.prepare(`SELECT i.id, i.product_id, i.location FROM json_each(?) j JOIN items i ON i.id = j.value
    WHERE i.used_at IS NULL AND i.location <> ? ORDER BY j.key`).bind(JSON.stringify(ids), to).all<{ id: string; product_id: string; location: Location }>()).results;
  if (!rows.length) return null;
  const event = crypto.randomUUID(), from = Object.fromEntries(rows.map(x => [x.id, x.location])), n = Object.keys(from).length;
  const r = await env.DB.batch([
    // Only if every package is still where it was a moment ago, so a request sent twice moves once.
    env.DB.prepare(`INSERT INTO events (id, op, at, who, action, item_id, product_id, data) SELECT ?,?,?,?,'move',?,?,?
      WHERE (SELECT count(*) FROM json_each(?) j JOIN items i ON i.id = j.key AND i.location = j.value WHERE i.used_at IS NULL) = ?`)
      .bind(event, op, now(), who, rows[0].id, rows[0].product_id, JSON.stringify({ from, to, kinds: new Set(rows.map(x => x.product_id)).size }), JSON.stringify(from), n),
    env.DB.prepare('UPDATE items SET location = ? WHERE used_at IS NULL AND id IN (SELECT key FROM json_each(?)) AND EXISTS (SELECT 1 FROM events WHERE id = ?)').bind(to, JSON.stringify(from), event),
    bump(env),
  ]);
  return r[0].meta.changes ? { event, moved: n } : null;
}

// The other names of a product with these added, each once and without its own name.
export function moreNames(name: string, aka: string, add: string[]): string {
  const flat = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const seen = new Set(['', flat(name)]), out: string[] = [];
  for (const n of [...aka.split(','), ...add.map(x => x.replace(/,/g, ' '))].map(x => x.replace(/[\s\u0000-\u001f]+/g, ' ').trim()))
    if (!seen.has(flat(n)) && [...out, n].join(', ').length <= 400) { seen.add(flat(n)); out.push(n); }
  return out.join(', ');
}

// The old name stays as a hidden one: most renaming is translating, and it is what people go on saying.
export async function rename(env: Db, who: string, product: string, name: string): Promise<boolean> {
  const old = await env.DB.prepare('SELECT name, aka FROM products WHERE id = ?').bind(product).first<{ name: string; aka: string }>(), was = old?.name;
  if (!old || was === name) return false;
  const r = await env.DB.batch([
    env.DB.prepare("INSERT INTO events (id, op, at, who, action, item_id, product_id, data) SELECT ?,?,?,?,'rename','',?,? WHERE EXISTS (SELECT 1 FROM products WHERE id = ? AND name = ?)")
      .bind(crypto.randomUUID(), crypto.randomUUID(), now(), who, product, JSON.stringify({ was, name }), product, was),
    env.DB.prepare('UPDATE products SET name = ?, aka = ? WHERE id = ? AND name = ?').bind(name, moreNames(name, old.aka, [old.name]), product, was),
    bump(env),
  ]);
  return r[0].meta.changes > 0;
}

export async function listAdd(env: Db, product: string | null, label: string): Promise<string> {
  const old = await env.DB.prepare('SELECT id FROM shopping WHERE done_at IS NULL AND (product_id = ? OR text = ? COLLATE NOCASE)').bind(product, label).first<{ id: string }>();
  if (old) return old.id;
  const id = crypto.randomUUID();
  await env.DB.batch([env.DB.prepare('INSERT INTO shopping (id, product_id, text, added_at) VALUES (?,?,?,?)').bind(id, product, label, now()), bump(env)]);
  return id;
}

export async function listDone(env: Db, id: string, done: boolean): Promise<void> {
  await env.DB.batch([env.DB.prepare('UPDATE shopping SET done_at = ? WHERE id = ?').bind(done ? now() : null, id),
    // A spice ticked off the shopping list was bought.
    ...(done ? [env.DB.prepare("UPDATE spices SET state = 'have', changed_at = ? WHERE id = (SELECT spice_id FROM shopping WHERE id = ?) AND state IN ('low','out')").bind(now(), id)] : []), bump(env)]);
}

export async function addItem(env: Db, who: string, op: string, p: Product, isNew: boolean, b: { location?: Location; days?: number }) {
  const location = b.location ?? p.location;
  const keep = b.days !== undefined ? b.days : location === 'freezer' && p.location !== 'freezer' ? Math.max(90, p.shelf_days) : p.shelf_days;
  const item = crypto.randomUUID(), t = now();
  const waiting = (await env.DB.prepare('SELECT id FROM shopping WHERE product_id = ? AND done_at IS NULL').bind(p.id).all<{ id: string }>()).results.map(r => r.id);
  const data: EventData = waiting.length ? { shopping_done: waiting } : {};
  await env.DB.batch([
    ...(isNew ? [env.DB.prepare(`INSERT INTO products (id, code, name, brand, size, image, location, shelf_days, source, created_at, category, aka)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).bind(p.id, p.code, p.name, p.brand, p.size, p.image, p.location, p.shelf_days, p.source, t, p.category, p.aka)] : []),
    env.DB.prepare('INSERT INTO items (id, product_id, location, added_at, expires_on) VALUES (?,?,?,?,?)').bind(item, p.id, location, t, localDay(env.TIME_ZONE, keep)),
    env.DB.prepare("INSERT INTO events (id, op, at, who, action, item_id, product_id, data) VALUES (?,?,?,?,'add',?,?,?)")
      .bind(crypto.randomUUID(), op, t, who, item, p.id, JSON.stringify(data)),
    ...waiting.map(id => env.DB.prepare('UPDATE shopping SET done_at = ? WHERE id = ?').bind(t, id)),
    bump(env),
  ]);
}

// "How many?": makes one addition stand for this many packages, all with the place and date of the first.
// It sets the total, so a repeated or corrected tap never adds up.
export async function howMany(env: Db, id: string, n: number): Promise<EventRow> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const ev = await env.DB.prepare("SELECT * FROM events WHERE id = ? AND action = 'add' AND undone_at IS NULL").bind(id).first<EventRow>();
    const it = ev && await env.DB.prepare('SELECT * FROM items WHERE id = ? AND used_at IS NULL').bind(ev.item_id).first<Item>();
    if (!ev || !it) throw new Refused(409, 'that package is no longer in the inventory');
    const data = JSON.parse(ev.data) as EventData, more = data.more || [], t = now();
    if (more.length === n - 1) return ev;
    const fresh = Array.from({ length: Math.max(0, n - 1 - more.length) }, () => crypto.randomUUID());
    let extra = more.length - (n - 1), gone: string[] = [];
    if (extra > 0) {
      const still = new Set((await env.DB.prepare('SELECT i.id FROM items i JOIN json_each(?) j ON j.value = i.id WHERE i.used_at IS NULL').bind(JSON.stringify(more)).all<{ id: string }>()).results.map(x => x.id));
      gone = more.filter(x => still.has(x)).slice(-extra);
      if (gone.length < extra) throw new Refused(409, 'some of those packages were already used');
    }
    const next = JSON.stringify({ ...data, more: [...more.filter(x => !gone.includes(x)), ...fresh] });
    const same = 'EXISTS (SELECT 1 FROM events WHERE id = ? AND data = ? AND undone_at IS NULL)';     // nobody else changed it meanwhile
    const r = await env.DB.batch([
      ...fresh.map(x => env.DB.prepare(`INSERT INTO items (id, product_id, location, added_at, expires_on, expires_kind) SELECT ?,?,?,?,?,? WHERE ${same}`)
        .bind(x, it.product_id, it.location, t, it.expires_on, it.expires_kind, id, ev.data)),
      ...gone.map(x => env.DB.prepare(`DELETE FROM items WHERE id = ? AND used_at IS NULL AND ${same}`).bind(x, id, ev.data)),
      env.DB.prepare('UPDATE events SET data = ? WHERE id = ? AND data = ? AND undone_at IS NULL').bind(next, id, ev.data),
      bump(env),
    ]);
    if (r[r.length - 2].meta.changes) return { ...ev, data: next };
  }
  throw new Refused(409, 'someone else is changing this; please try again');
}

// Changes values of packages or of products as one change with one undo. False if nothing was different.
const EDITABLE = { items: ['expires_on', 'expires_kind', 'opened_at', 'amount_left'], products: ['name', 'brand', 'size', 'category', 'staple', 'location', 'aka'] };
export async function edit(env: Db, who: string, table: 'items' | 'products', ids: string[], set: Values, note: string): Promise<{ event: string; changed: number } | null> {
  const keys = Object.keys(set);
  if (!keys.length || keys.some(k => !EDITABLE[table].includes(k))) throw new Error('not editable: ' + keys);
  const rows = (await env.DB.prepare(`SELECT t.* FROM json_each(?) j JOIN ${table} t ON t.id = j.value ORDER BY j.key`).bind(JSON.stringify(ids)).all<Values & { id: string }>()).results
    .filter(x => (table === 'products' || !x.used_at) && keys.some(k => x[k] !== set[k]));
  if (!rows.length) return null;
  const event = crypto.randomUUID(), before = Object.fromEntries(rows.map(x => [x.id, Object.fromEntries(keys.filter(k => x[k] !== set[k]).map(k => [k, x[k]]))]));
  await env.DB.batch([
    env.DB.prepare("INSERT INTO events (id, op, at, who, action, item_id, product_id, data) VALUES (?,?,?,?,'edit',?,?,?)")
      .bind(event, event, now(), who, table === 'items' ? rows[0].id : '', table === 'items' ? rows[0].product_id : rows[0].id, JSON.stringify({ note, set, [table]: before })),
    ...rows.map(x => env.DB.prepare(`UPDATE ${table} SET ${keys.map(k => k + ' = ?').join(', ')} WHERE id = ?`).bind(...keys.map(k => set[k]), x.id)),
    bump(env),
  ]);
  return { event, changed: rows.length };
}

export async function undo(env: Db, id: string) {
  const ev = await env.DB.prepare('SELECT * FROM events WHERE id = ?').bind(id).first<EventRow>();
  if (!ev) throw new Refused(404, 'nothing to undo');
  if (ev.undone_at) return { undone: true };
  const data = JSON.parse(ev.data) as EventData, q: D1PreparedStatement[] = [];
  if (ev.action === 'move') {          // what was used or moved again since then stays as it is
    const from = JSON.stringify(data.from);
    q.push(env.DB.prepare('UPDATE items SET location = (SELECT value FROM json_each(?1) WHERE key = items.id) WHERE used_at IS NULL AND location = ?2 AND id IN (SELECT key FROM json_each(?1))').bind(from, data.to));
  } else if (ev.action === 'rename') {
    q.push(env.DB.prepare('UPDATE products SET name = ? WHERE id = ? AND name = ?').bind(data.was, ev.product_id, data.name));
  } else if (ev.action === 'edit') {   // each value goes back only if it is still what this change made it
    for (const [table, before] of [['items', data.items], ['products', data.products]] as const)
      for (const [row, old] of Object.entries(before || {})) for (const [k, v] of Object.entries(old)) {
        if (!EDITABLE[table].includes(k)) continue;
        q.push(env.DB.prepare(`UPDATE ${table} SET ${k} = ? WHERE id = ? AND ${k} IS ?${table === 'items' ? ' AND used_at IS NULL' : ''}`).bind(v, row, data.set?.[k] ?? null));
      }
  } else if (ev.action === 'spice') {   // back to how it was, unless it was changed again since
    q.push(env.DB.prepare('UPDATE spices SET state = ?, changed_at = ? WHERE id = ? AND state IS ?').bind(data.was_state ?? null, now(), data.spice, data.to_state ?? null));
    if (data.shopping_added) q.push(env.DB.prepare('DELETE FROM shopping WHERE id = ? AND done_at IS NULL').bind(data.shopping_added));
    for (const s of data.shopping_done || []) q.push(env.DB.prepare('UPDATE shopping SET done_at = NULL WHERE id = ?').bind(s));
  } else if (ev.action === 'recipe' || ev.action === 'cookware') {   // like an edit; saving and deleting are changes of deleted_at
    const { table, fields, called } = KEPT[ev.action], row = data[ev.action], old = data.old || {};
    if ('name' in old || old.deleted_at === null) {
      const name = old.name ?? await env.DB.prepare(`SELECT name FROM ${table} WHERE id = ?`).bind(row).first<string>('name');
      if (await nameTaken(env, ev.action, String(name), row!)) throw new Refused(409, `another ${called} has that name now`);
    }
    for (const [k, v] of Object.entries(old)) if (fields.includes(k))
      q.push(env.DB.prepare(`UPDATE ${table} SET ${k} = ? WHERE id = ? AND ${k} IS ?`).bind(v, row, data.set?.[k] ?? null));
  } else if (ev.action === 'add') {
    const ids = JSON.stringify([ev.item_id, ...(data.more || [])]);
    const used = await env.DB.prepare('SELECT 1 FROM items i JOIN json_each(?) j ON j.value = i.id WHERE i.used_at IS NOT NULL').bind(ids).first();
    if (used) throw new Refused(409, data.more?.length ? 'one of those packages was already used up; undo that first' : 'that package was already used up; undo that first');
    q.push(env.DB.prepare('DELETE FROM items WHERE used_at IS NULL AND id IN (SELECT value FROM json_each(?))').bind(ids));
    for (const s of data.shopping_done || []) q.push(env.DB.prepare('UPDATE shopping SET done_at = NULL WHERE id = ?').bind(s));
  } else {
    q.push(env.DB.prepare('UPDATE items SET used_at = NULL, used_reason = NULL WHERE id = ?').bind(ev.item_id));
    if (data.shopping_added) q.push(env.DB.prepare('DELETE FROM shopping WHERE id = ? AND done_at IS NULL').bind(data.shopping_added));
  }
  await env.DB.batch([...q, env.DB.prepare('UPDATE events SET undone_at = ? WHERE id = ?').bind(now(), id), bump(env)]);
  return { undone: true };
}

// What is left in one package, in the user's words: "6", "half", "200 g".
export const amountLeft = (s: string) => s.replace(/[\s\u0000-\u001f]+/g, ' ').trim().replace(/\s+left$/i, '');
export const isNothing = (s: string) => /^(0+([.,]0+)?\s*[\p{L}%]*|none|nothing|empty|zero)$/iu.test(s);

// The date and "opened" said while adding belong to that addition, so its undo covers them.
export async function finishAdding(env: Db, ev: EventRow, expires: string | undefined, opened: boolean, left?: string): Promise<void> {
  const ids = [ev.item_id, ...((JSON.parse(ev.data) as EventData).more || [])], q: D1PreparedStatement[] = [];
  if (expires) q.push(env.DB.prepare("UPDATE items SET expires_on = ?, expires_kind = 'typed' WHERE id IN (SELECT value FROM json_each(?))").bind(expires, JSON.stringify(ids)));
  if (opened || left) q.push(env.DB.prepare('UPDATE items SET opened_at = ?, amount_left = ? WHERE id = ?').bind(now(), left || null, ev.item_id));
  if (q.length) await env.DB.batch([...q, bump(env)]);
}

// Marks a spice: have, running low, out, or not tracked (null). Running low and out put it on the shopping list;
// have and not tracked take it off. Null when it was like that already.
export async function setSpice(env: Db, who: string, op: string, id: string, to: SpiceState | null): Promise<{ event: string; spice: Spice } | null> {
  const before = await eventByOp(env, op);
  if (before) return { event: before.id, spice: (await env.DB.prepare('SELECT * FROM spices WHERE id = ?').bind((JSON.parse(before.data) as EventData).spice).first<Spice>())! };
  const sp = await env.DB.prepare('SELECT * FROM spices WHERE id = ?').bind(id).first<Spice>();
  if (!sp) throw new Refused(404, 'that spice is not known');
  if (sp.state === to) return null;
  const listed = (await env.DB.prepare('SELECT id FROM shopping WHERE spice_id = ? AND done_at IS NULL').bind(id).all<{ id: string }>()).results.map(r => r.id);
  const add = (to === 'low' || to === 'out') && !listed.length ? crypto.randomUUID() : null, tick = to === 'have' || to === null ? listed : [];
  const event = crypto.randomUUID(), t = now(), same = 'EXISTS (SELECT 1 FROM spices WHERE id = ? AND state IS ?)';
  const data: EventData = { spice: id, name: sp.name, was_state: sp.state, to_state: to, ...(add ? { shopping_added: add } : {}), ...(tick.length ? { shopping_done: tick } : {}) };
  const r = await env.DB.batch([
    env.DB.prepare(`INSERT INTO events (id, op, at, who, action, item_id, product_id, data) SELECT ?,?,?,?,'spice','','',? WHERE ${same}`).bind(event, op, t, who, JSON.stringify(data), id, sp.state),
    ...(add ? [env.DB.prepare('INSERT INTO shopping (id, text, auto, added_at, spice_id) SELECT ?,?,1,?,? WHERE EXISTS (SELECT 1 FROM events WHERE id = ?)').bind(add, sp.name, t, id, event)] : []),
    ...tick.map(x => env.DB.prepare('UPDATE shopping SET done_at = ? WHERE id = ? AND EXISTS (SELECT 1 FROM events WHERE id = ?)').bind(t, x, event)),
    env.DB.prepare('UPDATE spices SET state = ?, changed_at = ? WHERE id = ? AND EXISTS (SELECT 1 FROM events WHERE id = ?)').bind(to, t, id, event),
    bump(env),
  ]);
  if (!r[0].meta.changes) throw new Refused(409, 'someone else changed this spice a moment ago; please try again');
  return { event, spice: { ...sp, state: to } };
}

// A spice or condiment that is not on the list yet. The same name again gives the one there is.
export async function newSpice(env: Db, name: string, kind: SpiceKind = 'spice', code: string | null = null): Promise<Spice> {
  const find = () => env.DB.prepare('SELECT * FROM spices WHERE name = ? COLLATE NOCASE').bind(name).first<Spice>();
  const old = await find();
  if (old) return old;
  await env.DB.batch([env.DB.prepare('INSERT INTO spices (id, name, kind, code, created_at) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING').bind(crypto.randomUUID(), name, kind, code, now()), bump(env)]);
  return (await find())!;
}

// Remembers a barcode for a spice or condiment, so scanning it again finds it. A barcode belongs to one only.
export async function spiceCode(env: Db, id: string, code: string): Promise<void> {
  await env.DB.batch([env.DB.prepare('UPDATE spices SET code = ? WHERE id = ? AND code IS NULL AND NOT EXISTS (SELECT 1 FROM spices WHERE code = ?)').bind(code, id, code), bump(env)]);
}

// Recipes and cookware: lists the user keeps. Every change is an event with an undo; a deleted one keeps its row.
type Kind = 'recipe' | 'cookware';
const KEPT: Record<Kind, { table: string; called: string; fields: string[] }> = {
  recipe: { table: 'recipes', called: 'recipe', fields: ['name', 'servings', 'ingredients', 'equipment', 'steps', 'notes', 'rating', 'tags', 'cooked', 'cooked_on', 'deleted_at'] },
  cookware: { table: 'cookware', called: 'piece of cookware', fields: ['name', 'note', 'deleted_at'] },
};
const nameTaken = async (env: Db, kind: Kind, name: string, but: string) =>
  !!await env.DB.prepare(`SELECT 1 FROM ${KEPT[kind].table} WHERE name = ? COLLATE NOCASE AND id <> ? AND deleted_at IS NULL`).bind(name, but).first();
const keptEvent = (env: Db, event: string, who: string, kind: Kind, data: EventData, where: string, ...args: (string | number | null)[]) =>
  env.DB.prepare(`INSERT INTO events (id, op, at, who, action, item_id, product_id, data) SELECT ?,?,?,?,?,'','',? WHERE ${where}`).bind(event, event, now(), who, kind, JSON.stringify(data), ...args);

// Adds one. Null when there is one with that name already: that one is never overwritten.
async function keep(env: Db, who: string, kind: Kind, values: Values & { name: string }, note: string): Promise<string | null> {
  const id = crypto.randomUUID(), event = crypto.randomUUID(), t = now(), { table, fields } = KEPT[kind], keys = Object.keys(values).filter(k => fields.includes(k));
  const r = await env.DB.batch([
    env.DB.prepare(`INSERT INTO ${table} (id, created_at, ${keys.join(', ')}) VALUES (?,?${',?'.repeat(keys.length)}) ON CONFLICT DO NOTHING`).bind(id, t, ...keys.map(k => values[k])),
    keptEvent(env, event, who, kind, { [kind]: id, name: values.name, note, old: { deleted_at: t }, set: { deleted_at: null } }, `EXISTS (SELECT 1 FROM ${table} WHERE id = ?)`, id),
    bump(env),
  ]);
  return r[0].meta.changes ? event : null;
}

// Changes or deletes one (deleted_at), as one change with one undo. Null when nothing was different.
export async function changeKept(env: Db, who: string, kind: Kind, id: string, set: Values, note: string): Promise<string | null> {
  const { table, fields, called } = KEPT[kind];
  const row = await env.DB.prepare(`SELECT * FROM ${table} WHERE id = ? AND deleted_at IS NULL`).bind(id).first<Values & { name: string }>();
  if (!row) throw new Refused(404, `that ${called} is not there any more`);
  if (Object.keys(set).some(k => !fields.includes(k))) throw new Error('not editable: ' + Object.keys(set));
  const keys = Object.keys(set).filter(k => row[k] !== set[k]);
  if (!keys.length) return null;
  if (keys.includes('name') && await nameTaken(env, kind, String(set.name), id)) throw new Refused(409, `another ${called} has that name`);
  const event = crypto.randomUUID(), pick = (v: Values) => Object.fromEntries(keys.map(k => [k, v[k]]));
  const r = await env.DB.batch([
    // Only if it is still as it was read a moment ago.
    keptEvent(env, event, who, kind, { [kind]: id, name: row.name, note, old: pick(row), set: pick(set) }, `EXISTS (SELECT 1 FROM ${table} WHERE id = ? AND ${keys.map(k => k + ' IS ?').join(' AND ')})`, id, ...keys.map(k => row[k])),
    env.DB.prepare(`UPDATE ${table} SET ${keys.map(k => k + ' = ?').join(', ')} WHERE id = ? AND EXISTS (SELECT 1 FROM events WHERE id = ?)`).bind(...keys.map(k => set[k]), id, event),
    bump(env),
  ]);
  if (!r[0].meta.changes) throw new Refused(409, `someone else changed this ${called} a moment ago; please try again`);
  return event;
}

// ingredients, equipment, steps and tags are JSON text in the database.
export interface Ingredient { item: string; amount?: string }
export interface Recipe { id: string; name: string; servings: number | null; ingredients: string; equipment: string; steps: string; notes: string;
  rating: number | null; tags: string; cooked: number; cooked_on: string | null }
export const allRecipes = async (env: Db) => (await env.DB.prepare(`SELECT id, name, servings, ingredients, equipment, steps, notes, rating, tags, cooked, cooked_on
  FROM recipes WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE`).all<Recipe>()).results;
export const saveRecipe = (env: Db, who: string, r: Omit<Recipe, 'id'>) => keep(env, who, 'recipe', { ...r }, 'saved');

export interface Cookware { id: string; name: string; note: string }
export const allCookware = async (env: Db) => (await env.DB.prepare('SELECT id, name, note FROM cookware WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE').all<Cookware>()).results;
export const addCookware = (env: Db, who: string, name: string, note: string) => keep(env, who, 'cookware', { name, note }, 'added');
