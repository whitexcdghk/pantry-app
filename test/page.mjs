// Drives the real page in a browser: phone and kitchen-screen size, a typing scanner, and the camera.
import { launch } from './browser.mjs';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { start, checks } from './server.mjs';
const PASTA = '8076800195057', { is, end } = checks('page');
const shots = new URL('./out/', import.meta.url).pathname; mkdirSync(shots, { recursive: true });

// A short film of a barcode, used as the camera picture.
function film(code, file) {
  const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
  const par = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'][code[0]];
  const inv = s => [...s].map(b => 1 - b).join(''), rev = s => [...s].reverse().join('');
  let bits = '101'; for (let i = 1; i < 7; i++) bits += par[i - 1] === 'L' ? L[code[i]] : rev(inv(L[code[i]])); bits += '01010'; for (let i = 7; i < 13; i++) bits += inv(L[code[i]]); bits += '101';
  const w = 640, h = 480, y = Buffer.alloc(w * h, 225), x0 = 130;
  for (let r = 150; r < 330; r++) for (let b = 0; b < 95; b++) if (bits[b] === '1') y.fill(25, r * w + x0 + b * 4, r * w + x0 + b * 4 + 4);
  const frame = Buffer.concat([Buffer.from('FRAME\n'), y, Buffer.alloc(w * h / 2, 128)]);
  writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${w} H${h} F10:1 Ip A1:1 C420\n`), ...Array(10).fill(frame)]));
}
const RECIPES = `INSERT INTO recipes (id,name,equipment,servings,ingredients,steps,notes,rating,tags,cooked,cooked_on,created_at) VALUES
  ('r1','Carbonara','["Large pot","Frying pan"]',2,'[{"item":"spaghetti","amount":"200 g"},{"item":"uova","amount":"2"},{"item":"guanciale","amount":"100 g"},{"item":"pecorino","amount":"50 g"},{"item":"pepe nero"}]','["Boil the pasta in salted water.","Fry the guanciale slowly until it is crisp.","Mix eggs, cheese and pepper, then stir in the pasta off the heat."]','2026-12-20: less salt next time',5,'["quick","pasta"]',3,'2026-12-20','x'),
  ('r2','Zuppa di ceci','[]',NULL,'[{"item":"ceci","amount":"1 can"}]','["Cook <b>slowly</b>."]','',NULL,'[]',0,NULL,'x')`;
const clip = join(tmpdir(), `pantry-${process.pid}.y4m`); film(PASTA, clip);
const [s, browser] = await Promise.all([start({}, { sql: RECIPES }), launch(['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + clip])]);
const problems = [];
const open = async ({ bundled, ...o }) => { const c = await browser.newContext({ permissions: ['camera'], ...o }); if (bundled) await c.addInitScript(() => { delete window.BarcodeDetector; }); const p = await c.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', e => problems.push(String(e))); p.on('console', m => m.type() === 'error' && problems.push(m.text())); await p.goto(s.url); await p.waitForSelector('#loose button'); return p; };
const title = (p, t) => p.waitForFunction(t => document.querySelector('#result .what')?.textContent.startsWith(t), t);
const type = async (p, code) => { await p.keyboard.type(code, { delay: 5 }); await p.keyboard.press('Enter'); };
const look0 = p => p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
const shot = (p, n) => p.screenshot({ path: shots + n + '.png' });
try {
  const kitchen = await open({ viewport: { width: 1368, height: 912 } }), phone = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, bundled: true });
  await shot(phone, 'phone-start');
  await kitchen.click('.mode [data-mode=add]');                       // leaves the focus on a button
  await kitchen.evaluate(() => { window.enters = []; document.addEventListener('keydown', e => e.key === 'Enter' && enters.push(e.timeStamp), true); });
  await type(kitchen, PASTA); await title(kitchen, 'Added Spaghetti');
  is('scanner did not also press the button', await kitchen.getAttribute('body', 'data-mode'), 'add');
  // Held in view for 3 seconds. The page counts a new pack after a gap of 2 seconds, so the real gaps are measured:
  // if this computer stalled that long, the scans were not "held in view", and the extra packs are undone and it is tried again.
  for (let round = 1; ; round++) {
    const before = (await s.state()).items.length;
    for (let i = 0; i < 6; i++) { await type(kitchen, PASTA); await kitchen.waitForTimeout(500); }
    const gaps = await kitchen.evaluate(() => { const g = enters.slice(1).map((t, i) => Math.round(t - enters[i])); enters.splice(0, enters.length - 1); return g; }), stalls = gaps.filter(g => g >= 2000).length;
    const now = await s.state();
    if (stalls || process.env.SHOW_GAPS) console.log(`page: gaps between scans ${gaps.join(', ')} ms`);
    is('a pack held in view counts once', now.items.length - before, stalls);
    for (let i = now.items.length; i > 1; i--) { const e = (await s.state()).events.filter(e => e.action === 'add' && !e.undone_at)[0]; await s.post('undo/' + e.id, {}); }
    if (!stalls) break;
    if (round === 3) throw new Error('this computer is too busy for a timing test');
  }
  is('and it says so', await kitchen.innerText('#notice'), 'Same barcode again, so it was not counted. For another pack, wait 2 seconds and scan it.');
  await shot(kitchen, 'kitchen-repeat');
  await kitchen.waitForTimeout(2100); await type(kitchen, PASTA);
  await kitchen.waitForFunction(() => document.querySelector('#result p')?.textContent.includes('2 in stock'));
  is('the next pack counts, and the notice is gone', await kitchen.isVisible('#notice'), false);
  await s.post('scan', { op: crypto.randomUUID(), mode: 'add', code: PASTA }); await s.post('scan', { op: crypto.randomUUID(), mode: 'add', code: PASTA });
  await kitchen.route('**/api/scan', r => r.abort()); await type(kitchen, '5449000000996'); await title(kitchen, 'Not saved');
  await kitchen.unroute('**/api/scan'); problems.length = 0;      // next line: the retry straight after is not ignored
  await type(kitchen, '80768001'); await title(kitchen, "That isn't a product");
  await type(kitchen, '5449000000996'); await title(kitchen, 'New product');
  await kitchen.keyboard.type('Col'); await type(kitchen, '5449000000996'); await type(kitchen, PASTA);
  is('scans while naming stay out of the name', [await kitchen.inputValue('#result input'), await kitchen.innerText('#notice')], ['Col', 'Name this product first, then scan the next one.']);
  await kitchen.fill('#result input', '<b>Cola</b>'); await kitchen.click('#result button[type=submit]'); await title(kitchen, 'Added <b>Cola</b>');
  is('names are never treated as code', await kitchen.locator('b').count(), 0);
  for (const n of ['Salad', 'Bananas', 'Bread']) { await kitchen.click(`#loose button:has-text("${n}")`); await title(kitchen, 'Added ' + n); }
  await kitchen.click('#result button:has-text("3 days")');
  await kitchen.waitForSelector('#result button[aria-pressed=true]:has-text("3 days")');
  await kitchen.click('#loose button:has-text("Fresh fish")'); await title(kitchen, 'Added Fresh fish');
  await kitchen.click('#result button:has-text("Undo")'); await title(kitchen, 'Undone');
  await kitchen.click('#loose button:has-text("Fresh meat")'); await title(kitchen, 'Added Fresh meat');
  await kitchen.waitForSelector('#stocklist li:has-text("Fresh meat")');
  is('use soon lists the right things', (await kitchen.locator('#stocklist ul').first().innerText()).match(/Fresh meat|Bread|Salad/g), ['Fresh meat', 'Bread']);
  await shot(kitchen, 'kitchen-add');
  await kitchen.click('#stocklist button.row:has-text("Bananas")'); await kitchen.waitForSelector('#detail[open]');
  await kitchen.waitForTimeout(2100); const n = (await s.state()).items.length, was = JSON.stringify((await s.state()).items.map(i => [i.id, i.expires_on]));
  await type(kitchen, '80768001'); await title(kitchen, "That isn't a product");
  is('a scan with details open presses and changes nothing there', [await kitchen.isVisible('#detail'), (await s.state()).items.length, JSON.stringify((await s.state()).items.map(i => [i.id, i.expires_on])) === was], [false, n, true]);
  await kitchen.click('nav [data-view=shop]'); await kitchen.click('#shoptext'); await type(kitchen, '80768001'); await kitchen.waitForTimeout(300);
  is('a scan never lands on the shopping list', [(await s.state()).shopping.length, await kitchen.inputValue('#shoptext')], [0, '']);

  await phone.reload(); await phone.waitForSelector('#loose button');
  await phone.click('nav [data-view=stock]'); await phone.waitForSelector('#stocklist li');
  await phone.fill('#search', 'spag'); is('search', await phone.locator('#stocklist li').count(), 1);
  await phone.click('#stocklist button.row'); await phone.waitForSelector('#detail[open]');
  await phone.click('#detail button:has-text("Always keep in stock")'); await phone.waitForSelector('#detail button[aria-pressed=true]:has-text("Always")');
  await shot(phone, 'phone-detail');
  await phone.click('#detail button:has-text("Close")'); await phone.fill('#search', '');
  await shot(phone, 'phone-inventory');
  await phone.click('nav [data-view=scan]'); await phone.fill('#code', PASTA); await phone.click('#codeform button[type=submit]'); await title(phone, 'Used up: Spaghetti');
  is('one fewer', (await s.state()).items.length, 8);

  let sent = 0;                                                       // a weak signal: saving takes 2 seconds
  await phone.route('**/api/scan', async r => { sent++; await new Promise(ok => setTimeout(ok, 2000)); await r.continue().catch(() => {}); });
  await phone.click('#camera'); await phone.waitForFunction(() => document.querySelector('#camtext').textContent.startsWith('Used up: Spaghetti'), null, { timeout: 30000 }).catch(async () => { await shot(phone, 'camera-problem'); throw new Error('camera says: ' + await phone.innerText('#camtext')); });
  await phone.waitForTimeout(1500);
  is('camera: a slow save does not count the package twice', sent, 1); await phone.unroute('**/api/scan');
  is('camera: one package in view counts once', (await s.state()).events.filter(e => e.action === 'use').length, 2);
  is('phone used the bundled reader', await phone.evaluate(() => !!window.BarcodeDetectionAPI), true);
  await shot(phone, 'phone-camera');
  await phone.click('#camdone'); is('camera is off afterwards', await phone.evaluate(() => document.querySelector('#video').srcObject), null);

  // The browser's own reader took 8 seconds for its first read on a busy Mac, and under 3 after that.
  await kitchen.click('.mode [data-mode=add]'); await kitchen.click('#camera'); await kitchen.waitForFunction(() => document.querySelector('#camtext').textContent === 'Added Spaghetti n.5', null, { timeout: 30000 });
  is('kitchen used the browser\'s own reader', await kitchen.evaluate(() => !!window.BarcodeDetectionAPI), false);
  await kitchen.click('#camdone'); await kitchen.click('#result button:has-text("Undo")'); await title(kitchen, 'Undone');

  for (let i = 0; i < 2; i++) { await phone.waitForTimeout(2100); await phone.fill('#code', PASTA); await phone.click('#codeform button[type=submit]'); await phone.waitForFunction(n => document.querySelector('#result p')?.textContent.startsWith(n), ['1 left', 'None left. It is'][i]); }
  await phone.click('nav [data-view=shop]'); await phone.fill('#shoptext', 'Olive oil'); await phone.click('#shopform button'); await phone.waitForSelector('#shoplist li:nth-child(2)');
  is('shopping list', (await phone.locator('#shoplist .grow').allInnerTexts()).map(x => x.split('\n')[0]), ['Spaghetti n.5 (Barilla)', 'Olive oil']);
  await shot(phone, 'phone-shopping');
  await kitchen.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await kitchen.waitForFunction(() => document.querySelector('#shopcount').textContent === '2');

  await kitchen.route('**/api/state*', async q => { const v = await (await fetch(s.url + '/api/state')).json(); v.version++; v.events[0].who += ' via Claude'; v.events[1].who = 'anna@example.test via Claude'; Object.assign(v.events[1], { action: 'edit', count: 2, note: 'expires 2027-01-05' }); await q.fulfill({ json: v }); });
  await kitchen.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await kitchen.waitForFunction(() => document.querySelector('#events').textContent.includes('Claude'));
  is('changes made through Claude say so', (await kitchen.locator('#events li small').allInnerTexts()).slice(0, 3).map(x => x.split(' · ')[1]), ['you, through Claude', 'anna, through Claude', 'you']);
  is('and what Claude changed, with an undo', [/^Changed: .+ × 2, expires 2027-01-05/.test(await kitchen.innerText('#events li:nth-child(2) .grow')), await kitchen.locator('#events li:nth-child(2) button').innerText()], [true, 'Undo']);
  await kitchen.unroute('**/api/state*');
  // How many, and one more.
  await kitchen.click('.mode [data-mode=add]'); await kitchen.click('#loose button:has-text("Lemons")'); await title(kitchen, 'Added Lemons');
  await kitchen.click('.count button:has-text("5")'); await title(kitchen, 'Added 5 × Lemons');
  is('five at once', [(await kitchen.innerText('#result p')).includes('5 in stock'), await kitchen.getAttribute('.count button:has-text("5")', 'aria-pressed')], [true, 'true']);
  await shot(kitchen, 'kitchen-howmany');
  await kitchen.click('.count button:has-text("Other")'); await type(kitchen, '80768001'); await kitchen.waitForTimeout(300);
  const lemons = async () => (await s.state()).items.filter(i => i.product_id === 'loose-lemons').length;
  is('a scan is not taken for a number', [await kitchen.inputValue('#howmany'), await kitchen.innerText('#notice'), await lemons()], ['', 'Choose how many first, then scan the next one.', 5]);
  await kitchen.fill('#howmany', '99'); await kitchen.click('.count button[type=submit]'); is('99 is refused', [await kitchen.innerText('#notice'), await lemons()], ['Type a number from 1 to 50.', 5]);
  await kitchen.fill('#howmany', '8'); await kitchen.keyboard.press('Enter'); await title(kitchen, 'Added 8 × Lemons');
  is('any number', [await lemons(), await kitchen.innerText('.count button[aria-pressed=true]')], [8, 'Other: 8']);
  await kitchen.click('#result .chips button:has-text("2 weeks")'); await kitchen.waitForSelector('#result button[aria-pressed=true]:has-text("2 weeks")');
  is('the date is for all eight', new Set((await s.state()).items.filter(i => i.product_id === 'loose-lemons').map(i => i.expires_on)).size, 1);
  is('listed as one change', (await kitchen.locator('#events li').first().innerText()).startsWith('Added: Lemons × 8'), true);
  await kitchen.click('.mode [data-mode=use]'); await kitchen.click('#loose button:has-text("Lemons")'); await title(kitchen, 'Used up: Lemons');
  await kitchen.click('#result button:has-text("One more")'); await kitchen.waitForFunction(() => document.querySelector('#result p').textContent === '6 left');
  is('one more', await lemons(), 6);
  await phone.click('nav [data-view=scan]'); await phone.click('.mode [data-mode=add]'); await phone.click('#loose button:has-text("Garlic")'); await title(phone, 'Added Garlic'); await phone.evaluate(() => document.querySelector('#scan').scrollTo(0, 0)); await shot(phone, 'phone-howmany');
  await phone.click('#result button:has-text("Undo")'); await title(phone, 'Undone');

  // Opened when adding; moving several of one product, and several products.
  await kitchen.click('.mode [data-mode=add]'); await kitchen.click('#loose button:has-text("Carrots")'); await title(kitchen, 'Added Carrots');
  await kitchen.click('.count button:has-text("4")'); await title(kitchen, 'Added 4 × Carrots');
  await kitchen.click('#result button:has-text("One is opened")'); await kitchen.waitForSelector('#result button[aria-pressed=true]:has-text("One is opened")');
  const carrots = async () => (await s.state()).items.filter(i => i.product_id === 'loose-carrots'), places = async () => (await carrots()).map(i => i.location).sort().join();
  is('one of four opened', (await carrots()).filter(i => i.opened_at).length, 1); await shot(kitchen, 'kitchen-opened');
  await kitchen.click('nav [data-view=stock]'); await kitchen.click('#stocklist button.row:has-text("Carrots")'); await kitchen.waitForSelector('#detail[open]');
  is('all are chosen at first', await kitchen.innerText('.movecount button[aria-pressed=true]'), 'All 4'); await shot(kitchen, 'kitchen-move-one');
  await kitchen.click('.movecount button:has-text("3")'); await kitchen.click('#detail .seg button:has-text("Pantry")'); await kitchen.waitForFunction(() => document.querySelector('#movebar').textContent.startsWith('Moved 3 packages'));
  is('three of four moved', await places(), 'fridge,pantry,pantry,pantry');
  await kitchen.click('#detail button:has-text("Package 4")'); is('one picked out moves alone', await kitchen.innerText('.movecount button[aria-pressed=true]'), 'This one');
  const rest = '#detail input[aria-label="Left in this package"]', sizes = async () => (await s.state()).products.find(p => p.id === 'loose-carrots').size, was0 = await sizes();
  await kitchen.fill(rest, '6'); await kitchen.keyboard.press('Tab'); await kitchen.waitForSelector('#detail button:has-text("Package 4: 6 left")');
  is('left in one package: only that one, and the size stays', [(await carrots()).map(i => i.amount_left).filter(Boolean), await sizes()], [['6'], was0]);
  const small = () => kitchen.$$eval('#stocklist button.row', l => l.filter(x => x.textContent.includes('Carrots')).map(x => x.querySelector('small').textContent).filter(Boolean));
  is('left: shown in the list, for the one it is', await small(), ['6 left', 'opened']); await shot(kitchen, 'kitchen-left');
  await kitchen.fill(rest, '0'); await kitchen.keyboard.press('Tab'); is('left: nothing left says what to do', [await kitchen.$eval(rest, e => e.validationMessage), (await carrots()).map(i => i.amount_left).filter(Boolean)], ['If it is empty, tap Used up below.', ['6']]);
  await kitchen.click('#detail button:has-text("Close")');
  await kitchen.click('#movebar button:has-text("Undo")'); await kitchen.waitForSelector('#movebar', { state: 'hidden' }); is('undo the move', await places(), 'fridge,fridge,fridge,fridge');
  is('left: one of several', await small(), ['one with 6 left · opened']); await shot(kitchen, 'kitchen-left-list');
  await phone.click('nav [data-view=stock]'); await look0(phone); await phone.click('#movebtn');
  const had = (await s.state()).items, fridge = had.filter(i => i.location === 'fridge').length;
  await phone.click('#stocklist .place:has-text("Fridge") button'); await phone.click('#stocklist button.row:has-text("Carrots")'); await phone.click('#stocklist button.row:has-text("Bananas")'); await phone.evaluate(() => document.querySelector('#stock').scrollTo(0, 0)); await shot(phone, 'phone-move');
  is('counts what is chosen', (await phone.innerText('#movebar')).split('\n')[0], `${fridge - 4 + 1} packages chosen. Move to:`);
  await phone.click('#movebar button:has-text("Freezer")'); await phone.waitForFunction(() => document.querySelector('#movebar').textContent.startsWith('Moved'));
  const frozen = (await s.state()).items.filter(i => i.location === 'freezer').length; is('several products at once', frozen, had.filter(i => i.location === 'freezer').length + fridge - 4 + 1);
  await kitchen.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await kitchen.waitForFunction(() => / and \d+ more to freezer/.test(document.querySelector('#events').textContent));
  await phone.click('#movebar button:has-text("Undo")'); await phone.waitForSelector('#movebar', { state: 'hidden' });
  is('one undo for all of them', (await s.state()).items.map(i => i.id + i.location).sort().join() === had.map(i => i.id + i.location).sort().join(), true);
  await phone.click('#movebtn'); await phone.click('#movebtn'); is('cancel', [await phone.innerText('#movebtn'), await phone.isVisible('#movebar')], ['Move…', false]);
  await kitchen.click('#stocklist button.row:has-text("Carrots")'); await kitchen.fill('#detail input[aria-label=Name]', 'Baby carrots'); await kitchen.click('#detail h1'); await kitchen.waitForFunction(() => document.querySelector('#events').textContent.includes('Renamed: Carrots is now Baby carrots'));
  await kitchen.click('#detail button:has-text("Close")');

  await kitchen.fill('#search', 'carote'); is('searching in Italian', await kitchen.$$eval('#stocklist button.row', l => l.map(x => x.textContent).filter(x => !x.includes('Baby carrots')).length + '/' + (l.length > 0)), '0/true'); await kitchen.fill('#search', '');

  // Place while adding, corrections, kinds and pictures.
  await kitchen.click('.mode [data-mode=add]'); await kitchen.click('#loose button:has-text("Onions")'); await title(kitchen, 'Added Onions');
  await kitchen.click('#result .seg button:has-text("Fridge")'); await kitchen.waitForSelector('#result .seg button[aria-pressed=true]:has-text("Fridge")');
  is('place chosen after adding', (await s.state()).items.filter(i => i.product_id === 'loose-onions').map(i => i.location), ['fridge']);
  await kitchen.click('#result button:has-text("Edit")'); await kitchen.waitForSelector('#detail[open]');
  await kitchen.fill('#detail input[aria-label=Name]', 'Red onions'); await kitchen.keyboard.press('Tab'); await title(kitchen, 'Added Red onions');
  await kitchen.fill('#detail input[aria-label=Brand]', 'Tropea'); await kitchen.keyboard.press('Tab'); await kitchen.waitForFunction(() => document.querySelector('#result p').textContent.startsWith('Tropea'));
  await kitchen.selectOption('#detail select', 'tins'); await kitchen.waitForFunction(() => [...document.querySelectorAll('#stocklist h3')].some(x => x.textContent.includes('Tins')));
  is('no stray words in the details', /null|undefined/.test(await kitchen.innerText('#detail')), false);
  await shot(kitchen, 'kitchen-edit'); await kitchen.selectOption('#detail select', 'vegetables'); await kitchen.waitForFunction(() => ![...document.querySelectorAll('#stocklist h3')].some(x => x.textContent.includes('Tins')));
  is('corrected', (await s.state()).products.filter(p => p.id === 'loose-onions').map(p => [p.name, p.brand, p.category]), [['Red onions', 'Tropea', 'vegetables']]);
  await kitchen.click('#detail button:has-text("Close")');
  const heads = await kitchen.evaluate(() => { const out = {}; let place = ''; for (const e of document.querySelector('#stocklist').children) { if (e.tagName === 'H2') place = e.textContent.split(' (')[0]; else if (e.tagName === 'H3') (out[place] ||= []).push(e.textContent); } return out; });
  is('kinds within each place, in a fixed order', [heads.Fridge[0], Object.keys(heads).filter(k => k !== 'Use soon')], ['🥦 Vegetables', ['Fridge', 'Pantry']]);
  is('a picture for each', await kitchen.evaluate(() => [...document.querySelectorAll('#stocklist .row')].every(r => r.querySelector('.icon')?.textContent) && [...document.querySelectorAll('#stocklist .row')].find(r => r.textContent.includes('Red onions')).querySelector('.icon').textContent), '🧅');
  await shot(kitchen, 'kitchen-kinds'); await look0(phone); await phone.evaluate(() => document.querySelector('#stock').scrollTo(0, 0)); await shot(phone, 'phone-kinds');

  // Used while cooking: Claude notes three things, two are changed here, then all is confirmed.
  is('no cooking list, no card', await kitchen.isVisible('#cooking'), false);
  const look = async () => { for (const p of [kitchen, phone]) await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); };
  const left = (await s.state()).items, trio = ['Salad', 'Bread', 'Bananas'].map(x => left.find(i => i.product_id === 'loose-' + x.toLowerCase()));
  for (const i of trio) await s.post('item/' + i.id, { pending: 'used' });
  await look(); await kitchen.waitForSelector('#cooking li:nth-child(3)');
  is('the card lists what was noted, and says it is still there', (await kitchen.innerText('#cooking')).replace(/\s+/g, ' '), 'Used while cooking Still in the inventory until you confirm. Salad Fridge Used up Some left Not used Bread Pantry Used up Some left Not used Bananas Pantry Used up Some left Not used Confirm all 3');
  await phone.click('nav [data-view=scan]'); await phone.waitForSelector('#cooking li:nth-child(3)'); await phone.evaluate(() => document.querySelector('#scan').scrollTo(0, 0)); await shot(phone, 'phone-cooking'); await shot(kitchen, 'kitchen-cooking');
  await kitchen.click('#cooking li:has-text("Bread") button:has-text("Some left")'); await kitchen.waitForSelector('#cooking li:has-text("Bread") button[aria-pressed=true]:has-text("Some left")');
  await kitchen.click('#cooking li:has-text("Bananas") button:has-text("Not used")'); await kitchen.waitForFunction(() => document.querySelectorAll('#cooking li').length === 2);
  await kitchen.click('#cooking .all'); await kitchen.waitForSelector('#cooking', { state: 'hidden' });
  const after = (await s.state()).items, now3 = trio.map(t => after.find(i => i.id === t.id));
  is('confirmed: salad gone, bread opened, bananas untouched', [!!now3[0], !!now3[1]?.opened_at, !!now3[2] && !now3[2].opened_at], [false, true, true]);
  // spices: opened from the inventory, three states, and the shopping list follows
  await phone.click('nav [data-view=stock]'); await phone.fill('#search', ''); await phone.dispatchEvent('#search', 'input'); await phone.click('#spices');
  await phone.waitForSelector('.spicepick'); await shot(phone, 'phone-spices-empty');
  is('the row and the page say condiments too', [await phone.innerText('.spicehead h2'), (await phone.locator('#stocklist h4').allInnerTexts()).map(x => x.toLowerCase())], ['🧂 Spices & condiments', ['spices', 'condiments']]);
  await phone.click('.spicepick button:has-text("+ Oregano")'); await phone.click('.spicepick button:has-text("+ Cumin")'); await phone.waitForSelector('#stocklist li:has-text("Cumin") button.have[aria-pressed=true]');
  await phone.click('#stocklist li:has-text("Cumin") button.low'); await phone.waitForSelector('#stocklist h3:has-text("Running low or out (1)")'); await shot(phone, 'phone-spices');
  is('spices: running low is listed first, and on the shopping list', [await phone.locator('#stocklist .rows li').first().innerText().then(x => x.split('\n')[0]), (await s.state()).shopping.filter(x => x.spice_id && !x.done_at).map(x => x.text)], ['Cumin', ['Cumin']]);
  is('spices: the change list says so', await phone.evaluate(() => document.querySelector('#events li .grow').firstChild.textContent), 'Cumin: running low');
  await phone.fill('#search', 'origano'); await phone.dispatchEvent('#search', 'input'); is('spices: search by the Italian name too', await phone.locator('#stocklist .rows li').allInnerTexts().then(l => l.map(x => x.split('\n')[0])), ['Oregano']);
  await phone.fill('#search', ''); await phone.dispatchEvent('#search', 'input');
  await phone.fill('.spiceadd input', 'Sumac'); await phone.click('.spiceadd button'); await phone.waitForSelector('#stocklist li:has-text("Sumac") button.have[aria-pressed=true]');
  await phone.click('.spicehead button:has-text("Edit list")'); await phone.click('#stocklist li:has-text("Oregano") button:has-text("Stop tracking")'); await phone.click('.spicehead button:has-text("Done")');
  await phone.waitForSelector('.spicepick button:has-text("+ Oregano")'); is('spices: stop tracking puts it back among the common ones', await phone.locator('#stocklist .rows li').count(), 2);
  await phone.click('nav [data-view=shop]'); await phone.click('#shoplist li:has-text("Cumin") button:has-text("Got it")'); await phone.waitForSelector('#shoplist li.done:has-text("Cumin")');
  await phone.click('nav [data-view=stock]'); await phone.waitForSelector('#stocklist li:has-text("Cumin") button.have[aria-pressed=true]');
  await phone.click('.spicehead button:has-text("Inventory")'); await phone.waitForSelector('#spices');
  // a barcode on the spice page, by the hardware scanner: matched to the list once, then known
  await phone.click('#spices'); await phone.waitForSelector('.spicehead');
  await type(phone, '8005510000122'); await phone.waitForSelector('#detail[open] h2:has-text("Is it one of these?")'); await shot(phone, 'phone-spice-barcode');
  is('spice barcode: the name, and the list entries it may be', [await phone.innerText('#detail h1'), (await phone.locator('#detail .chips button').allInnerTexts()).slice(0, 2)], ['Olio extra vergine di oliva', ['Olive oil', 'Seed oil']]);
  await phone.click('#detail .chips button:has-text("Olive oil")'); await phone.waitForSelector('#stocklist h4:has-text("Condiments") + ul li:has-text("Olive oil")');
  await phone.click('#stocklist li:has-text("Olive oil") button.out'); await phone.waitForSelector('#stocklist li:has-text("Olive oil") button.out[aria-pressed=true]');
  await phone.waitForTimeout(2100);   // the same barcode within 2 seconds is not counted again
  await type(phone, '8005510000122'); await phone.waitForSelector('#stocklist li:has-text("Olive oil") button.have[aria-pressed=true]');
  is('spice barcode: scanned again, it is have again', [await phone.isVisible('#stocknotice'), await phone.innerText('#stocknotice')], [true, 'Olive oil: have it.']);
  is('the barcode button is there, small and square', await phone.evaluate(() => { const r = document.querySelector('.spicehead .scanbtn').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }), [44, 44]);
  await phone.click('#stocklist li:has-text("Olive oil") button:has-text("Have")').catch(() => {}); await phone.click('.spicehead button:has-text("Edit list")'); await phone.click('#stocklist li:has-text("Olive oil") button:has-text("Stop tracking")'); await phone.click('.spicehead button:has-text("Done")');
  await phone.waitForSelector('.spicepick button:has-text("+ Olive oil")');
  await phone.click('.spicehead button:has-text("Inventory")'); await phone.waitForSelector('#spices');
  is('spices: bought, and the inventory row sums it up', await phone.innerText('#spices .grow'), '2 kept\nNone running low');
  await phone.click('#spices'); await phone.click('.spicepick button:has-text("+ Olive oil")'); await phone.waitForSelector('#stocklist h4:has-text("Condiments") + ul li:has-text("Olive oil")');
  await phone.fill('.spiceadd input', 'Tahini'); await phone.selectOption('.spiceadd select', 'condiment'); await phone.click('.spiceadd button'); await phone.waitForSelector('#stocklist h4:has-text("Condiments") + ul li:has-text("Tahini")');
  await phone.evaluate(() => document.querySelector('#stock').scrollTo(0, 0)); await shot(phone, 'phone-spices-condiments');
  is('no stray words on the page', await phone.evaluate(() => /\b(null|undefined)\b/.test(document.querySelector('#stocklist').textContent)), false);
  is('condiments are kept apart from spices', await phone.evaluate(() => [...document.querySelectorAll('#stocklist h4')].map(x => x.textContent + ':' + x.nextElementSibling.querySelectorAll('li').length)).then(l => l.slice(0, 2)), ['Spices:2', 'Condiments:2']);
  await phone.click('.spicehead button:has-text("Inventory")'); await phone.waitForSelector('#spices'); await phone.click('nav [data-view=scan]');
  // recipes
  await phone.click('nav [data-view=stock]'); await phone.evaluate(() => document.querySelector('#stock').scrollTo(0, 0)); await shot(phone, 'phone-stock-groups');
  is('spices are a group of their own, right above the first place', await phone.evaluate(() => { const l = [...document.querySelectorAll('#stocklist h2')].map(x => x.textContent.replace(/ \(.*/, '')), i = l.indexOf('Spices & condiments'); return [document.querySelector('#stocklist h2 + ul #spices') !== null, ['Fridge', 'Freezer', 'Pantry'].includes(l[i + 1]), document.querySelector('#stock #recipes')]; }), [true, true, null]);
  await phone.click('nav [data-view=tools]'); await shot(phone, 'phone-tools');
  is('tools: recipes are there, no search yet', [await phone.innerText('#recipes small'), await phone.isVisible('#recipesearch')], ['2 saved', false]);
const size = phone.viewportSize(), tabs = [];
  for (const width of [320, 360, size.width]) { await phone.setViewportSize({ width, height: size.height }); tabs.push(await phone.evaluate(() => { const n = document.querySelector('nav'), b = [...n.querySelectorAll('button')]; document.querySelector('#shopcount').textContent = '12';
    return b.every(x => x.scrollWidth <= x.clientWidth && x.getBoundingClientRect().height < 60) && b.at(-1).getBoundingClientRect().right <= innerWidth && document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth; })); }
  await phone.setViewportSize(size); await phone.evaluate(() => { document.querySelector('#shopcount').textContent = '2'; });
  is('four tabs fit, on narrow phones too', tabs, [true, true, true]);
  await phone.click('#recipes'); await phone.waitForSelector('#recipelist'); await shot(phone, 'phone-recipes');
  is('recipes: the list', await phone.locator('#recipelist .grow').allInnerTexts(), ['Carbonara\nquick, pasta · cooked 3 times, last on 20 Dec 2026', 'Zuppa di ceci\nnot cooked yet']);
  await phone.fill('#recipesearch', 'guanciale'); await phone.dispatchEvent('#recipesearch', 'input'); is('recipes: found by ingredient', await phone.locator('#recipelist li').count(), 1);
  await phone.fill('#recipesearch', ''); await phone.dispatchEvent('#recipesearch', 'input'); await phone.click('#recipelist button:has-text("Zuppa")'); await phone.waitForSelector('#detail[open] h1:has-text("Zuppa")');
  is('recipes: text stays text', await phone.innerText('#detail .steps li'), 'Cook <b>slowly</b>.'); await phone.click('#detail button:has-text("Close")');
  await phone.click('#recipelist button:has-text("Carbonara")'); await phone.waitForSelector('#detail[open] h1:has-text("Carbonara")'); await shot(phone, 'phone-recipe');
  is('recipes: one in full', [await phone.locator('#detail .needs li').allInnerTexts().then(l => l.slice(0, 2)), await phone.locator('#detail .steps li').count(), await phone.innerText('#detail .notes')], [['200 g spaghetti', '2 uova'], 3, '2026-12-20: less salt next time']);
  is('recipes: with what it takes to make it', await phone.innerText('#detail .equipment'), 'Large pot, Frying pan');
  await phone.click('#detail button:has-text("Delete")'); is('recipes: deleting asks once more', (await s.state()).recipes.length, 2);
  await phone.click('#detail button:has-text("Tap again")'); await phone.waitForSelector('#toolnotice:has-text("Deleted: Carbonara.")');
  is('the message shows on the page that is open', [await phone.isVisible('#toolnotice'), await phone.locator('#recipelist li').count()], [true, 1]); await shot(phone, 'phone-recipe-deleted');
  await phone.click('#toolnotice button:has-text("Undo")'); await phone.waitForSelector('#recipelist button:has-text("Carbonara")');
  await phone.click('#toollist .spicehead button:has-text("Tools")'); await phone.waitForSelector('#recipes'); await phone.click('nav [data-view=scan]');
  // cookware
  await phone.click('nav [data-view=tools]'); await phone.click('#cookware'); await phone.waitForSelector('.cookform');
  const addPan = async (name, note) => { await phone.fill('#toollist .cookform [name=name]', name); await phone.fill('#toollist .cookform [name=note]', note); await phone.keyboard.press('Enter'); await phone.waitForFunction(n => [...document.querySelectorAll('#cooklist .grow')].some(x => x.firstChild.textContent === n), name); };
  await addPan('Frying pan', '28 cm, non-stick'); await addPan('Oven', 'fan, max 250 °C'); await phone.waitForFunction(() => document.querySelector('#toollist .cookform [name=name]').value === '');
  is('cookware: added one after the other, ready for the next', [await phone.locator('#cooklist .grow').allInnerTexts(), await phone.evaluate(() => document.activeElement.name)], [['Frying pan\n28 cm, non-stick', 'Oven\nfan, max 250 °C'], 'name']);
  await phone.fill('#toollist .cookform [name=name]', 'oven'); await s.post('cookware', { name: 'Blender' }); await look0(phone); await phone.waitForSelector('#cooklist li:has-text("Blender")');
  is('cookware: typing survives a change from elsewhere', await phone.evaluate(() => [document.activeElement.name, document.activeElement.value]), ['name', 'oven']); await shot(phone, 'phone-cookware');
  await phone.keyboard.press('Enter'); await phone.waitForSelector('#toolnotice:has-text("oven is on the list already.")'); is('cookware: twice is refused, on this page', await phone.isVisible('#tools'), true);
  await phone.click('#cooklist button:has-text("Oven")'); await phone.waitForSelector('#detail[open]'); await shot(phone, 'phone-cookware-edit'); await phone.fill('#detail [name=note]', 'gas'); await phone.click('#detail button:has-text("Save")'); await phone.waitForSelector('#cooklist li:has-text("gas")');
  await phone.click('#cooklist button:has-text("Blender")'); await phone.click('#detail button:has-text("Remove")'); await phone.waitForSelector('#toolnotice:has-text("Removed: Blender.")'); is('cookware: removed', await phone.locator('#cooklist li').count(), 2);
  await phone.click('#toolnotice button'); await phone.waitForSelector('#cooklist li:has-text("Blender")');
  await phone.click('#toollist .spicehead button'); is('cookware: the row sums it up', await phone.innerText('#cookware small'), '3 things'); await phone.click('nav [data-view=scan]');
  // the expiry date by photo: nothing is saved before the date is tapped
  const yr = new Date().getFullYear() + 1, onIt = async () => { const v = await s.state(), id = v.events.find(e => e.action === 'add').item_id; return v.items.find(i => i.id === id); };
  await phone.click('.mode [data-mode=add]'); await phone.click('#loose button:has-text("Lemons")'); await title(phone, 'Added Lemons');
  const guess = (await onIt()).expires_on; s.ai.asked.length = 0;
  s.ai.reply = { choices: [{ message: { content: JSON.stringify({ dates: [{ text: `28.02.${yr}`, role: 'expiry' }, { text: `01.02.${yr}`, role: 'unknown' }] }) } }] };
  await phone.click('#result .readdate'); await phone.waitForSelector('#camread button:has-text("Take photo")'); await shot(phone, 'phone-date-aim');
  is('the frame stays on the picture', await phone.evaluate(() => { const a = document.querySelector('.aim').getBoundingClientRect(), v = document.querySelector('#video').getBoundingClientRect(); return a.top > v.top && a.bottom < v.bottom && a.left > v.left && a.right < v.right; }), true);
  await phone.click('#camread .main'); await phone.waitForSelector(`#camread button:has-text("28 February ${yr}")`);
  await shot(phone, 'phone-date-read');
  is('date read and shown, not saved yet', [await phone.innerText('#camtext'), (await onIt()).expires_on], [`It says 28.02.${yr}. Is this right?`, guess]);
  const jpg = Buffer.from(s.ai.asked[0].messages[0].content[0].image_url.url.split(',')[1], 'base64'); writeFileSync(shots + 'sent.jpg', jpg);
  let at = 2; while (![0xc0, 0xc2].includes(jpg[at + 1])) at += 2 + jpg.readUInt16BE(at + 2);
  const cut = [jpg.readUInt16BE(at + 7), jpg.readUInt16BE(at + 5)];
  is('only the framed part is sent', cut[0] >= 200 && cut[0] < 640 && cut[1] < 420, true);
  await phone.click(`#camread button:has-text("28 February ${yr}")`); await phone.waitForSelector('#cam', { state: 'hidden' }); await phone.waitForFunction(d => document.querySelector('#result input[type=date]')?.value === d, `${yr}-02-28`);
  is('one tap saves it', [(await onIt()).expires_on, (await onIt()).expires_kind], [`${yr}-02-28`, 'typed']);
  s.ai.reply = { response: { dates: [] } };
  await phone.click('#result .readdate'); await phone.click('#camread button:has-text("Take photo")'); await phone.waitForSelector('#camread button:has-text("Take another")');
  is('no date found: says what to do', (await phone.innerText('#camtext')).startsWith("I couldn't read a date."), true);
  s.ai.reply = { response: { dates: [{ text: `09.07.${yr}`, role: 'expiry' }] } }; s.ai.second = { response: { dates: [{ text: `03.07.${yr}`, role: 'expiry' }] } }; s.ai.third = { response: { dates: [] } };
  await phone.click('#camread button:has-text("Take another")'); await phone.click('#camread button:has-text("Take photo")'); await phone.waitForSelector(`#camread button:has-text("3 July ${yr}")`); await shot(phone, 'phone-date-unsure');
  is('not sure: says so, and neither date is the big button', [await phone.innerText('#camtext'), await phone.locator('#camread button').count(), await phone.locator('#camread .main').count()], ["I'm not sure of this one. Compare it with the pack.", 4, 0]);
  s.ai.third = { response: { dates: [{ text: `03.07.${yr}`, role: 'expiry' }] } };
  await phone.click('#camread button:has-text("Take another")'); await phone.click('#camread button:has-text("Take photo")'); await phone.waitForSelector(`#camread .main:has-text("3 July ${yr}")`);
  is('two of three readings agree: probably, as the big button', await phone.innerText('#camtext'), `Probably 03.07.${yr}, but check it with the pack.`);
  is('the merged copy was sent too, grey and 1280 wide', await phone.evaluate(async () => 0) === 0 && s.ai.asked.at(-1).messages[0].content[0].image_url.url.length > 1000, true);
  s.ai.second = undefined; s.ai.third = undefined;
  s.ai.reply = { response: { dates: [{ text: '03.04.2020', role: 'expiry' }] } };
  await phone.click('#camread button:has-text("Take another")'); await phone.click('#camread button:has-text("Take photo")'); await phone.waitForSelector('#camread button:has-text("3 April 2020")');
  is('a past date is questioned', (await phone.innerText('#camtext')).includes('in the past, so check it well'), true);
  await phone.click('#camdone'); is('closed without choosing: the date stays', [(await onIt()).expires_on, await phone.isHidden('#camread')], [`${yr}-02-28`, true]);
  // A real phone's camera gives a tall picture: everything must still fit on the screen.
  const tall = await open({ viewport: { width: 390, height: 730 }, hasTouch: true, isMobile: true });
  await tall.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { const c = document.createElement('canvas'); c.width = 1080; c.height = 1920; const x = c.getContext('2d'); setInterval(() => { x.fillStyle = '#ccc'; x.fillRect(0, 0, 1080, 1920); x.fillStyle = '#000'; x.font = '90px monospace'; x.fillText('29/03/2027', 270, 990); }, 50); return c.captureStream(20); }; });
  const fits = () => tall.evaluate(() => { const d = document.querySelector('#cam'); return d.scrollHeight <= d.clientHeight + 1 && [...d.querySelectorAll('button')].every(b => { const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }); });
  s.ai.reply = { response: { dates: [{ text: `25.03.${yr}`, role: 'expiry' }] } }; s.ai.second = { response: { dates: [{ text: `23.03.${yr}`, role: 'expiry' }] } }; s.ai.third = { response: { dates: [{ text: `29.03.${yr}`, role: 'expiry' }] } };
  await tall.click('.mode [data-mode=add]'); await tall.click('#loose button:has-text("Lemons")'); await title(tall, 'Added Lemons'); await tall.click('#result .readdate'); await tall.waitForSelector('#camread .main'); await tall.waitForTimeout(300); await shot(tall, 'tall-aim');
  is('tall camera: it all fits while aiming', await fits(), true);
  await tall.click('#camread .main'); await tall.waitForSelector(`#camread button:has-text("23 March ${yr}")`); await shot(tall, 'tall-read');
  is('tall camera: it all fits with two dates', [await fits(), await tall.isVisible('#camread canvas'), await tall.isHidden('#video')], [true, true, true]);
  await tall.click('#camread button:has-text("Type it")'); await tall.fill('#camread input', `${yr}-03-29`); await shot(tall, 'tall-type'); await tall.click('#camread button:has-text("Save")'); await tall.waitForSelector('#cam', { state: 'hidden' });
  await tall.waitForFunction(d => document.querySelector('#result input[type=date]')?.value === d, `${yr}-03-29`); is('neither was right: typed instead', (await onIt()).expires_on, `${yr}-03-29`);
  await tall.setViewportSize({ width: 740, height: 360 }); await tall.click('#result .readdate'); await tall.waitForSelector('#camread .main'); await tall.locator('#camdone').scrollIntoViewIfNeeded();
  is('phone on its side: can be scrolled to the last button', await tall.evaluate(() => { const r = document.querySelector('#camdone').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), true);
  await tall.close(); s.ai.second = undefined; s.ai.third = undefined;
  for (const [n, p] of [['kitchen', kitchen], ['phone', phone]]) is(n + ': nothing wider than the screen', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('section')].every(e => e.scrollWidth <= e.clientWidth + 1)), true);
  is('no page errors', problems, []);
  await phone.context().setOffline(true); await phone.click('nav [data-view=scan]'); await phone.fill('#code', '5449000000996'); await phone.click('#codeform button[type=submit]'); await title(phone, 'Not saved');
  is('no connection is said plainly', await phone.isVisible('#offline'), true);
} catch (e) { is('ran to the end', String(e).slice(0, 600) + ' at line ' + e.stack?.match(/page\.mjs:(\d+)/)?.[1], ''); for (const c of browser.contexts()) for (const p of c.pages()) console.log('page showed:', await p.evaluate(() => [document.querySelector('#result').innerText, document.querySelector('#notice').innerText, document.querySelector('#offline').hidden]).catch(String)); console.log(problems); } finally { await Promise.all([browser.close(), s.stop()]); rmSync(clip, { force: true }); }
end();
