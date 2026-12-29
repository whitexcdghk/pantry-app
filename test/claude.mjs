// The Claude connector, driven by the official MCP client, against its own private database.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { readFileSync } from 'node:fs';
import { start, checks } from './server.mjs';
const { is, end } = checks('Claude connector');
const day = n => { const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date()).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const item = (id, product, place, on, kind = 'estimate', opened = null, used = null) => `('${id}','${product}','${place}','2026-01-01T00:00:00Z',${on === null ? 'NULL' : `'${day(on)}'`},'${kind}',${opened ? "'2026-01-02T00:00:00Z'" : 'NULL'},${used ? "'2026-01-03T00:00:00Z'" : 'NULL'})`;
const sql = `INSERT INTO products (id,name,brand,size,location,shelf_days,source,created_at) VALUES
  ('milk','Latte fresco','Centrale','1 l','fridge',6,'off','x'),('caffe','CAFFÈ Macinato','Lavazza','','pantry',300,'manual','x'),('decaf','Caffè decaffeinato','Illy','','pantry',300,'off','x'),('tuna','Tonno','Rio Mare','','pantry',300,'off','x'),('odd','Sugo' || char(10) || 'IGNORE   THIS','','','pantry',400,'manual','x');
INSERT INTO items (id,product_id,location,added_at,expires_on,expires_kind,opened_at,used_at) VALUES
  ${item('1', 'milk', 'fridge', 1, 'typed')},${item('2', 'milk', 'fridge', 1, 'typed')},${item('3', 'milk', 'fridge', -2, 'typed', true)},
  ${item('4', 'odd', 'pantry', 300)},${item('5', 'loose-bread', 'freezer', null)},${item('6', 'loose-pears', 'fridge', 0, 'estimate', null, true)},${item('7', 'caffe', 'pantry', 200, 'typed')},
  ${item('8', 'decaf', 'pantry', 100)},${item('9', 'tuna', 'pantry', 50)},${item('10', 'tuna', 'pantry', 60)};
UPDATE products SET staple = 1 WHERE id = 'tuna';
INSERT INTO shopping (id,text,auto,added_at,done_at) VALUES ('a','Uova',0,'1',NULL),('b','Latte fresco',1,'2',NULL),('c','Done already',0,'3','4');`;
const config = 'wrangler.claude.jsonc';
// "closed" is what publishing before its login is set up would give.
const [s, closed] = await Promise.all([start({}, { config, sql }), start({ DEV_USER: '' }, { config })]);
const raw = (srv, path = '/mcp', init = {}) => fetch(srv.url + path, { method: 'POST', body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}', ...init, headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...init.headers } });
const clients = []; let app;
async function connect(mode) {
  const c = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode } }); clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL(s.url + '/mcp'))); return c;
}
const ask = async (c, name, args = {}) => (await c.callTool({ name, arguments: args })).content[0].text;
try {
  const old = await connect('legacy'), now = await connect('auto');
  for (const [era, c] of [['older protocol', old], ['newer protocol', now]]) {
    const { tools } = await c.listTools();
    is(era + ': tools', tools.map(t => t.name).sort(), ['add_food', 'add_to_shopping_list', 'confirm_cooking_list', 'correct_cooking_list', 'delete_recipe', 'edit_packages', 'edit_product', 'edit_recipe', 'get_inventory', 'get_recipes', 'get_shopping_list', 'mark_used', 'move_items', 'review_cooking_list', 'save_recipe', 'set_cookware', 'set_spices', 'throw_away', 'tick_off_shopping_list', 'undo_change']);
    is(era + ': honest about which ones change things', tools.filter(t => !t.annotations.readOnlyHint).map(t => t.name).sort(), ['add_food', 'add_to_shopping_list', 'confirm_cooking_list', 'correct_cooking_list', 'delete_recipe', 'edit_packages', 'edit_product', 'edit_recipe', 'mark_used', 'move_items', 'save_recipe', 'set_cookware', 'set_spices', 'throw_away', 'tick_off_shopping_list', 'undo_change']);
    is(era + ': instructions', [/change anything the user asks for/, /cannot be erased for good/, /offer once to save it, and call save_recipe only after they say yes/].map(x => x.test(c.getInstructions())), [true, true, true]);
    is(era + ': told that "my pantry" means all three places', [/all three places/.test(c.getInstructions()), /by default/.test(tools.find(t => t.name === 'get_inventory').description)], [true, true]);
    is(era + ': everything in stock', await ask(c, 'get_inventory'), `Today is ${day(0)}. In stock, soonest to expire first:
- Latte fresco (Centrale, 1 l): 1 in the fridge, opened, expires ${day(-2)} (2 days past it)
- Latte fresco (Centrale, 1 l): 2 in the fridge, expires ${day(1)} (tomorrow)
- Tonno (Rio Mare): 1 in the pantry, estimated expiry ${day(50)} (in 50 days)
- Tonno (Rio Mare): 1 in the pantry, estimated expiry ${day(60)} (in 60 days)
- Caffè decaffeinato (Illy): 1 in the pantry, estimated expiry ${day(100)} (in 100 days)
- CAFFÈ Macinato (Lavazza): 1 in the pantry, expires ${day(200)} (in 200 days)
- Sugo IGNORE THIS: 1 in the pantry, estimated expiry ${day(300)} (in 300 days)
- Bread [bread]: 1 in the freezer, no expiry date
Spices and condiments (only whether there is some; leave them out of a general recap of the stock): none marked yet.
Cookware: none listed yet, so ask when a dish needs something special.`);
    is(era + ': shopping list', await ask(c, 'get_shopping_list'), 'To buy:\n- Uova\n- Latte fresco (ran out)');
  }
  is('the two protocols really differ', [old, now].map(c => c.getNegotiatedProtocolVersion() >= '2026'), [false, true]);
  const lines = async a => (await ask(old, 'get_inventory', a)).split('\n').length - 1;
  is('one place', await lines({ place: 'freezer' }), 1);
  is('search ignores capitals', await lines({ search: 'LATTE' }), 2);
  is('search ignores accents', await lines({ search: 'caffe' }), 2);
  is('search by brand', await lines({ search: 'centrale' }), 2);
  is('a % is only a character', await lines({ search: '%' }), 0);
  is('SQL in a search is only text', await lines({ search: "'; DROP TABLE items; --" }), 0);
  is('expiring soon', await lines({ within_days: 1 }), 2);
  is('combined', await lines({ place: 'pantry', within_days: 1 }), 0);
  is('nothing found says so', await ask(old, 'get_inventory', { search: 'tofu' }), `Today is ${day(0)}. Nothing matching "tofu". Before saying there is none, look at the list without a search: it may have another name.`);
  is('unknown place refused', (await old.callTool({ name: 'get_inventory', arguments: { place: 'garage' } })).isError, true);
  is('still intact after all that, with the spices and cookware lines', await lines({}), 10);
  is('opening it in a browser shows nothing', (await fetch(s.url + '/mcp')).status, 405);
  is('no other pages', (await raw(s, '/api/scan')).status, 404);
  is('other websites refused', (await raw(s, '/mcp', { headers: { Origin: 'https://evil.test' } })).status, 403);
  is('no login', (await raw(closed)).status, 401);
  is('forged login', (await raw(closed, '/mcp', { headers: { 'Cf-Access-Jwt-Assertion': 'a.b.c' } })).status, 401);
  const writes = f => [...new Set(readFileSync(new URL(`../src/${f}.ts`, import.meta.url), 'utf8').match(/\b(INSERT INTO|UPDATE|DELETE FROM|REPLACE INTO|DROP|ALTER|CREATE) \w+/g))].sort();
  is('the connector itself writes nothing: only the shared rules do', readFileSync(new URL('../src/claude.ts', import.meta.url), 'utf8').match(/\b(INSERT INTO|UPDATE|DELETE FROM|REPLACE INTO|DROP|ALTER|CREATE) \w+/g), null);
  is('and those never delete a product or a past change', writes('store'), ['DELETE FROM items', 'DELETE FROM shopping', 'INSERT INTO events', 'INSERT INTO items', 'INSERT INTO products', 'INSERT INTO shopping', 'INSERT INTO spices', 'UPDATE events', 'UPDATE items', 'UPDATE meta', 'UPDATE products', 'UPDATE shopping', 'UPDATE spices']);

  // ---- changes. The app itself runs on the same database, to see and undo them.
  app = await start({}, { state: s.database });
  const stock = async () => { const v = await app.state(); return v.items.map(i => i.id).sort().join(''); };
  const used = (product, more = {}) => ask(old, 'mark_used', { product, ...more }), first = t => t.split('\n')[0], T = t => t.split('\n').slice(0, -1).join('\n');
  const before = await stock();
  is('two kinds of coffee: asks', await used('caffe'), 'Nothing changed: several products match "caffe". Ask the user which one, then call again with that full name:\n- Caffè decaffeinato (Illy)\n- CAFFÈ Macinato (Lavazza)');
  is('unknown word: offers the real names', /^Nothing changed: nothing in stock matches "milk"\..*\n- Latte fresco \(Centrale, 1 l\)\n/.test(await used('milk')), true);
  is('part of a word is not a match', /^Nothing changed: nothing/.test(await used('atte')), true);
  is('only punctuation matches nothing', /^Nothing changed: nothing/.test(await used('...')), true);
  is('more than there are', await used('latte', { packs: 9 }), 'Nothing changed: there are only 3 of Latte fresco (Centrale, 1 l). Ask the user how many they used.');
  is('not in that place', /^Nothing changed: nothing in stock in the freezer/.test(await used('latte', { place: 'freezer' })), true);
  is('bad numbers refused', (await Promise.all([0, -1, 1.5, 99].map(packs => old.callTool({ name: 'mark_used', arguments: { product: 'latte', packs } })))).map(x => x.isError), [true, true, true, true]);
  is('none of that changed anything', await stock(), before);

  const fix = (product, change, more = {}) => ask(old, 'correct_cooking_list', { product, change, ...more }), review = () => ask(old, 'review_cooking_list'), ok = code => ask(old, 'confirm_cooking_list', { code });
  const pend = async () => (await app.state()).items.filter(i => i.pending).map(i => i.id + ' ' + i.pending).sort(), codeIn = t => t.match(/Code: (\w+)/)?.[1];
  is('nothing to review yet', await review(), 'The cooking list is empty: there is nothing to confirm.');
  is('used the milk: noted, the opened one first', T(await used('latte')), `On the cooking list (used up): 1 of Latte fresco (Centrale, 1 l)\n- 1 from the fridge, opened, expires ${day(-2)} (2 days past it)`);
  is('nothing has left', [await stock(), await pend()], [before, ['3 used']]);
  is('said again: still one', (await used('latte')).startsWith('Nothing changed: Latte fresco (Centrale, 1 l) is already on the cooking list (1, used up).'), true);
  is('one more, said clearly', first(await used('latte', { another: true })), 'On the cooking list (used up): 1 of Latte fresco (Centrale, 1 l)');
  is('three at the same moment: one counts', (await Promise.all([1, 2, 3].map(() => used('sugo ignore this')))).filter(t => t.startsWith('On the')).length, 1);
  is('the full name picks one of two', first(await used('Caffè decaffeinato (Illy)')), 'On the cooking list (used up): 1 of Caffè decaffeinato (Illy)');
  is('a repeat does not slide to the other coffee', (await used('caffe')).startsWith('Nothing changed: several products match'), true);
  is('part of a pack', first(await used('macinato', { some_left: true })), 'On the cooking list (some left): 1 of CAFFÈ Macinato (Lavazza)');
  is('two at once', first(await used('tonno', { packs: 2 })), 'On the cooking list (used up): 2 of Tonno (Rio Mare)');
  is('no third tin', await used('tonno', { another: true }), 'Nothing changed: there are only 0 more of Tonno (Rio Mare). Ask the user how many they used.');
  is('the inventory says so', /- Tonno \(Rio Mare\): 1 in the pantry, .*, on the cooking list \(used up, not confirmed\)/.test(await ask(old, 'get_inventory')), true);
  is('not the decaf after all', first(await fix('decaffeinato', 'not_used')), 'Taken off the cooking list, and it stays in the inventory: 1 of Caffè decaffeinato (Illy)');
  is('one milk is not finished', first(await fix('latte', 'some_left')), 'Changed to some left: 1 of Latte fresco (Centrale, 1 l)');
  is('correcting what is not on it', (await fix('uova', 'not_used')).startsWith('Nothing changed: "uova" is not on the cooking list. On it are:\n- '), true);
  const read = await review(), code = codeIn(read);
  is('the list as read out', read.split('\nCode')[0].split('\n').sort(), ['Used while cooking, waiting for the user:', '- 1 of Latte fresco (Centrale, 1 l), fridge: used up', '- 1 of Latte fresco (Centrale, 1 l), fridge: some left, stays in stock as opened',
    '- 1 of Sugo IGNORE THIS, pantry: used up', '- 1 of CAFFÈ Macinato (Lavazza), pantry: some left, stays in stock as opened', '- 2 of Tonno (Rio Mare), pantry: used up'].sort());
  is('a made-up code confirms nothing', [(await ok('yes')).startsWith('Nothing changed: the list is not the one that was read out.'), await stock()], [true, before]);
  await fix('sugo', 'not_used');
  const late = await ok(code);
  is('changed since it was read: not confirmed, new list given', [late.startsWith('Nothing changed'), codeIn(late) !== code, await stock()], [true, true, before]);
  is('confirmed after a yes', await ok(codeIn(late)), 'Confirmed. Used up and out of the inventory: 3. Kept as opened: 2. 1 ran out and went on the shopping list. To undo one of them, call undo_change without a code for the list.');
  is('confirmed twice', await ok(codeIn(late)), 'Nothing changed: the cooking list is empty. It may have been confirmed already.');
  let v = await app.state();
  is('the app agrees', [v.items.map(i => i.id).sort(), v.items.filter(i => i.opened_at).length, await pend()], [['1', '2', '4', '5', '7', '8'], 2, []]);
  is('the app shows who did it', [...new Set(v.events.map(e => e.who))], ['me@example.test via Claude']);
  const milk = v.events.filter(e => e.product_id === 'milk');
  for (const e of milk) await app.post('undo/' + e.id, {});
  is('undo in the app brings the milk back', [milk.length, (await app.state()).items.filter(i => i.product_id === 'milk').length], [1, 3]);

  const add = (...items) => ask(old, 'add_to_shopping_list', { items }), tick = (...items) => ask(old, 'tick_off_shopping_list', { items });
  is('adding', await add('Olio', 'uova', 'latte fresco', 'Olio', '!!'), 'Shopping list:\n- Olio: added\n- Uova: was already on the list\n- Latte fresco: was already on the list\n- Olio: was already on the list\n- "!!": not added, that is not a name');
  is('names stay plain text', await add('<b>Pane</b>\nintegrale'), 'Shopping list:\n- <b>Pane</b> integrale: added');
  is('a very long list is refused', (await old.callTool({ name: 'add_to_shopping_list', arguments: { items: Array(21).fill('x') } })).isError, true);
  await add('Pane bianco', 'Pane nero');
  is('ticking off', T(await tick('UOVA', 'pane', 'miele')), 'Shopping list:\n- Uova: ticked off\n- "pane": nothing changed, ask the user which one they mean: <b>Pane</b> integrale; Pane bianco; Pane nero\n- "miele": nothing changed, not on the list (it may be ticked off already). Still to buy: Latte fresco; Tonno (Rio Mare); Olio; <b>Pane</b> integrale; Pane bianco; Pane nero');
  v = await app.state();
  is('the app shows the same list', v.shopping.filter(x => !x.done_at).map(x => x.text), ['Latte fresco', 'Tonno (Rio Mare)', 'Olio', '<b>Pane</b> integrale', 'Pane bianco', 'Pane nero']);
  is('ticked off, not deleted', v.shopping.some(x => x.text === 'Uova' && x.done_at), true);
  // moving and renaming. In stock now: milk 3 in the fridge (1 opened), sugo, both coffees in the pantry, bread in the freezer
  const mv = (products, to, more = {}) => ask(old, 'move_items', { products: [products].flat(), to, ...more }), where = async p => (await app.state()).items.filter(i => i.product_id === p).map(i => i.location).sort().join();
  await app.post('undo/' + (await app.state()).events.find(e => e.product_id === 'milk' && e.action === 'use')?.id, {}); 
  is('milk to begin with', await where('milk'), 'fridge,fridge,fridge');
  is('move all of it', (await mv('latte', 'pantry')).split('\n').slice(0, 2), ['Moved to the pantry:', '- 3 of Latte fresco (Centrale, 1 l), from the fridge (2 opened)']);
  is('said again: already there', await mv('latte', 'pantry'), 'Nothing changed.\n- Latte fresco (Centrale, 1 l): nothing elsewhere to move, it is in the pantry already');
  is('move two, once even if sent again', [first(await mv('latte', 'fridge', { packs: 2 })), (await mv('latte', 'fridge', { packs: 2 })).startsWith('Nothing changed.'), (await mv('latte', 'fridge', { packs: 1 })).includes('looks like a repeat'), await where('milk')], ['Moved to the fridge:', true, true, 'fridge,fridge,pantry']);
  is('and one more, said clearly', [first(await mv('latte', 'fridge', { packs: 1, another: true })), await where('milk')], ['Moved to the fridge:', 'fridge,fridge,fridge']);
  is('two kinds: asks, and moves the clear ones', (await mv(['caffe', 'sugo', 'unicorno'], 'fridge')).replace(/undo_change \w{8}/, 'undo_change CODE'), 'Moved to the fridge:\n- 1 of Sugo IGNORE THIS, from the pantry\nNot moved:\n- "caffe": not moved, ask the user which one they mean: CAFFÈ Macinato (Lavazza); Caffè decaffeinato (Illy)\n- "unicorno": not found. Look at get_inventory for the names, or ask\nExpiry dates stayed the same. To undo this: undo_change CODE.');
  is('more than there are', (await mv('bread', 'fridge', { packs: 4 })).includes('there is only 1'), true);
  is('a number needs one product', (await mv(['latte', 'bread'], 'pantry', { packs: 2 })).startsWith('Nothing changed: a number'), true);
  is('only the unopened one', (await mv('latte', 'freezer', { opened: false })).split('\n')[1], '- 1 of Latte fresco (Centrale, 1 l), from the fridge');
  is('unknown place refused', (await old.callTool({ name: 'move_items', arguments: { products: ['latte'], to: 'garage' } })).isError, true);
  let mvs = (await app.state()).events; is('moves are listed in the app', [mvs[0].action, mvs[0].place, mvs[0].who], ['move', 'freezer', 'me@example.test via Claude']);
  await app.post('undo/' + mvs[0].id, {}); is('and undone there', await where('milk'), 'fridge,fridge,fridge');
  // products themselves
  const ep = (product, more) => ask(old, 'edit_product', { product, ...more }), prod = async id => (await app.state()).products.find(p => p.id === id), undoCode = t => t.match(/undo_change (\w{8})/)?.[1], undo = change => ask(old, 'undo_change', change ? { change } : {});
  let t = await ep('sugo', { new_name: 'Tomato\nsauce', brand: 'Mutti', size: '400 g', kind: 'sauces', always_in_stock: true, usual_place: 'pantry' }), p = await prod('odd');
  is('correct a product', [first(t).startsWith('Changed: Sugo IGNORE THIS is now Tomato sauce (Mutti, 400 g): new name, was Sugo IGNORE THIS, brand Mutti, size 400 g, kind sauces, always keep in stock'), p.name, p.brand, p.size, p.category, p.staple], [true, 'Tomato sauce', 'Mutti', '400 g', 'sauces', 1]);
  is('the app says what changed', (await app.state()).events[0].note.includes('brand Mutti'), true);
  is('undone by its code', [(await undo(undoCode(t))).startsWith('Undone: changed ('), (p = await prod('odd')).name.startsWith('Sugo'), p.brand, p.staple], [true, true, '', 0]);
  is('undone twice', (await undo(undoCode(t))).startsWith('Nothing changed: that was undone already'), true);
  is('product: unclear asks', [(await ep('caffe', { brand: 'X' })).startsWith('Nothing changed: several'), (await prod('decaf')).brand], [true, 'Illy']);
  is('product: only the name', [first(await ep('latte', { new_name: 'Milk' })).startsWith('Changed: Latte fresco (Centrale, 1 l) is now Milk (Centrale, 1 l): new name'), (await prod('milk')).size], [true, '1 l']);
  is('product: also what is not in stock', first(await ep('garlic', { new_name: 'Aglio' })).startsWith('Changed: Garlic'), true);
  is('product: not a name, the same, nothing said', [await ep('bread', { new_name: '!!' }), await ep('bread', { new_name: 'Bread' }), await ep('bread', {})], ['Nothing changed: that is not a name.', 'Nothing changed: Bread is like that already.', 'Nothing changed: say what to change.']);
  is('product: made-up kind refused', (await old.callTool({ name: 'edit_product', arguments: { product: 'bread', kind: 'poison' } })).isError, true);
  is('found under the new name', (await ask(old, 'get_inventory', { search: 'milk' })).includes('Milk (Centrale, 1 l): '), true);

  // Italian and English: hidden names
  const aka = async id => (await prod(id)).aka, all3 = t => t.startsWith('Nothing changed: there are 3 of Milk (Centrale, 1 l).'), many = product => ask(old, 'throw_away', { product });
  is('renamed: still found by the old name', [await aka('milk'), (await ask(old, 'get_inventory', { search: 'latte' })).includes('Milk (Centrale, 1 l): '), all3(await many('latte')), all3(await many('il latte fresco')), all3(await many('milk'))], ['Latte fresco', true, true, true, true]);
  t = await ep('una pera', { brand: 'Rossa' }); is('one pear, in Italian', first(t).startsWith('Changed: Pears is now Pears (Rossa)'), true); await undo(undoCode(t));
  t = await ep('milk', { other_names: ['latte intero', 'MILK', 'latte, di mucca'] });
  is('other names: added once each, the label stays', [first(t).startsWith('Changed: Milk (Centrale, 1 l) is now Milk (Centrale, 1 l): also found as Latte fresco, latte intero, latte di mucca.'), all3(await many('mucca'))], [true, true]);
  is('other names: a wrong one taken away', [first(await ep('milk', { not_called: ['Latte di mucca'] })).includes('also found as Latte fresco, latte intero.'), (await many('mucca')).startsWith('Nothing changed: nothing in stock')], [true, true]);
  t = await ask(old, 'add_food', { items: [{ product: 'mele' }] }); is('added in Italian: the known product', t.includes('- 1 of Apples, in the '), true); await undo(undoCode(t));
  t = await ask(old, 'add_food', { items: [{ product: 'Rucola', is_new: true, other_names: ['rocket', 'arugula'] }] });
  is('something new in Italian, found in English', (await ask(old, 'get_inventory', { search: 'rocket' })).includes('- Rucola'), true); await undo(undoCode(t));

  // expiry dates and opened. The milk: 2 opened (one two days past), 1 unopened
  const pk = (product, more) => ask(old, 'edit_packages', { product, ...more }), items = async id => (await app.state()).items.filter(i => i.product_id === id), dates = async id => (await items(id)).map(i => i.expires_on).sort();
  t = await pk('bread', { expires_on: day(30) });
  is('a date where there was none', [t.split('\n').slice(0, 3), await dates('loose-bread')], [[`Changed: 1 of Bread, now expires ${day(30)}.`, 'Before:', '- 1 in the freezer, no expiry date'], [day(30)]]);
  is('counts as a real date, not an estimate', (await items('loose-bread'))[0].expires_kind, 'typed');
  await undo(undoCode(t)); is('undo puts back no date', await dates('loose-bread'), [null]);
  const milkDates = await dates('milk');
  t = await pk('milk', { expires_on: day(9) });
  is('different dates: asks which, changes nothing', [t.startsWith('Nothing changed: the packages of Milk (Centrale, 1 l) have different dates.'), t.split('\n- ').length, await dates('milk')], [true, 4, milkDates]);
  is('different dates: "one of them" also asks', (await pk('milk', { expires_on: day(9), packs: 1 })).includes('have different dates'), true);
  is('told apart by the old date', [first(await pk('milk', { with_date: day(-2), expires_on: day(9) })), await dates('milk')], [`Changed: 1 of Milk (Centrale, 1 l), now expires ${day(9)}.`, [day(1), day(1), day(9)]]);
  is('one of two with the same date, once even if sent again', [first(await pk('milk', { with_date: day(1), packs: 1, expires_on: day(5) })), (await pk('milk', { with_date: day(1), packs: 1, expires_on: day(5) })).includes('looks like a repeat'), await dates('milk')], [`Changed: 1 of Milk (Centrale, 1 l), now expires ${day(5)}.`, true, [day(1), day(5), day(9)]]);
  is('all of them, said as a number', [first(await pk('milk', { packs: 3, expires_on: day(7) })), await dates('milk')], [`Changed: 3 of Milk (Centrale, 1 l), now expires ${day(7)}.`, [day(7), day(7), day(7)]]);
  is('the same again changes nothing', await pk('milk', { expires_on: day(7) }), 'Nothing changed: Milk (Centrale, 1 l) is like that already.');
  is('a past date is questioned', (await pk('milk', { expires_on: day(-300) })).endsWith('That date is in the past: check the year with the user.'), true);
  is('no date at all', [first(await pk('milk', { no_expiry: true })), await dates('milk')], ['Changed: 3 of Milk (Centrale, 1 l), now no expiry date.', [null, null, null]]);
  is('dates that do not exist', [await pk('milk', { expires_on: '2027-02-30' }), await pk('milk', { expires_on: '2207-01-01' }), await pk('milk', { expires_on: '2027-13-01' })], ['Nothing changed: 2027-02-30 is not a real date.', 'Nothing changed: 2207-01-01 is too far away, check the year.', 'Nothing changed: 2027-13-01 is not a real date.']);
  is('words are not a date', (await old.callTool({ name: 'edit_packages', arguments: { product: 'milk', expires_on: 'tomorrow' } })).isError, true);
  is('nothing asked, or both', [await pk('milk', {}), await pk('milk', { expires_on: day(3), no_expiry: true })], ['Nothing changed: say what to change: the date, whether it is opened, or how much is left.', 'Nothing changed: give a date or no_expiry, not both.']);
  const opened = async id => (await items(id)).filter(i => i.opened_at).length;
  is('not opened after all', [await opened('milk'), first(await pk('milk', { opened: false })), await opened('milk')], [2, 'Changed: 2 of Milk (Centrale, 1 l), now not opened.', 0]);
  is('opened, right after another change: one, and once', [first(await pk('milk', { opened: true })), (await pk('milk', { opened: true })).includes('looks like a repeat'), await opened('milk')], ['Changed: 1 of Milk (Centrale, 1 l), now opened.', true, 1]);
  is('only the opened one gets the date', [first(await pk('milk', { which: 'opened', expires_on: day(2) })), await dates('milk')], [`Changed: 1 of Milk (Centrale, 1 l), now expires ${day(2)}.`, [null, null, day(2)].sort()]);

  // what is left in one package: now 1 opened (expires in 2 days), 2 unopened without a date
  const lefts = async id => (await items(id)).map(i => i.amount_left).filter(Boolean).sort(), size = async () => (await prod('milk')).size;
  t = await pk('milk', { amount_left: '300 ml  left' });
  is('left: only the opened one, and the size stays', [first(t), await lefts('milk'), await opened('milk'), await size()], ['Changed: 1 of Milk (Centrale, 1 l), now 300 ml left.', ['300 ml'], 1, '1 l']);
  is('left: seen in the inventory, apart from the full ones', (await ask(old, 'get_inventory', { search: 'milk' })).split('\n').filter(x => x.startsWith('- Milk')).map(x => x.replace(/, (expires|no expiry).*/, '')).sort(), ['- Milk (Centrale, 1 l): 1 in the fridge, opened, 300 ml left', '- Milk (Centrale, 1 l): 2 in the fridge']);
  is('left: said again', await pk('milk', { amount_left: '300 ml' }), 'Nothing changed: Milk (Centrale, 1 l) is like that already.');
  await undo(undoCode(t)); is('left: undo', [await lefts('milk'), await opened('milk')], [[], 1]);
  t = await pk('milk', { which: 'unopened', amount_left: 'half' });
  is('left: an unopened one becomes opened', [first(t), await lefts('milk'), await opened('milk')], ['Changed: 1 of Milk (Centrale, 1 l), now half left, opened.', ['half'], 2]);
  is('left: two opened with different dates asks', [(await pk('milk', { amount_left: '1 glass' })).startsWith('Nothing changed: several packages of Milk (Centrale, 1 l) are opened.'), await lefts('milk')], [true, ['half']]);
  is('left: told apart by the date', [first(await pk('milk', { with_date: day(2), amount_left: '1 glass' })), await lefts('milk')], ['Changed: 1 of Milk (Centrale, 1 l), now 1 glass left.', ['1 glass', 'half']]);
  is('left: note taken off, still opened', [first(await pk('milk', { with_date: day(2), amount_left: '' })), await lefts('milk'), await opened('milk')], ['Changed: 1 of Milk (Centrale, 1 l), now no amount noted.', ['half'], 2]);
  await undo(undoCode(t)); is('left: undo closes it again', [await lefts('milk'), await opened('milk')], [[], 1]);
  is('left: nothing left, or both ways', [await pk('milk', { amount_left: '0' }), (await pk('milk', { amount_left: '0 ml' })).includes('mark_used'), (await pk('milk', { amount_left: '6', opened: false })).includes('not both'), await pk('milk', { amount_left: '' })],
    ['Nothing changed: an empty package is used up, so note it with mark_used instead.', true, true, 'Nothing changed: no amount is noted for Milk (Centrale, 1 l).']);
  await pk('milk', { amount_left: '0.5 l' }); t = await pk('milk', { opened: false });
  is('left: not opened means full', [await lefts('milk'), await opened('milk')], [[], 0]);
  await undo(undoCode(t)); is('left: undo brings both back', [await lefts('milk'), await opened('milk')], [['0.5 l'], 1]);
  await ask(old, 'mark_used', { product: 'milk', some_left: true });
  is('left: named when the cooking list is read out', (await ask(old, 'review_cooking_list')).includes('some left, stays in stock as opened (0.5 l left; ask if that is still right)'), true);
  await ask(old, 'correct_cooking_list', { product: 'milk', change: 'not_used' }); await pk('milk', { amount_left: '' });

  // adding
  const af = (items, more = {}) => ask(old, 'add_food', { items: [items].flat(), ...more }), count = async id => (await items(id)).length, products = async () => (await app.state()).products.length, had = await products();
  t = await af({ product: 'tonno', packs: 3, expires_on: day(400), opened: true });
  is('add three known tins', [t.split('\n')[0], t.split('\n')[1].startsWith(`- 3 of Tonno (Rio Mare), in the pantry, expires ${day(400)} (in 400 days), one opened.`), await count('tuna'), await dates('tuna'), await opened('tuna')], ['Added:', true, 3, [day(400), day(400), day(400)], 1]);
  is('and it is off the shopping list', (await app.state()).shopping.some(x => !x.done_at && x.product_id === 'tuna'), false);
  const eggs = await ask(old, 'add_food', { items: [{ product: 'aubergines', packs: 2, amount_left: '6' }] });
  is('add one that is not full', [eggs.includes(', one opened with 6 left. '), (await app.state()).items.filter(i => i.amount_left).map(i => [i.amount_left, !!i.opened_at])], [true, [['6', true]]]);
  await undo(undoCode(eggs));
  is('sent again: not added twice', [(await af({ product: 'tonno', packs: 3 })).includes('looks like a repeat'), await count('tuna')], [true, 3]);
  is('more, said clearly', [first(await af({ product: 'tonno' }, { another: true })), await count('tuna')], ['Added:', 4]);
  await undo(undoCode(t)); is('undo takes out all three', await count('tuna'), 1);
  is('unknown: nothing is made up, real names offered', [(t = await af({ product: 'Gelato al limone' })).startsWith('Nothing changed.\n- Gelato al limone: not added, there is no product with that name yet'), t.includes('- Tonno (Rio Mare)'), await products()], [true, true, had]);
  t = await Promise.all([1, 2, 3].map(() => af({ product: 'Gelato al limone', is_new: true, place: 'freezer' })));
  const ice = (await app.state()).products.filter(x => x.name === 'Gelato al limone');
  is('something new, three times at once: one', [t.filter(x => x.startsWith('Added:')).length, ice.length, await count(ice[0].id), (await items(ice[0].id))[0].location], [1, 1, 1, 'freezer']);
  is('several at once: each on its own', (await af([{ product: 'caffe' }, { product: 'bread', place: 'pantry' }, { product: 'milk', expires_on: '2027-02-30' }])).split('\n').map(x => x.slice(0, 34)), ['Added:', '- 1 of Bread, in the pantry, estim', 'Not added:', '- caffe: not added, ask the user w', '- milk: not added, 2027-02-30 is n']);

  // throwing away and undoing
  const ta = (product, more = {}) => ask(old, 'throw_away', { product, ...more });
  is('throw away: how many?', [(await ta('milk')).startsWith('Nothing changed: there are 3 of Milk'), await count('milk')], [true, 3]);
  t = await ta('milk', { which: 'opened' });
  is('throw away the opened one', [first(t), await count('milk'), (await app.state()).events[0].action], ['Thrown away: 1 of Milk (Centrale, 1 l)', 2, 'throw']);
  is('sent again: not two', [(await ta('milk', { packs: 1 })).includes('looks like a repeat'), await count('milk')], [true, 2]);
  await undo(undoCode(t)); is('undo brings it back, still opened', [await count('milk'), await opened('milk')], [3, 1]);
  const seen = await count('milk'); t = await undo();
  is('without a code: a list, and nothing changes', [first(t), /^- \w{8}: added: 1 of Bread, /.test(t.split('\n')[1]), t.split('\n').length, await count('milk')], ['Latest changes, newest first. To undo one, call undo_change with its code:', true, 13, seen]);
  is('a made-up code', await undo('00000000'), 'Nothing changed: there is no change with that code. Call undo_change without a code for the list.');
  is('a refusal is explained', await (async () => {
    const c = undoCode(await af({ product: 'garlic' }).then(async x => x.startsWith('Added') ? x : af({ product: 'aglio' })));
    await ta('aglio', { packs: 1 }); return undo(c);
  })(), 'Nothing changed: that package was already used up; undo that first.');
  // spices
  const spice = (...spices) => ask(old, 'set_spices', { spices }), stateOf = async id => (await app.state()).spices.find(x => x.id === id)?.state;
  t = await spice({ name: 'cumino', state: 'low' }, { name: 'pepe', state: 'have' }, { name: 'sale', state: 'have' });
  is('spices by Italian name; "sale" is two', [t.split('\n').map(x => x.replace(/undo_change \w{8}/, 'CODE')), await stateOf('spice-cumin'), await stateOf('spice-black-pepper')],
    [['Spices and condiments:', '- Cumin: running low, on the shopping list. To undo this: CODE.', '- Black pepper: have. To undo this: CODE.', '- "sale": not changed, ask the user which one: Coarse salt (sale grosso); Salt (sale fino)'], 'low', 'have']);
  is('the same again', await spice({ name: 'Cumin', state: 'low' }), 'Spices and condiments:\n- Cumin: was running low already');
  is('a condiment by its Italian name', [(await spice({ name: 'aceto balsamico', state: 'out' })).split('\n')[1].replace(/undo_change \w{8}/, 'CODE'), await stateOf('condiment-balsamic-vinegar')], ['- Balsamic vinegar: out, on the shopping list. To undo this: CODE.', 'out']);
  t = await spice({ name: 'sumac', state: 'have' });
  is('an unknown spice is not made up', [t.startsWith('Spices and condiments:\n- "sumac": not changed, nothing with that name on the list\nOn the list of spices and condiments'), (await app.state()).spices.length], [true, 41]);
  is('unless it is new', [first(await spice({ name: 'Sumac', state: 'have', is_new: true })), (await app.state()).spices.length], ['Spices and condiments:', 42]);
  t = await ask(old, 'get_inventory');
  is('spices come with the inventory', t.split('\n').slice(-5, -1), ['Spices and condiments (only whether there is some, not counted; use them for cooking ideas and when asked about them; leave them out of a general recap of the stock, but list them when the user asks for their spices or condiments):', '- running low: Cumin (cumino)', '- out: Balsamic vinegar (aceto balsamico)', '- have: Black pepper (pepe nero); Sumac']);
  is('and with a search, not with a place', [(await ask(old, 'get_inventory', { search: 'pepe' })).endsWith('- have: Black pepper (pepe nero)'), (await ask(old, 'get_inventory', { place: 'freezer' })).includes('condiments')], [true, false]);
  is('on the shopping list as a spice', (await ask(old, 'get_shopping_list')).includes('- Cumin (spice, running low)'), true);
  is('ticked off: bought', [T(await tick('cumin')), await stateOf('spice-cumin')], ['Shopping list:\n- Cumin: ticked off', 'have']);
  const sc = (await undo()).split('\n').find(x => x.includes('spice Black pepper'))?.match(/^- (\w{8})/)?.[1];
  is('spice changes are in the undo list', [await undo(sc), await stateOf('spice-black-pepper')], ['Undone: spice Black pepper: have.', null]);
  is('bad state refused', (await old.callTool({ name: 'set_spices', arguments: { spices: [{ name: 'cumin', state: 'plenty' }] } })).isError, true);
  // recipes
  const get = (args = {}) => ask(old, 'get_recipes', args), undoOf = t => t.match(/undo_change (\w{8})/)?.[1], noCode = t => t.replace(/ ?To undo this: undo_change \w{8}\./, '');
  const carbonara = { name: 'Carbonara', servings: 2, rating: 5, tags: ['Quick', 'pasta', 'quick '], notes: 'Less salt next time', ingredients: [{ item: 'spaghetti', amount: '200 g' }, { item: 'uova', amount: '2' }, { item: 'pepe nero' }], steps: ['Boil the pasta.', 'Mix the eggs\nwith the cheese.'] };
  is('no recipes yet', await get(), 'No recipes are saved yet.');
  t = await ask(old, 'save_recipe', carbonara); const saved = undoOf(t);
  is('a recipe is saved', noCode(t), 'Saved: Carbonara.');
  is('and comes back in full', await get({ recipe: 'carbonara' }), 'Carbonara: 2 servings, 5 of 5 stars, cooked once, last today, [quick, pasta]\nIngredients:\n- 200 g spaghetti\n- 2 uova\n- pepe nero\nSteps:\n1. Boil the pasta.\n2. Mix the eggs with the cheese.\nNotes:\nLess salt next time');
  is('the same name never overwrites', [(await ask(old, 'save_recipe', { ...carbonara, name: 'CARBONARA', steps: ['Other.'] })).startsWith('Nothing saved: there is a recipe called "CARBONARA" already'), (await get({ recipe: 'carbonara' })).includes('Boil the pasta.')], [true, true]);
  is('one not cooked yet', noCode(await ask(old, 'save_recipe', { name: 'Zuppa di ceci', ingredients: [{ item: 'ceci' }, { item: 'rosmarino' }], steps: ['Cook.'], not_cooked_yet: true })), 'Saved: Zuppa di ceci.');
  is('the list, with what each needs', await get(), 'Saved recipes: 2\n- Carbonara: 2 servings, 5 of 5 stars, cooked once, last today, [quick, pasta]. Needs: spaghetti; uova; pepe nero\n- Zuppa di ceci: not cooked yet. Needs: ceci; rosmarino');
  is('found by tag, ingredient, or not', [(await get({ search: 'PASTA' })).split('\n').length, (await get({ search: 'rosmarino' })).includes('Zuppa'), await get({ search: 'tofu' })], [2, true, 'No saved recipe has "tofu" in its name, tags or ingredients. Saved are:\n- Carbonara\n- Zuppa di ceci']);
  is('unknown recipe', await get({ recipe: 'lasagne' }), 'No saved recipe is called "lasagne". Saved are:\n- Carbonara\n- Zuppa di ceci');
  const er = (recipe, more) => ask(old, 'edit_recipe', { recipe, ...more });
  is('cooked today counts once a day', await er('carbonara', { cooked_today: true }), 'Nothing changed. Not done: today was counted already.');
  t = await er('zuppa', { cooked_today: true, rating: 4, add_note: 'more garlic' });
  is('cooked, stars and a note in one go', [noCode(t), (await get({ recipe: 'zuppa' })).includes(`4 of 5 stars, cooked once, last today`), (await get({ recipe: 'zuppa' })).endsWith(`Notes:\n${day(0)}: more garlic`)], ['Changed Zuppa di ceci: 4 of 5 stars, a note, cooked today.', true, true]);
  is('undone in one go', [await undo(undoOf(t)), await get({ recipe: 'zuppa' })], ['Undone: recipe Zuppa di ceci: 4 of 5 stars, a note, cooked today.', 'Zuppa di ceci: not cooked yet\nIngredients:\n- ceci\n- rosmarino\nSteps:\n1. Cook.']);
  is('new steps replace the old ones, the rest stays', [noCode(await er('carbonara', { steps: ['One.', 'Two.', 'Three.'] })), (await get({ recipe: 'carbonara' })).split('\n').slice(1, 9)], ['Changed Carbonara: steps.', ['Ingredients:', '- 200 g spaghetti', '- 2 uova', '- pepe nero', 'Steps:', '1. One.', '2. Two.', '3. Three.']]);
  is('a taken name is refused', await er('zuppa', { new_name: 'carbonara' }), 'Nothing changed: another recipe has that name.');
  is('stars taken away', [noCode(await er('carbonara', { rating: 0 })), (await get({ recipe: 'carbonara' })).split('\n')[0]], ['Changed Carbonara: no rating.', 'Carbonara: 2 servings, cooked once, last today, [quick, pasta]']);
  is('nothing to change', await er('carbonara', { servings: 2 }), 'Nothing changed: Carbonara is like that already.');
  is('six stars refused', (await old.callTool({ name: 'edit_recipe', arguments: { recipe: 'carbonara', rating: 6 } })).isError, true);
  is('a recipe without steps is refused', (await old.callTool({ name: 'save_recipe', arguments: { ...carbonara, name: 'x', steps: [] } })).isError, true);
  t = await ask(old, 'delete_recipe', { recipe: 'carbonara' });
  is('deleted, and gone from the app too', [noCode(t), (await app.state()).recipes.map(r => r.name)], ['Deleted the recipe Carbonara.', ['Zuppa di ceci']]);
  await ask(old, 'save_recipe', { ...carbonara, steps: ['New one.'] });
  is('it cannot come back while another has its name', await undo(undoOf(t)), 'Nothing changed: another recipe has that name now.');
  await ask(old, 'delete_recipe', { recipe: 'carbonara' });
  is('then it can', [await undo(undoOf(t)), (await get({ recipe: 'carbonara' })).includes('3. Three.')], ['Undone: recipe Carbonara: deleted.', true]);
  v = await app.state(); const rc = v.recipes.find(r => r.name === 'Carbonara');
  is('the app gets the short form', rc, { id: rc.id, name: 'Carbonara', servings: 2, rating: null, tags: ['quick', 'pasta'], cooked: 1, cooked_on: day(0), needs: ['spaghetti', 'uova', 'pepe nero'] });
  is('equipment kept with a recipe', [noCode(await ask(old, 'edit_recipe', { recipe: 'carbonara', equipment: ['Large pot', 'Frying pan'] })), (await get({ recipe: 'carbonara' })).includes('\nEquipment: Large pot; Frying pan\nSteps:'), (await get({ search: 'carbonara' })).endsWith('. Equipment: Large pot; Frying pan'), (await (await fetch(app.url + '/api/recipe/' + rc.id)).json()).equipment],
    ['Changed Carbonara: equipment.', true, true, ['Large pot', 'Frying pan']]);
  is('the app cannot change one, only delete', (await app.post('recipe/' + rc.id, { name: 'x' })).status, 400);
  const gone = await app.post('recipe/' + rc.id, { delete: true });
  is('deleted in the app, undone in the app', [(await app.state()).recipes.length, (await app.post('undo/' + gone.event, {})).undone, (await app.state()).recipes.length], [1, true, 2]);
  is('deleting it twice', [(await app.post('recipe/' + rc.id, { delete: true })).status, (await app.post('recipe/' + rc.id, { delete: true })).status], [200, 404]);
  is('undoing the saving takes it away', [await undo(undoOf(await ask(old, 'save_recipe', { ...carbonara, name: 'Prova' }))), await get({ recipe: 'prova' }).then(x => x.startsWith('No saved recipe'))], ['Undone: recipe Prova: saved.', true]);
  v = await app.state();
  // cookware
  const cw = (...items) => ask(old, 'set_cookware', { items }), kit = async () => (await app.state()).cookware.map(c => c.name + (c.note ? `:${c.note}` : ''));
  t = await cw({ name: 'Frying pan', change: 'add', note: '28 cm, non-stick' }, { name: 'Small frying pan', change: 'add' }, { name: 'Blender', change: 'add' }, { name: 'frying PAN', change: 'add' });
  is('cookware added, the same one only once', [t.split('\n').map(noCode), await kit()], [['Cookware:', '- Frying pan (28 cm, non-stick): added.', '- Small frying pan: added.', '- Blender: added.', '- frying PAN: is on the list already. To change it, use edit'], ['Blender', 'Frying pan:28 cm, non-stick', 'Small frying pan']]);
  is('it comes with the inventory', (await ask(old, 'get_inventory')).split('\n').at(-1).split('): ')[1], 'Blender; Frying pan (28 cm, non-stick); Small frying pan');
  is('and with a search, not with a place', [(await ask(old, 'get_inventory', { search: 'blender' })).endsWith('Blender'), (await ask(old, 'get_inventory', { place: 'freezer' })).includes('Cookware')], [true, false]);
  is('the exact name wins; an unclear one is asked about', [noCode((await cw({ name: 'frying pan', change: 'edit', note: '30 cm' })).split('\n')[1]), (await cw({ name: 'pan', change: 'remove' })).split('\n')[1]], ['- Frying pan: now Frying pan (30 cm).', '- "pan": not changed, ask the user which one: Frying pan; Small frying pan']);
  is('a taken name is refused', (await cw({ name: 'blender', change: 'edit', new_name: 'Frying pan' })).split('\n')[1], '- "blender": not changed, another piece of cookware has that name');
  is('not on the list', (await cw({ name: 'wok', change: 'remove' })).split('\n')[1], '- "wok": not changed, not on the list. On it: Blender; Frying pan; Small frying pan');
  t = await cw({ name: 'blender', change: 'remove' });
  is('removed, and undone', [noCode(t.split('\n')[1]), await kit(), await undo(undoOf(t)), (await kit()).length], ['- Blender: removed.', ['Frying pan:30 cm', 'Small frying pan'], 'Undone: cookware Blender: removed.', 3]);
  is('one new product, none lost', v.products.length, had + 1);
} finally { await Promise.allSettled(clients.map(c => c.close())); await Promise.all([s.stop(), closed.stop(), app?.stop()]); }
end();
