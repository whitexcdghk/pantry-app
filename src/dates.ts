// What a printed expiry date means. The AI only copies what is printed; the meaning is decided here, by fixed rules:
// day before month as in Italy, and a month without a day lasts until its last day.
export interface Reading { on: string; text: string }

const MONTHS: [RegExp, number][] = [[/^(jan|ian|gen|ene)/, 1], [/^(feb|fev)/, 2], [/^(mar|mrz)/, 3], [/^(apr|avr|abr)/, 4], [/^(may|mag|mai)/, 5], [/^(jun|giu|juin)/, 6],
  [/^(jul|lug|juil)/, 7], [/^(aug|ago|aou)/, 8], [/^(sep|set)/, 9], [/^(oct|ott|okt|out)/, 10], [/^nov/, 11], [/^(dec|dic|dez)/, 12]];
const pad = (n: number) => String(n).padStart(2, '0');
const last = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

// All possible dates for one printed text, the most likely first. Empty when it is not a date.
export function meanings(printed: string, today: string): string[] {
  // Without a batch number (L6034) or a time (14:32) that was read along with it.
  const s = printed.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/(^|[^a-z])l(otto|ot)?[.: ]*\d\w*/g, '$1 ').replace(/(^|[^\d:])\d\d:\d\d(:\d\d)?(?![\d:])/g, '$1 '), thisYear = Number(today.slice(0, 4));
  const parts = s.match(/\d+|[a-z]{3,}/g) || [], out: string[] = [];
  const year = (t: string) => t.length === 4 ? Number(t) : t.length === 2 ? 2000 + Number(t) : NaN;
  const add = (y: number, m: number, d: number | null) => {
    if (!(y >= thisYear - 10 && y <= thisYear + 15 && m >= 1 && m <= 12)) return;
    const day = d ?? last(y, m);
    if (day < 1 || day > last(y, m)) return;
    const on = `${y}-${pad(m)}-${pad(day)}`;
    if (!out.includes(on)) out.push(on);
  };
  // Without a year: the next such day, unless it was only just missed.
  const next = (m: number, d: number) => { for (const y of [thisYear, thisYear + 1]) if (Date.UTC(y, m - 1, d) > Date.parse(today) - 60 * 86400_000) return add(y, m, d); };

  let month = 0, at = -1;
  parts.forEach((p, i) => { const m = MONTHS.find(([re]) => re.test(p)); if (m && at < 0) { month = m[1]; at = i; } });
  const nums = parts.filter(p => /^\d+$/.test(p));
  if (month) {
    const before = parts.slice(0, at).filter(p => /^\d+$/.test(p)), after = parts.slice(at + 1).filter(p => /^\d+$/.test(p));
    if (before.length && after.length) {
      const b = before[before.length - 1], a = after[0];
      if (b.length === 4) add(year(b), month, Number(a));                      // 2027 OCT 29
      else { add(year(a), month, Number(b)); if (a.length === 2) add(year(b), month, Number(a)); }
    } else if (after.length >= 2) add(year(after[1]), month, Number(after[0])); // OCT 29 2027
    else if (after.length === 1) { const a = after[0]; if (a.length === 6) add(year(a.slice(2)), month, Number(a.slice(0, 2))); else { if (a.length === 4 || Number(a) > 12) add(year(a), month, null); if (a.length <= 2) next(month, Number(a)); } }
    else if (before.length) { if (before[before.length - 1].length === 4) add(year(before[before.length - 1]), month, null); else next(month, Number(before[before.length - 1])); }
    return out;
  }
  // Printed without separators: 28122026, 20261228, 281226.
  const only = nums.length === 1 ? nums[0] : '';
  const three = only.length === 8 ? (Number(only.slice(0, 4)) >= 2000 && Number(only.slice(0, 4)) < 2100 && Number(only.slice(4, 6)) <= 12 ? [only.slice(0, 4), only.slice(4, 6), only.slice(6)] : [only.slice(0, 2), only.slice(2, 4), only.slice(4)])
    : only.length === 6 ? (/^20[2-4]\d(0[1-9]|1[0-2])$/.test(only) ? [only.slice(0, 4), only.slice(4)] : [only.slice(0, 2), only.slice(2, 4), only.slice(4)]) : only ? [] : nums;
  if (three.length >= 3) {
    const [a, b, c] = three, [x, y, z] = [a, b, c].map(Number);
    if (a.length === 4) { add(x, y, z); return out; }
    if (b.length === 4 || a.length > 2 || b.length > 2) return out;
    add(year(c), y, x);                                   // 28/12/2026, 28.12.26
    if (c.length === 2) add(2000 + x, y, z);              // 26.12.28 on some imported packs
    if (!out.length) add(year(c), x, y);                  // 12/28/2026, American: only if day first is impossible
  } else if (three.length === 2) {
    const [a, b] = three, [x, y] = [a, b].map(Number);
    if (a.length === 4) add(x, y, null);
    else if (b.length === 4) add(y, x, null);
    else if (y > 12) add(2000 + y, x, null);              // 03/27: March 2027
    else if (a.length <= 2 && b.length <= 2) { next(y, x); if (y >= thisYear % 100) add(2000 + y, x, null); }
  }
  return out;
}

// The readings to offer, best first: what the pack calls the expiry date, otherwise the latest date on it.
export function choose(found: { text: string; role: string }[], today: string): Reading[] {
  const usable = found.filter(f => f.role !== 'production').map(f => ({ ...f, all: meanings(f.text, today) })).filter(f => f.all.length);
  usable.sort((a, b) => Number(b.role === 'expiry') - Number(a.role === 'expiry') || (a.all[0] < b.all[0] ? 1 : -1));
  // A meaning in the past, or many years ahead, gives way to another meaning of the same text.
  const soon = today.slice(0, 4), odd = (on: string) => Date.parse(on) < Date.parse(today) - 60 * 86400_000 || Number(on.slice(0, 4)) > Number(soon) + 6;
  const out: Reading[] = [];
  for (const f of usable) for (const on of [...f.all.filter(x => !odd(x)), ...f.all.filter(odd)]) if (!out.some(r => r.on === on)) out.push({ on, text: f.text });
  return out.slice(0, 3);
}
