// The pictures in the README: made-up food on a throw-away database. node test/shots.mjs
import { mkdirSync } from 'node:fs';
import { launch } from './browser.mjs';
import { start } from './server.mjs';
const RECIPE = `INSERT INTO recipes (id,name,equipment,servings,ingredients,steps,notes,rating,tags,cooked,cooked_on,created_at) VALUES
('r1','Lemon courgette pasta','["Large pot","Frying pan"]',2,'[{"item":"penne","amount":"200 g"},{"item":"courgettes","amount":"2"},{"item":"lemon","amount":"1"},{"item":"parmesan","amount":"40 g"}]','["Fry the courgettes until golden.","Boil the pasta and keep a cup of the water.","Toss everything with lemon zest, parmesan and a splash of the water."]','Better with a bit more lemon.',5,'["quick","pasta"]',4,'2026-12-20','2026-12-01T10:00:00Z'),
('r2','Chickpea soup','["Large pot"]',4,'[{"item":"chickpeas","amount":"2 tins"},{"item":"onion","amount":"1"}]','["Cook slowly."]','',4,'["winter"]',2,'2026-12-12','2026-12-02T10:00:00Z')`;
const [s, b] = await Promise.all([start({}, { sql: RECIPE }), launch()]), out = new URL('../docs/images/', import.meta.url).pathname; mkdirSync(out, { recursive: true });
const op = () => crypto.randomUUID(), add = async o => (await s.post('scan', { op: op(), mode: 'add', ...o }));
let n = 0; const ean = () => { const c = '400000000' + String(100 + n++); let t = 0; for (let i = 0; i < 12; i++) t += Number(c[i]) * (i % 2 ? 3 : 1); return c + (10 - t % 10) % 10; };
const pack = async (name, size, days, location, count = 1) => { const r = await add({ code: ean(), name, days, location }); await s.post('product/' + r.product.id, { size }); if (count > 1) await s.post('howmany/' + r.event, { count }); return r.item.id; };
await pack('Whole milk', '1 l', 6, 'fridge'); await s.post('item/' + await pack('Fresh eggs', '10 eggs', 16, 'fridge', 2), { amount_left: '6' });
await pack('Greek yogurt', '500 g', 2, 'fridge'); await s.post('item/' + await pack('Parmigiano', '300 g', 40, 'fridge'), { amount_left: 'half' });
await pack('Penne rigate', '500 g', 400, 'pantry', 3); await pack('Chickpeas', '400 g', 600, 'pantry', 4); await pack('Tomato passata', '700 g', 500, 'pantry', 2);
await pack('Frozen peas', '750 g', 200, 'freezer');
for (const p of ['courgettes', 'lemons', 'carrots']) await add({ product: 'loose-' + p }); await add({ product: 'loose-bread', location: 'freezer' });
for (const x of ['Coffee', 'Oranges']) await s.post('shopping', { text: x });
for (const [id, state] of [['spice-cumin', 'have'], ['spice-oregano', 'have'], ['spice-black-pepper', 'low'], ['condiment-olive-oil', 'have'], ['condiment-honey', 'low']]) await s.post('spice/' + id, { state, op: op() });
for (const [name, note] of [['Large pot', '5 l'], ['Frying pan', '28 cm, non-stick'], ['Oven', 'electric, fan']]) await s.post('cookware', { name, note });
const page = async (width, height, phone) => { const c = await b.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, locale: 'en-GB', timezoneId: 'Europe/Rome' }), p = await c.newPage(); await p.goto(s.url); await p.waitForSelector('#loose button'); return p; };
const k = await page(1368, 912, false); await k.click('.mode [data-mode=add]'); await k.click('#loose button:has-text("Tomatoes")'); await k.waitForSelector('#result h2:has-text("Added"), #result :text("Added Tomatoes")'); await k.screenshot({ path: out + 'kitchen.png' });
const p = await page(390, 844, true), shot = name => p.screenshot({ path: out + name + '.png' });
await p.click('nav [data-view=stock]'); await p.waitForSelector('#stocklist button.row'); await shot('phone-inventory');
await p.click('#stocklist button.row:has-text("Fresh eggs")'); await p.waitForSelector('#detail[open]'); await shot('phone-package'); await p.click('#detail button:has-text("Close")');
await p.click('nav [data-view=tools]'); await p.click('#recipes'); await p.click('#recipelist button:has-text("Lemon")'); await p.waitForSelector('#detail[open] .steps'); await shot('phone-recipe');
await b.close(); await s.stop();
