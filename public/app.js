const $ = id => document.getElementById(id);
const PLACES = { fridge: 'Fridge', freezer: 'Freezer', pantry: 'Pantry' };
const KEEPS = [[3, '3 days'], [7, '1 week'], [14, '2 weeks'], [30, '1 month'], [90, '3 months'], [365, '1 year']];
const ADD_IDLE = 10 * 60_000;
let data = null, mode = 'use', place = '', idle = 0, last = null;

// Builds elements; text is always set as text, never as HTML.
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return e;
}
const btn = (label, onclick, props = {}) => h('button', { type: 'button', onclick, ...props }, label);

async function call(path, body) {
  let r;
  try {
    r = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    if (!r.headers.get('Content-Type')?.startsWith('application/json')) throw new TypeError('not our server');
  } catch { $('offline').hidden = false; throw new Error("No connection. That wasn't saved."); }
  $('offline').hidden = true;
  const v = await r.json();
  if (!r.ok) throw new Error(v.error || 'Something went wrong. Please try again.');
  return v;
}
async function refresh(force) {
  const v = await call('state' + (data && !force ? '?v=' + data.version : ''));
  if (!v.same) { data = v; draw(); }
}
const quietly = p => p.catch(() => {});

// A short sound, never between 22:00 and 09:00.
let audio;
function beep(good) {
  const hour = new Date().getHours();
  if (hour >= 22 || hour < 9) return;
  try {
    audio ||= new AudioContext();
    (good ? [660, 880] : [300, 220]).forEach((f, i) => {
      const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * 0.12;
      o.frequency.value = f; g.gain.setValueAtTime(0.15, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
      o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.16);
    });
  } catch { /* no sound on this device */ }
}

const dayDiff = d => Math.round((Date.parse(d) - Date.parse(data.today)) / 86400_000);
function expiry(it) {
  if (!it.expires_on) return null;
  const n = dayDiff(it.expires_on), about = it.expires_kind === 'estimate' ? 'about ' : '';
  const txt = n < -1 ? `${-n} days over` : n === -1 ? '1 day over' : n === 0 ? 'today' : n === 1 ? 'tomorrow' : n < 60 ? `${about}${n} days` : `${about}${Math.round(n / 30)} months`;
  return h('span', { class: 'tag' + (n < 0 ? ' late' : n <= 3 ? ' soon' : '') }, txt);
}
const product = id => data.products.find(p => p.id === id);
const subtitle = p => [p.brand, p.size].filter(Boolean).join(' · ');

function setMode(m) {
  mode = m; document.body.dataset.mode = m;
  if (m === 'use') setPlace('');
  document.querySelectorAll('.mode button').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === m));
  clearTimeout(idle);
  if (m === 'add') idle = setTimeout(() => setMode('use'), ADD_IDLE);
}
function setPlace(p) {
  place = p;
  document.querySelectorAll('#places button').forEach(b => b.setAttribute('aria-pressed', b.dataset.place === p));
}
function setView(v) {
  document.body.dataset.view = v;
  const wide = matchMedia('(min-width:900px)').matches;
  document.querySelectorAll('nav button').forEach(b => b.dataset.view === v || (wide && v === 'scan' && b.dataset.view === 'stock') ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
}

// ---- scanning. One at a time and in order, so fast scans are never lost.
let queue = Promise.resolve();
function scan(what) {
  const req = { op: crypto.randomUUID(), mode, ...(mode === 'add' && place ? { location: place } : {}), ...what };
  if (mode === 'add') setMode('add');           // restart the idle timer
  const run = queue.then(async () => {
    let v;
    try { v = await call('scan', req); }
    catch (e) { v = { result: 'error', message: e.message }; }
    last = { ...v, req };
    beep(v.result === 'add' || v.result === 'use' || v.result === 'spice');
    drawResult();
    if (v.event) await quietly(refresh());
    return v;
  });
  queue = run.catch(() => {});
  return run;
}
async function act(fn) {
  try { const v = await fn(); await refresh(); return v; }
  catch (e) { last = { result: 'error', message: e.message }; setView('scan'); drawResult(); await quietly(refresh()); }
}

function drawResult() {
  const box = $('result'), v = last;
  box.className = '';
  if (!v) return box.replaceChildren(h('div', { class: 'what' }, 'Ready to scan'), h('p', {}, 'A scan takes one package out. Press Add when you put the shopping away.'));
  const p = v.product, head = (what, sub) => h('div', { class: 'top' }, p?.image ? h('img', { src: p.image, alt: '', referrerpolicy: 'no-referrer', onerror: e => e.target.remove() }) : null, h('div', {}, h('div', { class: 'what' }, what), sub ? h('p', {}, sub) : null));
  const list = pid => btn('Add to shopping list', () => act(async () => { await call('shopping', { product: pid }); last = { ...v, listed: true }; drawResult(); }));
  const undoBtn = btn('Undo', () => act(async () => { await call('undo/' + v.event, {}); last = { result: 'undone', product: p }; drawResult(); }));
  if (v.result === 'add') {
    const it = v.item, n = it?.expires_on ? dayDiff(it.expires_on) : null;
    const set = body => act(async () => { const r = await call('item/' + it.id, { ...body, event: v.event }); if (last === v) { last = { ...v, item: r.item }; drawResult(); } });
    const many = n => act(async () => { const r = await call('howmany/' + v.event, { count: n }); if (last === v) { last = { ...v, ...r }; drawResult(); } });
    const other = () => {
      const f = h('input', { id: 'howmany', inputmode: 'numeric', autocomplete: 'off', 'aria-label': 'How many', placeholder: '1 to 50' });
      count.replaceChildren(h('form', { onsubmit: e => { e.preventDefault(); const n = Number(f.value); Number.isInteger(n) && n >= 1 && n <= 50 ? many(n) : notice('Type a number from 1 to 50.'); } }, f, h('button', { type: 'submit' }, 'Save')));
      f.focus();
    };
    const count = h('div', { class: 'chips count', role: 'group', 'aria-label': 'How many' }, h('span', {}, 'How many?'),
      [1, 2, 3, 4, 5, 6].map(n => btn(String(n), () => many(n), { 'aria-pressed': String(v.count === n) })),
      btn(v.count > 6 ? `Other: ${v.count}` : 'Other', other, { 'aria-pressed': String(v.count > 6) }));
    return box.replaceChildren(head(`Added ${v.count > 1 ? v.count + ' × ' : ''}${p.name}`, [subtitle(p), PLACES[it.location], `${v.left} in stock`].filter(Boolean).join(' · ')), count,
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Where it goes' }, Object.entries(PLACES).map(([k, l]) => btn(l, () => set({ location: k }), { 'aria-pressed': String(it.location === k) }))),
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Keeps for' }, h('span', {}, 'Keeps for'), KEEPS.map(([d, l]) => btn(l, () => set({ days: d }), { 'aria-pressed': String(n === d && it.expires_kind === 'estimate') })),
        h('input', { type: 'date', 'aria-label': 'Exact expiry date', value: it.expires_on, onchange: e => e.target.value && set({ expires_on: e.target.value }) }),
        btn('Read the date', () => readDate(on => set({ expires_on: on })), { class: 'readdate' })),
      h('div', { class: 'chips' }, btn(v.count > 1 ? 'One is opened' : 'Opened', () => set({ opened: !it.opened_at }), { 'aria-pressed': String(!!it.opened_at) }),
        btn('Edit', () => detail([it.id, ...data.items.filter(i => i.id !== it.id && i.product_id === p.id && i.location === it.location).map(i => i.id)])), undoBtn));
  }
  if (v.result === 'use' || v.result === 'throw')
    return box.replaceChildren(head((v.result === 'throw' ? 'Thrown away: ' : 'Used up: ') + p.name, v.left ? `${v.left} left` : v.listed ? 'None left. It is on the shopping list.' : 'None left.'),
      h('div', { class: 'chips' }, undoBtn, v.result === 'use' && v.left ? btn('One more', () => scan({ product: p.id, mode: 'use' })) : null, !v.left && !v.listed ? list(p.id) : null));
  if (v.result === 'spice') return box.replaceChildren(head(`${v.spice.name}: ${v.spice.state === 'out' ? 'out' : 'have it'}`, ['Spices & condiments', v.spice.state === 'out' ? 'on the shopping list' : ''].filter(Boolean).join(' · ')),
    v.event ? h('div', { class: 'chips' }, undoBtn) : null);
  if (v.result === 'undone') return box.replaceChildren(head('Undone', p?.name));
  box.className = 'problem';
  if (v.result === 'unknown') {
    const input = h('input', { 'aria-label': 'Product name', maxlength: 120, placeholder: 'What is it?', autocomplete: 'off' });
    box.replaceChildren(head('New product', v.offline ? 'The product database did not answer. Name it yourself, or scan it again later.' : v.weighed ? 'This label was printed in the shop. Name it once and it is remembered.' : 'Not in the product database. Name it once and it is remembered.'),
      h('form', { id: 'nameform', onsubmit: e => { e.preventDefault(); if (input.value.trim()) { mode !== 'add' && setMode('add'); scan({ code: v.code, name: input.value.trim(), location: v.req.location }); } } }, input, h('button', { type: 'submit' }, 'Save')));
    return input.focus();
  }
  if (v.result === 'not_in_stock')
    return box.replaceChildren(head(v.name ? `${v.name} is not in the inventory` : 'Not in the inventory', 'Nothing was changed.'),
      h('div', { class: 'chips' }, btn('Add it instead', () => { setMode('add'); const { op, mode: _, ...what } = v.req; scan(what); }), p ? list(p.id) : null));
  if (v.result === 'invalid') return box.replaceChildren(head("That isn't a product barcode", 'Check the number, or scan it again.'));
  box.replaceChildren(head('Not saved', v.message));
}

