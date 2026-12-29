import { start, checks } from './server.mjs';
import { categoryOf } from '../src/category.ts';
import { choose, meanings } from '../src/dates.ts';
const s = await start(), { is, end } = checks('inventory rules');
const op = () => crypto.randomUUID();
const add = (o = {}) => s.post('scan', { op: op(), mode: 'add', ...o }), use = (o = {}) => s.post('scan', { op: op(), mode: 'use', ...o });
const PASTA = '8076800195057', MILK = '8002670007503', rome = n => { const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date()).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
try {
  let r = await use({ code: PASTA });
  is('using something never bought', [r.result, r.name], ['not_in_stock', 'Spaghetti n.5']);
  const first = op();
  r = await add({ op: first, code: PASTA });
  is('known product', [r.result, r.product.name, r.product.brand, r.item.location, r.left], ['add', 'Spaghetti n.5', 'Barilla', 'pantry', 1]);
  is('pasta estimate', r.item.expires_on, rome(365));
  const again = await add({ op: first, code: PASTA });
  is('same request twice counts once', [again.event === r.event, again.left], [true, 1]);
  const twin = op(), both = await Promise.all([add({ op: twin, code: PASTA }), add({ op: twin, code: PASTA })]);
  is('same request twice at once', [both[0].event === both[1].event, (await s.state()).items.length], [true, 2]);
  const before = s.calls.length; await add({ code: PASTA });
  is('lookup only happens the first time', s.calls.length, before);

  r = await add({ code: MILK });
  is('milk: Italian name, fridge, a week', [r.product.name, r.item.location, r.item.expires_on], ['Latte fresco intero', 'fridge', rome(7)]);
  const late = r.item.id;
  const early = (await add({ code: MILK, days: 2 })).item.id;
  is('soonest to expire goes first', (await use({ code: MILK })).item.id, early);
  const opened = (await add({ code: MILK, days: 30 })).item.id;
  await s.post('item/' + opened, { opened: true });
  r = await use({ code: MILK });
  is('an opened one goes before that', [r.item.id, r.left], [opened, 1]);
  is('undo brings it back', [(await s.post('undo/' + r.event, {})).undone, (await s.state()).items.some(i => i.id === opened)], [true, true]);
  await use({ code: MILK });

  await s.post('product/' + r.product.id, { staple: true });
  r = await use({ code: MILK });
  is('last one of a staple goes on the list', [r.item.id, r.left, r.listed, (await s.state()).shopping.map(x => x.text)], [late, 0, true, ['Latte fresco intero (Centrale)']]);
  await s.post('undo/' + r.event, {});
  is('undo also takes it off the list', (await s.state()).shopping.length, 0);
  await use({ code: MILK });
  r = await add({ code: MILK });
  is('buying it ticks it off', (await s.state()).shopping.map(x => !!x.done_at), [true]);
  await s.post('undo/' + r.event, {});
  is('undoing that puts it back', (await s.state()).shopping.map(x => !!x.done_at), [false]);

  is('misread barcode', (await add({ code: '8076800195058' })).result, 'invalid');
  is('not a barcode', (await add({ code: 'https://x.test' })).result, 'invalid');
  r = await add({ code: '5449000000996' });
  is('product nobody knows', [r.result, r.offline], ['unknown', false]);
  r = await add({ code: '5449000000996', name: '  Cola  ' });
  is('named once', [r.product.name, r.product.source], ['Cola', 'manual']);
  is('then remembered', (await use({ code: '5449000000996' })).product.name, 'Cola');
  is('12-digit form is the same product', (await add({ code: '036000291452', name: 'Tissues' })).product.code, '0036000291452');
  is('14-digit form too', (await add({ code: '00036000291452' })).product.name, 'Tissues');
  is('database down', [(r = await add({ code: '4006381333931' })).result, r.offline], ['unknown', true]);
  r = await add({ code: '2123456003505' });
  is('shop label', [r.result, r.weighed], ['unknown', true]);
  await add({ code: '2123456003505', name: 'Parmigiano' });
  is('shop label with another weight', (await add({ code: '2123456012347' })).product?.name, 'Parmigiano');

  r = await add({ product: 'loose-salad', location: 'freezer' });
  is('freezer keeps longer', [r.item.location, r.item.expires_on], ['freezer', rome(90)]);
  r = await add({ product: 'loose-bread' });
  is('correct the date', (await s.post('item/' + r.item.id, { days: 14 })).item.expires_on, rome(14));
  is('remembered next time', (await add({ product: 'loose-bread' })).item.expires_on, rome(14));
  is('exact date', (({ expires_on, expires_kind }) => [expires_on, expires_kind])((await s.post('item/' + r.item.id, { expires_on: '2027-02-28' })).item), ['2027-02-28', 'typed']);
  is('impossible date', (await s.post('item/' + r.item.id, { expires_on: '2027-02-30' })).status, 400);
  is('thrown away', (await s.post('item/' + r.item.id, { use: 'thrown', op: op() })).result, 'throw');
  is('cannot go twice', (await s.post('item/' + r.item.id, { use: 'used', op: op() })).status, 409);

  r = await add({ product: 'loose-garlic' });
  const race = await Promise.all([1, 2, 3, 4].map(() => use({ product: 'loose-garlic' })));
  is('two people, one package', race.map(x => x.result).sort(), ['not_in_stock', 'not_in_stock', 'not_in_stock', 'use']);
  is('cannot undo adding what was used', (await s.post('undo/' + r.event, {})).status, 409);

  const a = await s.post('shopping', { text: 'Olive oil' }), b = await s.post('shopping', { text: 'olive OIL' });
  is('no doubles on the list', a.id === b.id, true);
  await s.post('shopping/' + a.id, { done: true });
  is('ticked off', !!(await s.state()).shopping.find(x => x.id === a.id).done_at, true);
  is('new button', (await s.post('loose', { name: 'bananas' })).id, 'loose-bananas');

  const v = (await s.state()).version;
  is('nothing new: short answer', await (await fetch(`${s.url}/api/state?v=${v}`)).json(), { version: v, same: true });
  is('other websites cannot send changes', (await s.post('scan', { op: op(), mode: 'add', code: PASTA }, { Origin: 'https://evil.test' })).status, 403);
  is('nor plain forms', (await s.post('scan', {}, { 'Content-Type': 'text/plain' })).status, 403);
  is('wrong mode', (await s.post('scan', { op: op(), mode: 'x', code: PASTA })).status, 400);
  is('unknown address', (await s.post('nothing', {})).status, 404);
  is('no server errors', /request failed/.test(s.log()), false);

  // ---- how many: one addition stands for several packages
  {
    const mine = async () => (await s.state()).items.filter(i => i.product_id === 'loose-potatoes'), many = (ev, count) => s.post('howmany/' + ev, { count });
    const a = await s.post('scan', { op: crypto.randomUUID(), mode: 'add', product: 'loose-potatoes', location: 'fridge', days: 9 });
    const r = await many(a.event, 5);
    is('how many: five', [r.count, r.left, (await mine()).length], [5, 5, 5]);
    is('how many: all the same place and date', [...new Set((await mine()).map(i => [i.location, i.expires_on, i.expires_kind].join()))].length, 1);
    await many(a.event, 5); is('how many: tapped twice is still five', (await mine()).length, 5);
    await Promise.all([many(a.event, 7), many(a.event, 7), many(a.event, 7)]); is('how many: three taps at once', (await mine()).length, 7);
    await many(a.event, 3); is('how many: corrected down', (await mine()).length, 3);
    is('how many: nonsense refused', (await Promise.all([0, 51, 2.5, '5', null].map(n => many(a.event, n)))).map(x => x.status), [400, 400, 400, 400, 400]);
    is('how many: shown as one change', (await s.state()).events.filter(e => e.product_id === 'loose-potatoes').map(e => e.count), [3]);
    await s.post('item/' + a.item.id, { expires_on: '2030-01-31', event: a.event });
    is('how many: a date set afterwards is for all', (await mine()).map(i => i.expires_on), ['2030-01-31', '2030-01-31', '2030-01-31']);
    await s.post('item/' + a.item.id, { expires_on: '2031-01-31' });
    is('how many: from the inventory it is for one', (await mine()).map(i => i.expires_on).sort(), ['2030-01-31', '2030-01-31', '2031-01-31']);
    const u = await s.post('scan', { op: crypto.randomUUID(), mode: 'use', product: 'loose-potatoes' });
    is('how many: undo refused while one is used', [(await s.post('undo/' + a.event, {})).status, (await mine()).length], [409, 2]);
    is('how many: cannot drop used ones', (await many(a.event, 1)).status, 409);
    await s.post('undo/' + u.event, {}); await s.post('undo/' + a.event, {});
    is('how many: one undo removes them all', (await mine()).length, 0);
    is('how many: not after an undo', (await many(a.event, 4)).status, 409);
  }

  // ---- moving and renaming, each with an undo
  {
    const add = async (p, location) => (await s.post('scan', { op: crypto.randomUUID(), mode: 'add', product: p, location })), at = async ids => { const m = new Map((await s.state()).items.map(i => [i.id, i.location])); return ids.map(x => m.get(x) || 'gone'); };
    const first = await add('loose-onions', 'fridge'); await s.post('howmany/' + first.event, { count: 4 });
    const onions = (await s.state()).items.filter(i => i.product_id === 'loose-onions').map(i => i.id), leek = (await add('loose-peppers', 'freezer')).item.id, all = [...onions, leek];
    const move = (op, ids, location) => s.post('move', { op, ids, location });
    let r = await move('m1', onions.slice(0, 2), 'pantry');
    is('move: two of four', [r.moved, await at(onions)], [2, ['pantry', 'pantry', 'fridge', 'fridge']]);
    r = await move('m2', all, 'pantry');
    is('move: the rest and another product together', [r.moved, await at(all)], [3, Array(5).fill('pantry')]);
    is('move: sent again changes nothing', [(await move('m2', all, 'pantry')).moved, (await move('m3', all, 'pantry')).moved, (await s.state()).events.filter(e => e.action === 'move').length], [3, 0, 2]);
    is('move: one line for all', (await s.state()).events.filter(e => e.action === 'move').map(e => [e.count, e.kinds, e.place])[0], [3, 2, 'pantry']);
    await s.post('scan', { op: crypto.randomUUID(), mode: 'use', product: 'loose-peppers' });
    await s.post('undo/' + r.event, {});
    is('move: undo puts each back where it was, not what was used', await at(all), ['pantry', 'pantry', 'fridge', 'fridge', 'gone']);
    is('move: three at once count once', [(await Promise.all(['a', 'b', 'c'].map(x => move('mm' + x, onions, 'freezer')))).filter(x => x.moved).length, await at(onions)], [1, Array(4).fill('freezer')]);
    is('move: nonsense refused', [(await move('m4', onions, 'garage')).status, (await move('m5', [], 'fridge')).status, (await move('m6', 'x', 'fridge')).status, (await move('m7', [3], 'fridge')).status], [400, 400, 400, 400]);
    is('move: unknown packages change nothing', (await move('m8', ['nope'], 'fridge')).moved, 0);

    const called = async () => (await s.state()).products.find(p => p.id === 'loose-onions').name, ren = name => s.post('product/loose-onions', { name });
    await ren('Red onions'); await ren('Red onions');
    const v = await s.state(), e = v.events.filter(e => e.action === 'rename');
    is('rename: recorded once, with the old name', [await called(), e.length, e[0].was], ['Red onions', 1, 'Onions']);
    await s.post('undo/' + e[0].id, {}); is('rename: undo', await called(), 'Onions');
    is('rename: unknown product', (await s.post('product/nope', { name: 'x' })).status, 404);
    const o = await add('loose-onions'), op1 = await s.post('item/' + o.item.id, { opened: true, event: o.event });
    is('opened right after adding', !!op1.item.opened_at, true);
    const it = async b => { const v = await s.post('item/' + o.item.id, b); return v.item ? [v.item.amount_left, !!v.item.opened_at] : v.status; };
    is('left: noted, and taken off', [await it({ amount_left: ' 2 ' }), await it({ amount_left: null })], [['2', true], [null, true]]);
    is('left: not opened means full, some left means opened', [await it({ amount_left: 'half' }), await it({ opened: false }), await it({ amount_left: '3' })], [['half', true], [null, false], ['3', true]]);
    is('left: empty, too long or not text is refused', [await it({ amount_left: '0' }), await it({ amount_left: 'x'.repeat(31) }), await it({ amount_left: 6 })], [400, 400, 400]);
  }

  // ---- kinds of food, and correcting a product
  {
    const kind = async id => (await s.state()).products.find(p => p.id === id), add = async o => (await s.post('scan', { op: crypto.randomUUID(), mode: 'add', ...o }));
    const v = await s.state();
    is('kinds: every ready-made button has one', v.products.filter(p => p.source === 'loose' && p.category === 'other').map(p => p.name).filter(n => !['Avocado', 'Coriander'].includes(n) && v.products.find(p => p.name === n).id.startsWith('loose-')), []);
    is('kinds: from the product database', [(await kind((await add({ code: PASTA })).product.id)).category, v.products.find(p => p.code === '8002670007503')?.category], ['cereals', 'dairy']);
    is('kinds: a new button gets one from its name', (await kind((await s.post('loose', { name: 'Zucca' })).id)).category, 'vegetables');
    const REAL = { bread: ['Pane ai cereali e soia', 'Fette biscottate integrali', 'Piadina romagnola all’olio di oliva', 'Pangrattato'], sweets: ['Frollini panna', 'Cioccolato al latte con granella di nocciola', 'Ciobar Denseo e cremoso'],
      snacks: ['Riccioli di mais', 'Triangolini ai Legumi', 'Mandorle pelate', 'Patatine', 'Crackers', 'Taralli'], cereals: ['Farina di ceci', 'Stelline', 'Fusilli n°98', 'Semi di quinoa', 'Udon Rice noodles', 'Penne rigate all’uovo'], sauces: ['Besciamella', 'maizena', 'Fecola Di Patate', 'Lievito pane degli angeli', 'Pesto alla genovese senza aglio', 'Aceto balsamico di Modena', 'Brown cane sugar'],
      tins: ['Polpa in pezzi', 'Fagioli Borlotti', 'Olive verdi intere', 'Tonno rio mare 65g'], ready: ['Zuppa orzo e legumi', 'LASAGNE', 'Mini Burger con ceci e avena'], meat: ['Fettine di lonza', 'Petto di pollo'], fish: ['SASHIMI', 'Salmone affumicato'],
      dairy: ['Latte di avena', 'Uova fresche da allevamento a terra', 'Panna da cucina cremosa', 'Burro Di Centrifuga'], drinks: ["Lavazza Caffe' Oro", 'Monster Ultra Fantasy Ruby Red', 'Coca-Cola zero zucchero zero caffeina', 'Succo di mela'],
      vegetables: ['Patate gialle', 'Piselli finissimi', 'Peperoni', 'Zucca'], fruit: ['Pere', 'Mele'], other: ['Detersivo'] };
    is('kinds: real product names', Object.entries(REAL).flatMap(([c, l]) => l.filter(n => categoryOf(n) !== c).map(n => `${n}: ${categoryOf(n)}`)), []);
    is('kinds: tags win over names', [categoryOf('Fiocchi', ['en:eggs', 'en:chicken-eggs']), categoryOf('X', ['en:condiments', 'en:wine-vinegars']), categoryOf('X', ['en:snacks', 'en:sweet-snacks', 'en:chocolates']), categoryOf('X', ['en:snacks', 'en:salty-snacks']), categoryOf('X', ['en:plant-based-foods-and-beverages', 'en:cereals-and-potatoes', 'en:potatoes'])], ['dairy', 'sauces', 'sweets', 'snacks', 'vegetables']);
    const fix = b => s.post('product/loose-broccoli', b), get = async () => { const p = await kind('loose-broccoli'); return [p.name, p.brand, p.size, p.category]; };
    await fix({ brand: ' Orto ', size: '500 g', category: 'tins' }); is('correct brand, size and kind', await get(), ['Broccoli', 'Orto', '500 g', 'tins']);
    await fix({ name: 'Broccoletti', brand: '' }); is('correct the name and empty the brand', await get(), ['Broccoletti', '', '500 g', 'tins']);
    is('nonsense refused', [(await fix({ category: 'rocks' })).status, (await fix({ size: 'x'.repeat(41) })).status, (await fix({ brand: 5 })).status, await get()], [400, 400, 400, ['Broccoletti', '', '500 g', 'tins']]);
    const a = await add({ product: 'loose-grapes' }), usual = async () => (await kind('loose-grapes')).location; await s.post('howmany/' + a.event, { count: 2 });
    const two = async () => { const n = (await s.state()).events.find(e => e.id === a.event); return (await s.state()).items.filter(i => i.product_id === 'loose-grapes' && i.added_at >= a.item.added_at).map(i => i.location + ' ' + i.expires_on); };
    await s.post('item/' + a.item.id, { location: 'freezer', event: a.event }); is('place after adding: both, and the freezer keeps longer', [await two(), await usual()], [Array(2).fill('freezer ' + rome(90)), 'fridge']);
    await s.post('item/' + a.item.id, { location: 'pantry', event: a.event }); is('place after adding: remembered for next time', [await two(), await usual()], [Array(2).fill('pantry ' + rome(7)), 'pantry']);
    await s.post('item/' + a.item.id, { location: 'fridge' }); is('moved later: not remembered', await usual(), 'pantry');
  }

  // ---- used while cooking: nothing leaves until confirmed
  {
    const on = async () => (await s.state()).items.filter(i => i.pending).map(i => [i.id, i.pending]), here = async id => (await s.state()).items.find(i => i.id === id);
    const add = async p => (await s.post('scan', { op: crypto.randomUUID(), mode: 'add', product: p })).item.id, note = (id, pending) => s.post('item/' + id, { pending });
    await s.post('product/loose-garlic', { staple: true });
    const [garlic, grapes, pears] = [await add('loose-garlic'), await add('loose-grapes'), await add('loose-pears')], count = (await s.state()).items.length;
    await note(garlic, 'used'); await note(grapes, 'some_left'); await note(pears, 'used');
    is('cooking: noted, and all still in stock', [(await on()).length, (await s.state()).items.length], [3, count]);
    is('cooking: unknown choice refused', (await note(pears, 'eaten')).status, 400);
    await note(pears, null); is('cooking: not used comes off', (await on()).length, 2);
    is('cooking: nothing or rubbish to confirm is refused', [(await s.post('cooking', { op: 'k0', items: [] })).status, (await s.post('cooking', { op: 'k0', items: [{ id: garlic }] })).status, (await s.post('cooking', { op: 'k0', items: 'x' })).status], [400, 400, 400]);
    is('cooking: a choice changed since is not carried out', [(await s.post('cooking', { op: 'k1', items: [{ id: garlic, pending: 'some_left' }] })).skipped, (await here(garlic)).pending], [1, 'used']);
    const all = { op: 'k2', items: [{ id: garlic, pending: 'used' }, { id: grapes, pending: 'some_left' }, { id: pears, pending: 'used' }] }, r = await s.post('cooking', all);
    is('cooking: confirmed', [r.used, r.opened, r.skipped, r.listed], [1, 1, 1, 1]);
    is('cooking: used up is gone, some left is opened, not used is untouched', [!!await here(garlic), !!(await here(grapes)).opened_at, !!(await here(pears)).opened_at, (await on()).length], [false, true, false, 0]);
    is('cooking: always in stock goes on the shopping list', (await s.state()).shopping.filter(x => x.text === 'Garlic' && !x.done_at).length, 1);
    const n = (await s.state()).events.length; await s.post('cooking', all);
    is('cooking: sent again counts once', (await s.state()).events.length, n);
    const ev = (await s.state()).events.find(e => e.item_id === garlic); await s.post('undo/' + ev.id, {});
    is('cooking: undo brings it back, off the list', [(await here(garlic)).pending, (await s.state()).shopping.filter(x => x.text === 'Garlic' && !x.done_at).length], [null, 0]);
    const second = await add('loose-garlic'); await note(second, 'used'); await s.post('scan', { op: crypto.randomUUID(), mode: 'use', product: 'loose-garlic' });
    is('cooking: scanning the empty pack takes the noted one', [!!await here(garlic), !!await here(second), (await on()).length], [true, false, 0]);
  }
  // ---- spices
  {
    const sp = async id => (await s.state()).spices.find(x => x.id === id), listed = async () => (await s.state()).shopping.filter(x => x.spice_id && !x.done_at).map(x => x.text);
    const set = (id, state, op = crypto.randomUUID()) => s.post('spice/' + id, { state, op });
    let v = await s.state();
    is('spices: the common ones are there, none tracked yet', [v.spices.filter(x => x.kind === 'spice').length, v.spices.filter(x => x.kind === 'condiment').length, v.spices.filter(x => x.state).length, (await sp('spice-black-pepper')).aka], [27, 14, 0, 'pepe nero']);
    is('condiments too', (await set('condiment-olive-oil', 'low')).event?.length, 36); await set('condiment-olive-oil', null);
    await set('spice-cumin', 'have'); is('spices: have it', (await sp('spice-cumin')).state, 'have');
    const low = await set('spice-cumin', 'low'); is('spices: running low goes on the shopping list', [(await sp('spice-cumin')).state, await listed()], ['low', ['Cumin']]);
    await set('spice-cumin', 'out'); is('spices: out, still on the list once', await listed(), ['Cumin']);
    const op = crypto.randomUUID(); await set('spice-cumin', 'have', op); const n = (await s.state()).events.length; await set('spice-cumin', 'have', op);
    is('spices: have again takes it off the list; sent twice counts once', [await listed(), (await s.state()).events.length], [[], n]);
    is('spices: the same again changes nothing', (await set('spice-cumin', 'have')).event, null);
    const back = (await s.state()).events.find(e => e.action === 'spice'); await s.post('undo/' + back.id, {});
    is('spices: undo puts it back to out, and on the list', [(await sp('spice-cumin')).state, await listed()], ['out', ['Cumin']]);
    const item = (await s.state()).shopping.find(x => x.spice_id === 'spice-cumin' && !x.done_at); await s.post('shopping/' + item.id, { done: true });
    is('spices: ticked off when shopping means bought', [(await sp('spice-cumin')).state, await listed()], ['have', []]);
    await s.post('undo/' + low.event, {}); is('spices: an old undo does not overwrite a newer state', (await sp('spice-cumin')).state, 'have');
    await set('spice-cumin', null); is('spices: stop tracking', (await sp('spice-cumin')).state, null);
    const a = await s.post('spice', { name: "Za'atar", op: crypto.randomUUID() }), b = await s.post('spice', { name: "ZA'ATAR", op: crypto.randomUUID() });
    const c = await s.post('spice', { name: 'Tahini', kind: 'condiment', op: crypto.randomUUID() });
    is('spices: a new one is kept, once; a condiment as such', [a.spice.state, a.spice.kind, a.spice.id === b.spice.id, c.spice.kind, (await s.state()).spices.length], ['have', 'spice', true, 'condiment', 43]);
    is('spices: refused', [(await set('spice-cumin', 'lots')).status, (await set('nope', 'have')).status, (await s.post('spice', { name: ' ', op: 'x' })).status], [400, 404, 400]);
    v = await s.state(); is('spices: the change list says what happened', [v.events[0].action, v.events[0].spice_name, v.events[0].spice_state], ['spice', 'Tahini', 'have']);
  }
  // ---- spice barcodes
  {
    const OIL = '8005510000122', MILK = '8002670007503';
    let r = await s.post('spice/scan', { code: OIL });
    is('spice barcode: a new one gives the product name', [r.result, r.code, r.name, r.brand], ['new', OIL, 'Olio extra vergine di oliva', 'Monini']);
    r = await s.post('spice', { id: 'condiment-olive-oil', code: OIL, op: crypto.randomUUID() });
    is('spice barcode: linked to the list, and have it', [r.spice.state, (await s.state()).spices.find(x => x.id === 'condiment-olive-oil').code], ['have', OIL]);
    is('spice barcode: scanned again it is known', [(await s.post('spice/scan', { code: OIL })).result, (await s.post('spice/scan', { code: OIL })).spice.id], ['known', 'condiment-olive-oil']);
    r = await s.post('scan', { op: crypto.randomUUID(), mode: 'use', code: OIL });
    is('on the Scan page, used up means out, and on the shopping list', [r.result, r.spice.state, (await s.state()).shopping.some(x => x.spice_id === 'condiment-olive-oil' && !x.done_at)], ['spice', 'out', true]);
    const op = crypto.randomUUID(); r = await s.post('scan', { op, mode: 'add', code: OIL }); const again = await s.post('scan', { op, mode: 'add', code: OIL });
    is('added means have it; sent twice is one change', [r.result, r.spice.state, again.event === r.event, (await s.state()).shopping.some(x => x.spice_id === 'condiment-olive-oil' && !x.done_at)], ['spice', 'have', true, false]);
    await s.post('undo/' + r.event, {}); is('and it can be undone', (await s.state()).spices.find(x => x.id === 'condiment-olive-oil').state, 'out');
    r = await s.post('spice', { name: 'Latte di prova', kind: 'condiment', code: MILK, op: crypto.randomUUID() });
    is('spice barcode: a new one with its barcode', [r.spice.kind, (await s.post('spice/scan', { code: MILK })).result], ['condiment', 'known']);
    is('spice barcode: not a product barcode', [(await s.post('spice/scan', { code: '123' })).result, (await s.post('spice/scan', { code: '2000123004501' })).result], ['invalid', 'invalid']);
    r = await s.post('spice', { id: 'spice-cumin', code: OIL, op: crypto.randomUUID() });
    is('spice barcode: one barcode belongs to one only', (await s.state()).spices.find(x => x.id === 'spice-cumin').code, null);
  }
  // ---- expiry dates: what a printed text means, on 15 December 2026
  for (const [printed, want] of Object.entries({ '28/12/2026': '2026-12-28', '28.12.26': '2026-12-28', '03/2027': '2027-03-31', '02 28': '2028-02-29', '03/27': '2027-03-31', '28122026': '2026-12-28', '20270105': '2027-01-05', '281226': '2026-12-28',
    '2027-01-05': '2027-01-05', '5 GEN 2027': '2027-01-05', '05 dic. 26': '2026-12-05', 'MAG 2027': '2027-05-31', 'Jan 5, 2027': '2027-01-05', '12/28/2026': '2026-12-28', '28/12': '2026-12-28', '10/01': '2027-01-10', 'fine giugno 2027': '2027-06-30', '04/2027-L50': '2027-04-30', 'L.6034 28/12/26': '2026-12-28', '03/27 14:32': '2027-03-31', '29.Ian.2027': '2027-01-29', '5 LUG 2027': '2027-07-05', 'LOTTO 123 05/01/2027': '2027-01-05',
    '30/02/2027': undefined, 'L 6034': undefined, '14:32': undefined, '': undefined, '99999999999': undefined })) is('means: ' + printed, meanings(printed, '2026-12-15')[0], want);
  is('01/02/27 is 1 February, not 2 January', meanings('01/02/27', '2026-12-15')[0], '2027-02-01');
  const pickDate = (...f) => choose(f.map(([text, role]) => ({ text, role })), '2026-12-15').map(x => x.on);
  is('the expiry date, not the packing date', pickDate(['01/12/2026', 'production'], ['10/01/2027', 'expiry']), ['2027-01-10']);
  is('nothing said beside them: the later one first', pickDate(['01/12/2026', 'unknown'], ['10/01/2027', 'unknown']), ['2027-01-10', '2026-12-01']);
  is('26.12.28: both ways are offered', pickDate(['26.12.28', 'expiry']), ['2028-12-26', '2026-12-28']);
  is('a way that is long past gives way', pickDate(['27.01.10', 'expiry'])[0], '2027-01-10');
  // ---- hidden names in Italian and English
  {
    const of = async id => (await s.state()).products.find(p => p.id === id), until = async (id, ok) => { for (let i = 0; i < 40; i++) { const p = await of(id); if (ok(p.aka)) return p.aka; await new Promise(r => setTimeout(r, 50)); } return (await of(id)).aka; };
    s.ai.names = { Rucola: { it: 'rucola', en: 'Rocket, salad' }, Arugula: { it: 'rucola', en: 'arugula' } };
    const { id } = await s.post('loose', { name: 'Rucola' });
    is('names: the other language is asked for', await until(id, a => a), 'Rocket salad');
    await s.post('product/' + id, { name: 'Arugula' });
    is('names: a new name keeps the old ones', await until(id, a => a.includes('Rucola')), 'Rocket salad, Rucola');
    const n = (await s.post('loose', { name: 'Topinambur' })).id, asked = () => s.ai.named.filter(x => x === 'Topinambur').length;
    for (let i = 0; i < 40 && !asked(); i++) await new Promise(r => setTimeout(r, 50));
    await new Promise(r => setTimeout(r, 200)); is('names: no answer, nothing breaks', [(await of(n)).aka, asked()], ['', 1]);
    s.ai.names.Topinambur = { it: 'topinambur', en: 'Jerusalem artichoke' };
    await add({ product: n }); is('names: asked again when it is added', await until(n, a => a), 'Jerusalem artichoke');
    is('names: both from the barcode database', (await s.state()).products.find(p => p.code === MILK).aka.includes('Fresh milk'), true);
  }

  // ---- the photo itself. The AI is a stand-in here.
  const photo = 'data:image/jpeg;base64,AAAA', y = Number(rome(0).slice(0, 4)) + 1, untouched = (await s.state()).version;
  s.ai.reply = { choices: [{ message: { content: '```json\n{"dates":[{"text":"SCAD 05/03/' + y + '","role":"expiry"}]}\n```' } }] };
  let e = await s.post('expiry', { photo });
  is('photo read, both the same', [e.status, e.sure, e.dates], [200, true, [{ on: `${y}-03-05`, text: 'SCAD 05/03/' + y }]]);
  is('the photo is what was sent on', s.ai.asked[0].messages[0].content[0].image_url.url, photo);
  is('reading changes nothing', (await s.state()).version, untouched);
  s.ai.reply = { response: { dates: [] } }; is('no date on it', (await s.post('expiry', { photo })).dates, []);
  for (const reply of [{ response: 'Sorry, I cannot help' }, { error: 'busy' }, null]) { s.ai.reply = reply; e = await s.post('expiry', { photo }); is('AI trouble is said plainly: ' + JSON.stringify(reply), [e.status, e.error], [502, 'The date reader did not answer. Try again, or type the date.']); }
  is('only photos', (await Promise.all([{}, { photo: 'https://evil.test/a.jpg' }, { photo: 'data:text/html;base64,AAAA' }].map(b => s.post('expiry', b)))).map(x => x.status), [400, 400, 400]);
  is('too large', (await s.post('expiry', { photo: photo + 'A'.repeat(2_000_000) })).status, 413);
  is('and the AI was not asked for those', s.ai.asked.length, 10);
  const says = text => ({ response: { dates: [{ text, role: 'expiry' }] } });
  s.ai.reply = says(`09/07/${y}`); s.ai.second = says(`03/07/${y}`); e = await s.post('expiry', { photo });
  is('they differ: both are offered, not sure', [e.sure, e.dates.map(d => d.on)], [false, [`${y}-07-09`, `${y}-07-03`]]);
  s.ai.second = { response: { dates: [] } }; e = await s.post('expiry', { photo }); is('one sees nothing: not sure', [e.sure, e.dates.map(d => d.on)], [false, [`${y}-07-09`]]);
  s.ai.second = { error: 'busy' }; e = await s.post('expiry', { photo }); is('one fails: still an answer, not sure', [e.status, e.sure, e.dates.length], [200, false, 1]);
  // a third reading, of the copy with merged dots, only when the two differ
  const twoPics = { photo, merged: 'data:image/jpeg;base64,BBBB' }; s.ai.late = 0; s.ai.thirdAsked = 0;
  s.ai.second = undefined; e = await s.post('expiry', twoPics); is('they agree: no third reading', [e.sure, s.ai.thirdAsked], [true, 0]);
  s.ai.second = says(`03/07/${y}`); s.ai.third = says(`09/07/${y}`); e = await s.post('expiry', twoPics);
  is('they differ, the third agrees with one: that one first, likely', [e.sure, e.likely, e.dates.map(d => d.on), s.ai.thirdAsked], [false, true, [`${y}-07-09`, `${y}-07-03`], 1]);
  s.ai.third = says(`29/07/${y}`); e = await s.post('expiry', twoPics);
  is('all three differ: all offered, neither likely', [e.sure, e.likely, e.dates.map(d => d.on)], [false, false, [`${y}-07-09`, `${y}-07-03`, `${y}-07-29`]]);
  s.ai.third = { error: 'busy' }; e = await s.post('expiry', twoPics); is('the third fails: the two are still offered', [e.status, e.likely, e.dates.length], [200, false, 2]);
  is('a bad second picture is refused', (await s.post('expiry', { photo, merged: 'https://evil.test/x.jpg' })).status, 400); s.ai.third = undefined;
  s.ai.second = undefined; s.ai.late = 9000; const t0 = Date.now(); e = await s.post('expiry', { photo }); is('one is very slow: not waited for', [e.sure, e.dates.length, Date.now() - t0 < 8500], [false, 1, true]);
  // cookware
  const pot = await s.post('cookware', { name: ' Large pot ', note: '5 l' }), kit = async () => (await s.state()).cookware;
  is('cookware: added', (await kit()).map(c => [c.name, c.note]), [['Large pot', '5 l']]);
  is('cookware: twice, empty, too long', [await s.post('cookware', { name: 'LARGE POT' }), await s.post('cookware', { name: ' ' }), await s.post('cookware', { name: 'x', note: 'y'.repeat(201) })].map(x => x.status), [409, 400, 400]);
  const potId = (await kit())[0].id; await s.post('cookware/' + potId, { name: 'Pasta pot', note: '' }); is('cookware: changed', (await kit()).map(c => [c.name, c.note]), [['Pasta pot', '']]);
  const out = await s.post('cookware/' + potId, { delete: true }); is('cookware: removed, once', [(await kit()).length, (await s.post('cookware/' + potId, { delete: true })).status], [0, 404]);
  await s.post('undo/' + out.event, {}); is('cookware: undone', (await kit()).map(c => c.name), ['Pasta pot']);
  await s.post('undo/' + pot.event, {}); is('cookware: undoing the adding takes it away', (await kit()).length, 0);
} finally { await s.stop(); }
end();