// ---- lists
function draw() {
  const count = {}; for (const i of data.items) count[i.product_id] = (count[i.product_id] || 0) + 1;
  $('loose').replaceChildren(...data.products.filter(p => p.source === 'loose').map(p =>
    btn([p.name, h('small', {}, count[p.id] ? `${count[p.id]} in stock` : '')], () => scan({ product: p.id }), { class: count[p.id] ? '' : 'none' })),
    btn('New…', newLoose));
  $('events').replaceChildren(...data.events.slice(0, 6).map(e => h('li', {},
    h('span', { class: 'grow' }, changeText(e),
      h('small', {}, `${new Date(e.at).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })} · ${byWhom(e.who)}`)),
    btn('Undo', () => act(async () => { await call('undo/' + e.id, {}); if (last?.event === e.id) { last = { result: 'undone', product: last.product }; drawResult(); } }), { class: 'small' }))));
  if (last?.product) last.product = product(last.product.id) || last.product;      // corrected meanwhile
  drawCooking(); drawStock(); drawTools();
  const open = data.shopping.filter(s => !s.done_at), done = data.shopping.filter(s => s.done_at);
  $('shopcount').textContent = open.length || '';
  $('shoplist').replaceChildren(...[...open, ...done].map(s => h('li', { class: s.done_at ? 'done' : '' },
    h('span', { class: 'grow' }, s.text, s.spice_id ? h('small', {}, data.spices.find(x => x.id === s.spice_id)?.kind === 'condiment' ? 'Condiment' : 'Spice') : s.auto ? h('small', {}, 'Ran out') : null),
    btn(s.done_at ? 'Put back' : 'Got it', () => act(() => call('shopping/' + s.id, { done: !s.done_at })), { class: 'small' }))));
  if (!data.shopping.length) $('shoplist').replaceChildren();
}
// ---- spices and condiments: not counted, only whether there is some. Opened from the top of the inventory.
const SPICE = { have: 'Have', low: 'Low', out: 'Out' };
let spiceView = false, spiceEdit = false;
const spiceSet = (id, state) => act(() => call('spice/' + id, { state, op: crypto.randomUUID() }));
const BARS = (() => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  for (const [x, w] of [[3, 2], [6, 1], [8, 2], [11, 1], [13, 3], [17, 1], [19, 2]]) { const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect'); Object.entries({ x, y: 5, width: w, height: 14, fill: 'currentColor' }).forEach(([k, v]) => r.setAttribute(k, v)); s.append(r); }
  return () => s.cloneNode(true); })();
// A barcode on the spice page: a known one is bought again; a new one is matched to the list or added, once.
async function spiceScanned(code) {
  const v = await act(() => call('spice/scan', { code }));
  if (!v) return;
  if (v.result === 'invalid') return notice("That isn't a product barcode.");
  if (v.result === 'known') { await spiceSet(v.spice.id, 'have'); return notice(`${v.spice.name}: have it.`); }
  const d = $('detail'), bare = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z]{3,}/g) || [];
  const said = bare(`${v.name || ''}`), score = s => bare(`${s.name} ${s.aka}`).filter(w => said.some(x => x.startsWith(w.slice(0, 4)) || w.startsWith(x.slice(0, 4)))).length;
  const like = data.spices.filter(s => !s.code).map(s => [s, score(s)]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([s]) => s);
  const save = body => { d.close(); act(() => call('spice', { ...body, code: v.code, op: crypto.randomUUID() })); };
  const input = h('input', { 'aria-label': 'Name', maxlength: 60, value: v.name || '', placeholder: 'What is it?', autocomplete: 'off' });
  const kind = h('select', { 'aria-label': 'Spice or condiment' }, h('option', { value: 'condiment' }, 'Condiment'), h('option', { value: 'spice' }, 'Spice'));
  d.replaceChildren(...[h('h1', {}, v.name || 'New barcode'), h('p', { class: 'empty' }, v.name ? [v.brand, 'Scanned once, then it is remembered.'].filter(Boolean).join(' · ') : v.offline ? 'The product database did not answer. Name it yourself.' : 'Not in the product database. Name it once and it is remembered.'),
    like.length ? h('h2', {}, 'Is it one of these?') : null, like.length ? h('div', { class: 'chips' }, like.map(s => btn(s.name, () => save({ id: s.id })))) : null,
    h('h2', {}, like.length ? 'Or add it as' : 'Add it as'), h('form', { class: 'spiceadd', onsubmit: e => { e.preventDefault(); if (input.value.trim()) save({ name: input.value.trim(), kind: kind.value }); } }, input, kind, h('button', { type: 'submit' }, 'Add')),
    h('div', { class: 'chips' }, btn('Cancel', () => d.close()))].filter(Boolean));
  d.showModal(); d.focus();
}
function drawSpices() {
  const q = $('search').value.trim().toLowerCase(), all = data.spices.filter(s => !q || `${s.name} ${s.aka}`.toLowerCase().includes(q));
  const rows = list => h('ul', { class: 'rows' }, list.map(s => h('li', {}, h('span', { class: 'grow' }, s.name, s.aka ? h('small', {}, s.aka) : null),
    spiceEdit ? btn('Stop tracking', () => spiceSet(s.id, null), { class: 'small' })
      : h('div', { class: 'seg', role: 'group', 'aria-label': s.name }, Object.entries(SPICE).map(([k, l]) => btn(l, () => spiceSet(s.id, k), { 'aria-pressed': String(s.state === k), class: k }))))));
  const short = all.filter(s => s.state === 'low' || s.state === 'out'), have = all.filter(s => s.state === 'have'), rest = all.filter(s => !s.state);
  const input = h('input', { 'aria-label': 'Name', maxlength: 60, placeholder: 'Add another', autocomplete: 'off' });
  const kind = h('select', { 'aria-label': 'Spice or condiment' }, h('option', { value: 'spice' }, 'Spice'), h('option', { value: 'condiment' }, 'Condiment'));
  const split = (list, title) => { const g = ['spice', 'condiment'].map(k => list.filter(s => s.kind === k)); return g[0].length && g[1].length ? [h('h3', {}, `${title} (${list.length})`), h('h4', {}, 'Spices'), rows(g[0]), h('h4', {}, 'Condiments'), rows(g[1])] : [h('h3', {}, `${title} (${list.length})`), rows(list)]; };
  const pick = k => { const l = rest.filter(s => s.kind === k); return l.length ? [h('h4', {}, k === 'spice' ? 'Spices' : 'Condiments'), h('div', { class: 'chips spicepick' }, l.map(s => btn('+ ' + s.name, () => spiceSet(s.id, 'have'))))] : []; };
  $('stocklist').replaceChildren(...[h('div', { class: 'spicehead' }, btn('‹ Inventory', () => { spiceView = spiceEdit = false; $('movebtn').hidden = false; drawStock(); }),
      h('h2', {}, '🧂 Spices & condiments'), have.length + short.length ? btn(spiceEdit ? 'Done' : 'Edit list', () => { spiceEdit = !spiceEdit; drawSpices(); }) : null,
      btn(BARS(), () => openCamera(spiceScanned), { class: 'scanbtn', 'aria-label': 'Scan a barcode', title: 'Scan a barcode' })),
    ...(short.length ? [h('h3', {}, `Running low or out (${short.length})`), h('p', { class: 'empty' }, 'These are on the shopping list.'), rows(short)] : []),
    ...(have.length ? split(have, 'Have') : []),
    !have.length && !short.length ? h('p', { class: 'empty' }, q ? 'Nothing here matches that search.' : 'Tap the ones you have below. Mark them Low when they run low: they go on the shopping list.') : null,
    rest.length ? h('h3', {}, 'Tap the ones you have') : null, ...pick('spice'), ...pick('condiment'),
    h('form', { class: 'spiceadd', onsubmit: e => { e.preventDefault(); const name = input.value.trim(); if (name) act(() => call('spice', { name, kind: kind.value, op: crypto.randomUUID() })); } }, input, kind, h('button', { type: 'submit' }, 'Add'))].filter(Boolean));
}
// ---- tools: a page with a row for each. Recipes are saved and changed through Claude; here to read, find and delete.
let toolView = '';                 // '', 'recipes' or 'cookware'
const stars = n => n ? h('span', { class: 'stars', role: 'img', 'aria-label': `${n} of 5 stars` }, '★'.repeat(n) + '☆'.repeat(5 - n)) : null;
const cookedText = r => r.cooked ? `cooked ${r.cooked === 1 ? 'once' : r.cooked + ' times'}, last on ${new Date(r.cooked_on + 'T12:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : 'not cooked yet';
function drawTools() {
  $('recipesearch').hidden = toolView !== 'recipes';
  if (toolView === 'recipes') return drawRecipes();
  $('recipesearch').value = '';
  if (toolView === 'cookware') return drawCookware();
  const row = (view, icon, name, about) => h('li', {}, h('button', { type: 'button', class: 'row', id: view, onclick: () => { toolView = view; drawTools(); } }, h('span', { class: 'icon', 'aria-hidden': 'true' }, icon),
    h('span', { class: 'grow' }, name, h('small', {}, about)), h('span', { class: 'go', 'aria-hidden': 'true' }, '›')));
  $('toollist').replaceChildren(h('ul', { class: 'rows' }, row('recipes', '📖', 'Recipes', data.recipes.length ? `${data.recipes.length} saved` : 'Save them through Claude'),
    row('cookware', '🍳', 'Cookware', data.cookware.length ? `${data.cookware.length} thing${data.cookware.length === 1 ? '' : 's'}` : 'What you have to cook with')));
}
const toolHead = title => h('div', { class: 'spicehead' }, btn('‹ Tools', () => { toolView = ''; drawTools(); }), h('h2', {}, title));
// Cookware: a name and one free line. The form is made once, so that what is being typed survives a redraw.
const cookFields = c => [h('input', { 'aria-label': 'Name', name: 'name', maxlength: 60, placeholder: 'For example: Frying pan', autocomplete: 'off', value: c?.name }),
  h('input', { 'aria-label': 'Note', name: 'note', maxlength: 200, placeholder: 'Note, if useful: 28 cm, non-stick', autocomplete: 'off', value: c?.note })];
async function cookSave(path, body) { try { const v = await call(path, body); await quietly(refresh()); return v; } catch (e) { notice(e.message); return null; } }
const cookForm = h('form', { class: 'cookform', onsubmit: async e => {
  e.preventDefault();
  const f = cookForm.elements, name = f.name.value.trim(); if (!name) return f.name.focus();
  if (data.cookware.some(c => c.name.toLowerCase() === name.toLowerCase())) return notice(`${name} is on the list already.`);
  if (await cookSave('cookware', { name, note: f.note.value.trim() })) { f.name.value = f.note.value = ''; notice(''); f.name.focus(); }
} }, ...cookFields(), h('button', { type: 'submit' }, 'Add'));
function drawCookware() {
  const typing = cookForm.contains(document.activeElement) && document.activeElement;
  $('toollist').replaceChildren(toolHead('🍳 Cookware'), cookForm, data.cookware.length ? h('ul', { class: 'rows', id: 'cooklist' }, data.cookware.map(c => h('li', {}, h('button', { type: 'button', class: 'row', onclick: () => openCookware(c) },
      h('span', { class: 'grow' }, c.name, c.note ? h('small', {}, c.note) : null), h('span', { class: 'go', 'aria-hidden': 'true' }, '›')))))
    : h('p', { class: 'empty' }, 'Add the pans, pots and machines you cook with, or tell Claude. Claude then suggests recipes that fit them.'));
  if (typing) typing.focus();
}
function openCookware(c) {
  const d = $('detail'), done = () => d.close();
  const form = h('form', { class: 'cookform', onsubmit: async e => { e.preventDefault(); const f = form.elements, name = f.name.value.trim(); if (!name) return f.name.focus();
    done(); await cookSave('cookware/' + c.id, { name, note: f.note.value.trim() }); } }, ...cookFields(c),
    h('div', { class: 'actions' }, btn('Remove', async () => { done(); const v = await cookSave('cookware/' + c.id, { delete: true }); if (v) notice(`Removed: ${c.name}.`, () => cookSave('undo/' + v.event, {})); }), h('button', { type: 'submit' }, 'Save')));
  d.replaceChildren(h('h1', {}, c.name), form, btn('Cancel', done, { class: 'cancel' })); d.showModal(); d.focus();
}
function drawRecipes() {
  const bare = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), q = bare($('recipesearch').value.trim());
  const some = data.recipes.filter(r => !q || bare([r.name, ...r.tags, ...r.needs].join(' | ')).includes(q));
  $('toollist').replaceChildren(toolHead('📖 Recipes'),
    some.length ? h('ul', { class: 'rows', id: 'recipelist' }, some.map(r => h('li', {}, h('button', { type: 'button', class: 'row', onclick: () => openRecipe(r.id) },
      h('span', { class: 'grow' }, r.name, h('small', {}, [r.tags.join(', '), cookedText(r)].filter(Boolean).join(' · '))), stars(r.rating), h('span', { class: 'go', 'aria-hidden': 'true' }, '›')))))
      : h('p', { class: 'empty' }, q ? 'No recipe has that in its name, tags or ingredients.' : 'No recipes yet. When you like something you cooked, tell Claude: “save this recipe”.'));
}
async function openRecipe(id) {
  let r; try { r = await call('recipe/' + id); } catch (e) { return notice(e.message); }
  const d = $('detail');
  const remove = b => {           // asked once more on the button itself
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tap again to delete'; return; }
    d.close(); act(() => call('recipe/' + id, { delete: true })).then(v => v && notice(`Deleted: ${r.name}.`, () => act(() => call('undo/' + v.event, {}))));
  };
  d.replaceChildren(...[h('h1', {}, r.name), h('p', { class: 'about' }, stars(r.rating), [r.servings && `${r.servings} serving${r.servings === 1 ? '' : 's'}`, cookedText(r)].filter(Boolean).join(' · ')),
    r.tags.length ? h('p', { class: 'tags' }, r.tags.map(t => h('span', { class: 'tag' }, t))) : null,
    h('h2', {}, 'Ingredients'), h('ul', { class: 'needs' }, r.ingredients.map(i => h('li', {}, i.amount ? h('b', {}, i.amount + ' ') : null, i.item))),
    r.equipment.length ? h('h2', {}, 'Equipment') : null, r.equipment.length ? h('p', { class: 'equipment' }, r.equipment.join(', ')) : null,
    h('h2', {}, 'Steps'), h('ol', { class: 'steps' }, r.steps.map(x => h('li', {}, x))),
    r.notes ? h('h2', {}, 'Notes') : null, r.notes ? h('p', { class: 'notes' }, r.notes) : null,
    h('div', { class: 'actions' }, btn('Delete', e => remove(e.currentTarget)), btn('Close', () => d.close()))].filter(Boolean));
  d.showModal(); d.scrollTop = 0; d.focus();
}
function drawStock() {
  if (spiceView && !picked) { $('movebtn').hidden = true; return drawSpices(); }
  const q = $('search').value.trim().toLowerCase();
  const items = data.items.filter(i => { const p = product(i.product_id); return !q || `${p.name} ${p.brand} ${p.aka}`.toLowerCase().includes(q); });
  // Packages of one product in one place share a line; the soonest to expire speaks for them.
  const lines = list => {
    const m = new Map();
    for (const i of list) { const k = i.product_id + i.location; m.has(k) ? m.get(k).push(i) : m.set(k, [i]); }
    const order = [...m.values()];
    return h('ul', { class: 'rows' }, order.map(g => {
      const p = product(g[0].product_id), left = g.filter(i => i.amount_left).map(i => `${g.length > 1 ? 'one with ' : ''}${i.amount_left} left`), open = g.some(i => i.opened_at && !i.amount_left);
      const key = rowKey(g[0]);
      return h('li', {}, h('button', { type: 'button', class: 'row', ...(picked ? { 'aria-pressed': String(picked.has(key)) } : {}),
        onclick: () => { if (!picked) return detail(g.map(i => i.id)); picked.has(key) ? picked.delete(key) : picked.add(key); drawStock(); } }, picked ? h('span', { class: 'pick', 'aria-hidden': 'true' }) : null, h('span', { class: 'icon', 'aria-hidden': 'true' }, iconFor(p)),
        h('span', { class: 'grow' }, p.name + (g.length > 1 ? ` × ${g.length}` : ''), h('small', {}, [subtitle(p), ...left, open ? 'opened' : '', g.some(i => i.pending) ? 'used while cooking, not confirmed' : ''].filter(Boolean).join(' · '))), expiry(g[0])));
    }));
  };
  const soon = items.filter(i => i.expires_on && dayDiff(i.expires_on) <= 3), out = [];
  drawMove();
  if (soon.length && !picked) out.push(h('h2', {}, 'Use soon'), lines(soon));
  const kept = data.spices.filter(s => s.state), low = kept.filter(s => s.state === 'low').length, gone = kept.filter(s => s.state === 'out').length;
  if (!picked && !q) out.push(h('h2', {}, 'Spices & condiments'), h('ul', { class: 'rows' }, h('li', {}, h('button', { type: 'button', class: 'row', id: 'spices', onclick: () => { spiceView = true; drawStock(); } },
    h('span', { class: 'icon', 'aria-hidden': 'true' }, '🧂'), h('span', { class: 'grow' }, kept.length ? `${kept.length} kept` : 'Mark the ones you have',
      kept.length ? h('small', {}, [low && `${low} running low`, gone && `${gone} out`].filter(Boolean).join(' · ') || 'None running low') : null), h('span', { class: 'go', 'aria-hidden': 'true' }, '›')))));
  for (const [k, l] of Object.entries(PLACES)) {
    const here = items.filter(i => i.location === k);
    if (!here.length) continue;
    const all = here.every(i => picked?.has(rowKey(i)));
    out.push(picked ? h('div', { class: 'place' }, h('h2', {}, `${l} (${here.length})`), btn(all ? 'Choose none' : 'Choose all', () => { here.forEach(i => all ? picked.delete(rowKey(i)) : picked.add(rowKey(i))); drawStock(); })) : h('h2', {}, `${l} (${here.length})`));
    for (const [c, [emoji, title]] of Object.entries(KINDS)) {
      const some = here.filter(i => kindOf(product(i.product_id)) === c);
      if (some.length) out.push(h('h3', {}, `${emoji} ${title}`), lines(some));
    }
  }
  $('stocklist').replaceChildren(...(out.length ? out : [h('p', { class: 'empty' }, q ? 'Nothing matches that search.' : 'Nothing here yet. Press Add and scan your first package.')]));
}

function changeText(e) {
  const name = product(e.product_id)?.name;
  if (e.action === 'rename') return `Renamed: ${e.was} is now ${name}`;
  if (e.action === 'recipe' || e.action === 'cookware') return `${e.action === 'recipe' ? 'Recipe' : 'Cookware'} ${e.spice_name}: ${e.note}`;
  if (e.action === 'spice') return `${e.spice_name}: ${{ have: 'have it', low: 'running low', out: 'out' }[e.spice_state] || 'not tracked'}`;
  if (e.action === 'edit') return `Changed: ${name}${e.count > 1 ? ` × ${e.count}` : ''}, ${e.note}`;
  const what = e.kinds > 1 ? `${name} and ${e.kinds - 1} more` : name + (e.count > 1 ? ` × ${e.count}` : '');
  return `${{ add: 'Added', use: 'Used up', throw: 'Thrown away', move: 'Moved' }[e.action]}: ${what}${e.action === 'move' ? ` to ${PLACES[e.place].toLowerCase()}` : ''}`;
}

// ---- moving. picked holds the chosen rows (product + place) while choosing; moved is what was just done.
let picked = null, moved = null, movedOff = 0;
const rowKey = i => i.product_id + ' ' + i.location;
async function moveTo(ids, location) {
  const r = await act(() => call('move', { op: crypto.randomUUID(), ids, location }));
  if (!r?.moved) return;
  moved = { event: r.event, text: `Moved ${r.moved} ${r.moved === 1 ? 'package' : 'packages'} to ${PLACES[location].toLowerCase()}.` }; picked = null; drawStock();
  clearTimeout(movedOff); movedOff = setTimeout(() => { moved = null; drawMove(); }, 15_000);
}
function drawMove() {
  const bar = $('movebar'), chosen = picked ? data.items.filter(i => picked.has(rowKey(i))) : [];
  $('movebtn').textContent = picked ? 'Cancel' : 'Move…'; bar.hidden = !picked && !moved;
  if (picked) bar.replaceChildren(h('div', {}, chosen.length ? `${chosen.length} ${chosen.length === 1 ? 'package' : 'packages'} chosen. Move to:` : 'Tap everything you want to move.'),
    ...(chosen.length ? [h('div', { class: 'seg' }, Object.entries(PLACES).map(([k, l]) => btn(l, () => moveTo(chosen.map(i => i.id), k))))] : []));
  else if (moved) bar.replaceChildren(h('div', { class: 'line' }, h('span', {}, moved.text), btn('Undo', () => { const { event } = moved; moved = null; act(() => call('undo/' + event, {})).then(drawMove); })));
}

// What Claude was told while cooking. Nothing leaves the inventory until it is confirmed here or by voice.
function drawCooking() {
  const list = data.items.filter(i => i.pending).sort((a, b) => a.pending_at < b.pending_at ? -1 : 1), box = $('cooking');
  box.hidden = !list.length;
  if (!list.length) return box.replaceChildren();
  const pick = (i, label, to) => btn(label, () => act(() => call('item/' + i.id, { pending: to })), to ? { 'aria-pressed': String(i.pending === to) } : {});
  box.replaceChildren(h('h2', {}, 'Used while cooking'), h('p', {}, 'Still in the inventory until you confirm.'),
    h('ul', {}, list.map(i => { const p = product(i.product_id); return h('li', {}, h('span', {}, p.name, ' ', h('small', {}, [subtitle(p), PLACES[i.location]].filter(Boolean).join(' · '))),
      h('div', { class: 'seg', role: 'group', 'aria-label': p.name }, pick(i, 'Used up', 'used'), pick(i, 'Some left', 'some_left'), pick(i, 'Not used', null))); })),
    btn(list.length === 1 ? 'Confirm' : `Confirm all ${list.length}`, e => {
      e.target.disabled = true;
      act(() => call('cooking', { op, items: list.map(i => ({ id: i.id, pending: i.pending })) })).finally(() => { e.target.disabled = false; });
    }, { class: 'all' }));
  const op = crypto.randomUUID();     // the same for every press on this list, so a retry counts once
}

function byWhom(who) {
  const [person, claude] = who.split(' via ');
  return (person === data.me ? 'you' : person.split('@')[0]) + (claude ? ', through Claude' : '');
}

// many: how many packages a new place is for. All of them, until one package is picked out.
function detail(ids, at = 0, many = ids.length) {
  const it = data.items.find(i => i.id === ids[at]), d = $('detail');
  if (!it) return d.close();
  const p = product(it.product_id);
  const change = body => act(async () => { await call('item/' + it.id, body); }).then(() => detail(ids, at, many));
  const here = [it.id, ...ids.filter(x => x !== it.id && data.items.some(i => i.id === x))], n = Math.min(many, here.length);
  const counts = here.length > 7 ? [1, 2, 3, 4, 5, 6, here.length] : here.map((_, i) => i + 1);
  const gone = why => { d.close(); act(async () => { const v = await call('item/' + it.id, { use: why, op: crypto.randomUUID() }); last = v; setView(document.body.dataset.view); drawResult(); }); };
  const about = id => { const i = data.items.find(x => x.id === id); return i?.amount_left ? `: ${i.amount_left} left` : i?.opened_at ? ': opened' : ''; };
  // Only for this package. The size of a full one is the product's, below.
  const left = h('input', { value: it.amount_left || '', maxlength: 30, 'aria-label': 'Left in this package', autocomplete: 'off', placeholder: 'Such as 6, half or 200 g', oninput: e => e.target.setCustomValidity(''),
    onchange: e => { const v = e.target.value.trim(); if (/^0+([.,]0+)?\s*[\p{L}%]*$/u.test(v)) { e.target.setCustomValidity('If it is empty, tap Used up below.'); e.target.reportValidity(); } else if (v !== (it.amount_left || '')) change({ amount_left: v || null }); } });
  // Corrections to the product itself: for all its packages and for the next scans.
  const fix = body => act(() => call('product/' + p.id, body)).then(() => { if (last?.product?.id === p.id && !document.getElementById('nameform')) drawResult(); detail(ids, at, many); });
  const field = (name, key, max) => h('label', {}, name, h('input', { value: p[key], maxlength: max, 'aria-label': name, autocomplete: 'off',
    onchange: e => { const v = e.target.value.trim(); if (key === 'name' && !v) e.target.value = p.name; else if (v !== p[key]) fix({ [key]: v }); } }));
  d.replaceChildren(...[h('h1', {}, p.name), h('p', { class: 'empty' }, [subtitle(p), `added ${new Date(it.added_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`].filter(Boolean).join(' · ')),
    ids.length > 1 ? h('div', { class: 'chips' }, ids.map((_, i) => btn(`Package ${i + 1}${about(ids[i])}`, () => detail(ids, i, 1), { 'aria-pressed': String(i === at) }))) : null,
    h('h2', {}, 'Expires'), h('input', { type: 'date', 'aria-label': 'Expires', value: it.expires_on || '', onchange: e => change({ expires_on: e.target.value || null }) }),
    btn('Read the date', () => readDate(on => change({ expires_on: on })), { class: 'readdate' }),
    h('h2', {}, 'Place'), here.length > 1 ? h('div', { class: 'chips movecount', role: 'group', 'aria-label': 'How many to move' }, h('span', {}, 'Move'),
      counts.map(c => btn(c === here.length ? `All ${c}` : c === 1 ? 'This one' : String(c), () => detail(ids, at, c), { 'aria-pressed': String(c === n) }))) : null,
    h('div', { class: 'seg' }, Object.entries(PLACES).map(([k, l]) => btn(l, () => moveTo(here.slice(0, n), k).then(() => detail(ids, at, many)), { 'aria-pressed': String(it.location === k) }))),
    h('div', { class: 'chips' }, btn('Opened', () => change({ opened: !it.opened_at }), { 'aria-pressed': String(!!it.opened_at) }),
      btn('Always keep in stock', () => act(() => call('product/' + p.id, { staple: !p.staple })).then(() => detail(ids, at, many)), { 'aria-pressed': String(!!p.staple) })),
    h('label', {}, 'Left in this package', left),
    h('h2', {}, 'Correct this product'), h('p', { class: 'about' }, 'For every package of it and for future scans.'), field('Name', 'name', 120), field('Brand', 'brand', 80), field('Size when full', 'size', 40),
    h('label', {}, 'Kind of food', h('select', { 'aria-label': 'Kind of food', onchange: e => fix({ category: e.target.value }) }, Object.entries(KINDS).map(([k, [emoji, l]]) => h('option', { value: k, selected: kindOf(p) === k }, `${emoji} ${l}`)))),
    h('div', { class: 'actions' }, btn('Used up', () => gone('used')), btn('Thrown away', () => gone('thrown'))), h('div', { class: 'chips' }, btn('Close', () => d.close()))].filter(Boolean));
  if (!d.open) { d.showModal(); d.focus(); }   // not on the date field, where a scan would change the date
}
function newLoose() {
  const d = $('detail'), input = h('input', { 'aria-label': 'Name', maxlength: 60, placeholder: 'For example: Avocado' });
  d.replaceChildren(h('h1', {}, 'New button'), h('form', { onsubmit: e => { e.preventDefault(); if (input.value.trim()) act(() => call('loose', { name: input.value, location: place || 'fridge' })).then(() => d.close()); } }, h('p', {}, input),
    h('div', { class: 'actions' }, h('button', { type: 'submit' }, 'Save'), btn('Cancel', () => d.close()))));
  d.showModal(); input.focus();
}

// ---- hardware scanner: it types the digits and presses Enter
const REPEAT = 2000;
let read = { code: '', at: 0 }, noticeOff = 0;
// Shown on the page that is open: on a phone the Scan page is hidden while another one is.
function notice(text, undo) {
  const open = $('scan').offsetParent ? 'notice' : document.body.dataset.view === 'tools' ? 'toolnotice' : 'stocknotice';
  for (const id of ['notice', 'stocknotice', 'toolnotice']) {
    const here = !!text && id === open;
    $(id).replaceChildren(here ? text : '', ...(here && undo ? [btn('Undo', () => { notice(''); undo(); }, { class: 'small' })] : [])); $(id).hidden = !here;
  }
  clearTimeout(noticeOff);
  if (text) noticeOff = setTimeout(() => notice(''), undo ? 10_000 : 5000);
}
// A hands-free scanner reads a pack again and again while it is in view. It counts once, until the
// barcode has been out of view for 2 seconds.
async function scanned(code, at) {
  const again = code === read.code && at - read.at < REPEAT;
  if (again || !document.getElementById('nameform')) read = { code, at };
  if (again) return notice('Same barcode again, so it was not counted. For another pack, wait 2 seconds and scan it.');
  if (document.getElementById('nameform')) return notice('Name this product first, then scan the next one.');
  notice('');
  if ($('detail').open) $('detail').close();
  if (spiceView && $('stock').offsetParent) return spiceScanned(code);   // the spice page is open: it is for that
  if ((await scan({ code })).result === 'error' && read.code === code) read.code = '';   // not saved: may be tried again at once
}
let typed = '', typedAt = 0;
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.id === 'howmany') {
    // A scan typed into "How many" is not a number of packages.
    if (e.key === 'Enter' && e.target.value.length > 2) { e.preventDefault(); e.stopPropagation(); e.target.value = ''; notice('Choose how many first, then scan the next one.'); }
    return;
  }
  if (e.target.matches('input')) {
    // The scanner fired while a text field was active: take the barcode back out of the field.
    const m = e.key === 'Enter' && e.target.id !== 'code' && e.target.type !== 'date' && e.target.value.match(/^(.*?)(\d{8,14})$/);
    if (m) {
      e.preventDefault(); e.stopPropagation();
      e.target.value = m[1]; e.target.dispatchEvent(new Event('input', { bubbles: true }));
      scanned(m[2], e.timeStamp);
    }
    return;
  }
  if (e.timeStamp - typedAt > 1500) typed = '';
  if (/^\d$/.test(e.key)) { typed += e.key; typedAt = e.timeStamp; e.preventDefault(); }
  else if (e.key === 'Enter' && typed.length >= 2) {   // even a cut-off code: better an error than a lost scan
    e.preventDefault(); const code = typed; typed = ''; scanned(code, e.timeStamp);
  }
}, true);

// ---- camera
let stream = null, looking = false;
async function detector() {
  const formats = ['ean_13', 'ean_8', 'upc_a'];
  if ('BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats()).includes('ean_13')) return new BarcodeDetector({ formats });
  if (!window.BarcodeDetectionAPI) await new Promise((ok, no) => document.head.append(h('script', { src: 'vendor/barcode-detector.js', onload: ok, onerror: no })));
  BarcodeDetectionAPI.prepareZXingModule({ overrides: { locateFile: f => '/vendor/' + f } });
  return new BarcodeDetectionAPI.BarcodeDetector({ formats });
}
async function openCamera(onCode) {
  if (typeof onCode !== 'function') onCode = null;          // from the Use camera button: scans as usual
  const say = t => $('camtext').textContent = t;
  say('Starting the camera…'); $('cam').showModal(); looking = true;
  try {
    const got = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } });
    if (!looking) return got.getTracks().forEach(t => t.stop());
    stream = got; $('video').srcObject = got; await $('video').play();
    const det = await detector();
    say(onCode ? 'Hold the barcode in the frame.' : mode === 'add' ? 'Hold a barcode in the frame to add it.' : 'Hold a barcode in the frame to take one out.');
    let seen = '', times = 0, blocked = '', blockedAt = 0;
    while (looking) {
      const code = (await det.detect($('video')).catch(() => []))[0]?.rawValue || '';
      if (code && code === blocked) blockedAt = Date.now();
      else if (code) {
        times = code === seen ? times + 1 : 1; seen = code;
        if (times >= 2) {                      // read the same twice, to rule out misreads
          blocked = code; blockedAt = Date.now(); times = 0;
          if (onCode) { closeCamera(); return onCode(code); }
          const v = await scan({ code });
          blockedAt = Date.now();              // saving may take seconds on a weak signal; the package is still in view
          if (v.result === 'unknown' || v.result === 'error') return closeCamera();
          say(v.result === 'spice' ? `${v.spice.name}: ${v.spice.state === 'out' ? 'out' : 'have it'}` : v.result === 'add' ? `Added ${v.product.name}` : v.result === 'use' ? `Used up: ${v.product.name}` : v.result === 'invalid' ? "That isn't a product barcode." : `${v.name || 'That'} is not in the inventory.`);
        }
      }
      if (blocked && Date.now() - blockedAt > 1500) blocked = '';   // same package counts again once it has left the frame
      await new Promise(r => setTimeout(r, 120));
    }
  } catch (e) { say(e.name === 'NotAllowedError' ? 'The browser is not allowed to use the camera. Allow it in the site settings.' : 'The camera could not be started.'); }
}
// The expiry date by photo: take it, see what was read, and only a tap on the date saves it.
async function readDate(save) {
  const say = t => $('camtext').textContent = t, box = $('camread'), video = $('video');
  const spell = on => new Date(on + 'T12:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
  say('Starting the camera…'); box.replaceChildren(); box.hidden = false; $('camdone').textContent = 'Cancel'; $('cam').classList.add('dates'); $('cam').showModal(); looking = true;
  const aim = () => { $('cam').classList.remove('read'); video.play(); say('Fill the frame with the date, then take the photo.'); box.replaceChildren(btn('Take photo', shoot, { class: 'main' })); };
  const shoot = async () => {
    // Only the part around the frame is sent: the date is larger in it, and the rest of the kitchen stays here.
    const vw = video.videoWidth, vh = video.videoHeight, r = video.getBoundingClientRect(), a = document.querySelector('#cam .aim').getBoundingClientRect();
    const k = Math.max(r.width / vw, r.height / vh), ox = (r.width - vw * k) / 2, oy = (r.height - vh * k) / 2, more = a.height * .35;
    const x = Math.max(0, (a.left - r.left - ox) / k), y = Math.max(0, (a.top - more - r.top - oy) / k), w = Math.min(vw - x, a.width / k), hh = Math.min(vh - y, (a.height + 2 * more) / k);
    const c = document.createElement('canvas'), s = Math.min(1, 1280 / w); c.width = Math.round(w * s); c.height = Math.round(hh * s);
    c.getContext('2d').drawImage(video, x, y, w, hh, 0, 0, c.width, c.height);
    video.pause(); box.replaceChildren(c); $('cam').classList.add('read'); say('Reading the date…');
    const mine = stream;
    let v; try { v = await call('expiry', { photo: c.toDataURL('image/jpeg', .9), merged: mergeDots(video, vw, vh, x, y, w, hh).toDataURL('image/jpeg', .85) }); } catch (e) { v = { error: e.message }; }
    if (!looking || stream !== mine) return;                 // closed meanwhile
    const pick = on => { closeCamera(); save(on); }, over = v.dates?.[0] && dayDiff(v.dates[0].on) < 0, big = !over && (v.sure || v.likely);
    if (!v.dates?.length) say(v.error || "I couldn't read a date. Go closer, avoid reflections, and try again.");
    else say(over ? `It says ${v.dates[0].text}. That is in the past, so check it well.` : v.sure ? `It says ${v.dates[0].text}. Is this right?` : v.likely ? `Probably ${v.dates[0].text}, but check it with the pack.` : "I'm not sure of this one. Compare it with the pack.");
    // Neither is right: typed here, starting from what was read, as often only one digit is wrong.
    const typeIt = () => { const i = h('input', { type: 'date', 'aria-label': 'Expiry date', value: v.dates?.[0]?.on, required: true });
      say('Type the date as it is on the pack.'); box.replaceChildren(c, h('form', { onsubmit: e => { e.preventDefault(); if (i.value) pick(i.value); } }, i, h('button', { type: 'submit', class: 'main' }, 'Save')), btn('Take another photo', aim)); };
    box.replaceChildren(c, ...(v.dates || []).map((d, i) => btn(spell(d.on), () => pick(d.on), i || !big ? {} : { class: 'main' })), btn('Type it', typeIt), btn('Take another photo', aim));
  };
  try {
    const got = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
    if (!looking) return got.getTracks().forEach(t => t.stop());
    stream = got; video.srcObject = got; await video.play(); aim();
  } catch (e) { say(e.name === 'NotAllowedError' ? 'The browser is not allowed to use the camera. Allow it in the site settings.' : 'The camera could not be started.'); }
}
function closeCamera() { $('camread').hidden = true; $('camdone').textContent = 'Done'; $('cam').classList.remove('dates', 'read'); looking = false; stream?.getTracks().forEach(t => t.stop()); stream = null; $('video').srcObject = null; if ($('cam').open) $('cam').close(); }

document.querySelectorAll('.mode button').forEach(b => b.addEventListener('click', () => { read.code = ''; setMode(b.dataset.mode); }));
document.querySelectorAll('#places button').forEach(b => b.addEventListener('click', () => setPlace(b.dataset.place)));
document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => { setView(b.dataset.view); if (b.dataset.view === 'tools' && data) { toolView = ''; drawTools(); } }));
$('codeform').addEventListener('submit', e => { e.preventDefault(); const code = $('code').value.trim(); if (code) { $('code').value = ''; scanned(code, e.timeStamp); } });
$('shopform').addEventListener('submit', e => { e.preventDefault(); const t = $('shoptext').value.trim(); if (t) { $('shoptext').value = ''; act(() => call('shopping', { text: t })); } });
$('movebtn').addEventListener('click', () => { picked = picked ? null : new Set(); moved = null; if (data) drawStock(); });
$('search').addEventListener('input', () => data && drawStock());
$('movebtn').addEventListener('click', () => { spiceView = false; }, true);
$('recipesearch').addEventListener('input', () => data && drawTools());
$('camera').addEventListener('click', openCamera); $('camdone').addEventListener('click', closeCamera); $('cam').addEventListener('close', closeCamera);
document.addEventListener('visibilitychange', () => { if (document.hidden) closeCamera(); else quietly(refresh()); });
matchMedia('(min-width:900px)').addEventListener('change', () => setView(document.body.dataset.view));
// Keeps the kitchen screen and both phones in step; also moves "today" on after midnight.
setInterval(() => document.hidden || quietly(refresh()), 20_000);
setInterval(() => document.hidden || quietly(refresh(true)), 3600_000);

setMode('use'); setPlace(''); setView('scan'); drawResult();
refresh().catch(e => { last = { result: 'error', message: e.message }; drawResult(); });
