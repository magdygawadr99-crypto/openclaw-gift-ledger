// Gift Ledger core: plain functions over a JSON-able ledger object.
// No OpenClaw imports here, so the logic can be unit tested on its own.
//
// Money is kept in whole cents. Dates are "YYYY-MM-DD" strings in local time.

export const STATUSES = ['idea', 'ordered', 'bought', 'arrived', 'wrapped', 'given', 'returned'];
const HAVE = new Set(['bought', 'arrived', 'wrapped', 'given']); // the gift is physically in hand
const COUNTS = new Set(['ordered', 'bought', 'arrived', 'wrapped', 'given']); // money spent, gift sorted

export class LedgerError extends Error {}

export function emptyLedger() {
  return { version: 1, currency: 'USD', event: { name: 'Christmas', date: null }, shippingDays: 5, people: [], gifts: [] };
}

// ---------- small helpers ----------

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isDate(s) {
  if (typeof s !== 'string' || !DATE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

export function localToday(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

const dayNumber = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
};
export const daysBetween = (from, to) => dayNumber(to) - dayNumber(from);

export function addDays(s, n) {
  const t = new Date((dayNumber(s) + n) * 86400000);
  return t.toISOString().slice(0, 10);
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * Turn what the user said into YYYY-MM-DD, so a small model never has to do
 * calendar maths: "2026-12-20", "today", "tomorrow", "Sunday", "next Friday",
 * "in 3 days", "in a week", "Dec 20", "20 December". Throws LedgerError otherwise.
 */
export function resolveDate(input, today) {
  const raw = String(input ?? '').trim();
  if (isDate(raw)) return raw;
  const s = raw.toLowerCase().replace(/[,.]/g, ' ').replace(/\b(on|by|this|the|coming)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (s === 'today') return today;
  if (s === 'tomorrow') return addDays(today, 1);
  if (s === 'day after tomorrow') return addDays(today, 2);
  let m = s.match(/^(?:in )?(\d{1,2}) days?$/);
  if (m) return addDays(today, Number(m[1]));
  if (/^(?:in )?(?:a|one) week$|^next week$/.test(s)) return addDays(today, 7);
  m = s.match(/^(?:next )?([a-z]+)$/);
  if (m) {
    const w = WEEKDAYS.findIndex((d) => d.startsWith(m[1]) && m[1].length >= 3);
    if (w >= 0) {
      const now = new Date(dayNumber(today) * 86400000).getUTCDay();
      return addDays(today, ((w - now + 7) % 7) || 7);
    }
  }
  m = s.match(/^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/) || s.match(/^(\d{1,2})(?:st|nd|rd|th)? (?:of )?([a-z]+)(?: (\d{4}))?$/);
  if (m) {
    const [monthWord, day] = /^\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
    const month = MONTHS.findIndex((x) => monthWord.startsWith(x));
    if (month >= 0) {
      let year = m[3] ? Number(m[3]) : Number(today.slice(0, 4));
      const p = (n) => String(n).padStart(2, '0');
      let iso = `${year}-${p(month + 1)}-${p(Number(day))}`;
      if (!m[3] && isDate(iso) && daysBetween(today, iso) < -60) iso = `${++year}-${p(month + 1)}-${p(Number(day))}`;
      if (isDate(iso)) return iso;
    }
  }
  throw new LedgerError(`I couldn't read "${raw}" as a date. Use YYYY-MM-DD, or words like "Sunday", "tomorrow", "in 3 days" or "Dec 20".`);
}

export function prettyDay(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export function prettyDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export function toCents(amount) {
  if (amount === undefined || amount === null || amount === '') return null;
  const n = typeof amount === 'string' ? Number(amount.replace(/[^0-9.]/g, '')) : amount;
  if (!Number.isFinite(n) || n < 0 || n > 1e7) throw new LedgerError(`"${amount}" is not a price I can use. Give a number like 25 or 24.99.`);
  return Math.round(n * 100);
}

export function money(cents, currency = 'USD') {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const clean = (s, max = 120) => String(s ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

let counter = 0;
const newId = (prefix) => `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`;

// ---------- lookups ----------

export function findPerson(ledger, name, { required = true } = {}) {
  const q = norm(name);
  if (!q) throw new LedgerError('Say who the gift is for.');
  const exact = ledger.people.filter((p) => norm(p.name) === q);
  if (exact.length === 1) return exact[0];
  const near = ledger.people.filter((p) => norm(p.name).startsWith(q) || q.startsWith(norm(p.name)) || norm(p.name).split(' ').includes(q));
  if (near.length === 1) return near[0];
  if (!required) return null;
  const names = ledger.people.map((p) => p.name).join(', ') || 'nobody yet';
  if (near.length > 1) throw new LedgerError(`"${name}" could be ${near.map((p) => p.name).join(' or ')}. Which one?`);
  throw new LedgerError(`"${name}" isn't on the list (${names}). Add them first with gift_person_add.`);
}

/**
 * The person a gift is for. Someone not on the list yet is added (with no
 * budget), so "Sara wants a kettle" works in one step. A name that could be
 * two people still asks which one.
 */
export function findOrAddPerson(ledger, name) {
  const q = norm(name);
  if (!q) throw new LedgerError('Say who the gift is for.');
  const near = ledger.people.filter((p) => norm(p.name) === q || norm(p.name).startsWith(q) || q.startsWith(norm(p.name)) || norm(p.name).split(' ').includes(q));
  if (near.length) return { person: findPerson(ledger, name), added: false };
  if (ledger.people.length >= 100) throw new LedgerError('The list already has 100 people.');
  const person = { id: newId('p'), name: clean(name, 40), budget: null, notes: '' };
  ledger.people.push(person);
  return { person, added: true };
}

function itemScore(item, query) {
  const a = norm(item);
  const b = norm(query);
  if (!a || !b) return 0;
  if (a === b) return 3;
  if (a.includes(b) || b.includes(a)) return 2;
  const ta = new Set(a.split(' '));
  const tb = b.split(' ');
  const shared = tb.filter((t) => t.length > 2 && ta.has(t)).length;
  return shared / Math.max(tb.length, 1) >= 0.5 ? 1 : 0;
}

export function findGift(ledger, person, item, { statuses } = {}) {
  const pool = ledger.gifts.filter((g) => g.personId === person.id && (!statuses || statuses.includes(g.status)));
  let best = 0;
  let hits = [];
  for (const g of pool) {
    const s = itemScore(g.item, item);
    if (s > best) {
      best = s;
      hits = [g];
    } else if (s === best && s > 0) hits.push(g);
  }
  if (best === 0) return null;
  if (hits.length > 1) throw new LedgerError(`More than one of ${person.name}'s gifts matches "${item}": ${hits.map((g) => g.item).join(', ')}. Which one?`);
  return hits[0];
}

// ---------- changes ----------

export function updateSettings(ledger, { eventName, eventDate, shippingDays, currency }, today = localToday()) {
  const changed = [];
  if (eventName) {
    ledger.event.name = clean(eventName, 40);
    changed.push(`event: ${ledger.event.name}`);
  }
  if (eventDate) {
    ledger.event.date = resolveDate(eventDate, today);
    changed.push(`date: ${prettyDate(ledger.event.date)}`);
  }
  if (shippingDays !== undefined && shippingDays !== null) {
    if (!Number.isInteger(shippingDays) || shippingDays < 0 || shippingDays > 60) throw new LedgerError('Shipping days should be a whole number from 0 to 60.');
    ledger.shippingDays = shippingDays;
    changed.push(`online orders need ${shippingDays} day${shippingDays === 1 ? '' : 's'}`);
  }
  if (currency) {
    const code = String(currency).toUpperCase();
    try {
      new Intl.NumberFormat('en-US', { style: 'currency', currency: code });
    } catch {
      throw new LedgerError(`"${currency}" isn't a currency code. Use three letters like USD, EUR or GBP.`);
    }
    ledger.currency = code;
    changed.push(`currency: ${code}`);
  }
  if (!changed.length) throw new LedgerError('Nothing to change. Give an event name, event date, shipping days or currency.');
  // Say who is on the list, so the agent can't claim budgets it never saved.
  const people = ledger.people.length
    ? `People on the list: ${ledger.people.map((p) => p.name + (p.budget !== null ? ` (budget ${money(p.budget, ledger.currency)})` : '')).join(', ')}.`
    : 'People on the list: none yet. People and budgets are saved with gift_person_add.';
  return `Settings saved (${changed.join(', ')}).\n${people}`;
}

export function addPerson(ledger, { name, budget, notes }) {
  const n = clean(name, 40);
  if (!n) throw new LedgerError('Give the person a name.');
  const cents = toCents(budget);
  const existing = findPerson(ledger, n, { required: false });
  if (existing && norm(existing.name) === norm(n)) {
    if (cents !== null) existing.budget = cents;
    if (notes) existing.notes = clean(notes, 200);
    return `Updated ${existing.name}${cents !== null ? `: budget ${money(cents, ledger.currency)}` : ''}${notes ? `, notes: ${existing.notes}` : ''}.`;
  }
  if (ledger.people.length >= 100) throw new LedgerError('The list already has 100 people.');
  const person = { id: newId('p'), name: n, budget: cents, notes: notes ? clean(notes, 200) : '' };
  ledger.people.push(person);
  return `Added ${n}${cents !== null ? ` with a budget of ${money(cents, ledger.currency)}` : ' (no budget yet)'}.`;
}

export function addIdea(ledger, { person, idea, price, link, note }) {
  const { person: p, added } = findOrAddPerson(ledger, person);
  const item = clean(idea, 100);
  if (!item) throw new LedgerError('What is the gift idea?');
  const dup = findGift(ledger, p, item);
  if (dup && itemScore(dup.item, item) >= 2) return `${p.name} already has "${dup.item}" (${dup.status}). Nothing added.`;
  const cents = toCents(price) || null; // a price of 0 means "not given" (small models send 0 for unknown)
  ledger.gifts.push({ id: newId('g'), personId: p.id, item, status: 'idea', price: cents, store: '', link: clean(link, 300), arrives: null, note: clean(note, 200), addedAt: Date.now() });
  const lines = [`Saved idea for ${p.name}: ${item}${cents !== null ? ` (about ${money(cents, ledger.currency)})` : ''}.`];
  if (added) lines.push(`New person: ${p.name} wasn't on the list, so I added them (no budget yet).`);
  const l = left(ledger, p);
  if (l !== null && cents && cents > l) lines.push(`Budget: that's ${money(cents - l, ledger.currency)} more than the ${money(l, ledger.currency)} left for ${p.name}.`);
  return lines.join('\n');
}

export function recordPurchase(ledger, { person, item, price, store, arrives: said }, today = localToday()) {
  const { person: p, added } = findOrAddPerson(ledger, person);
  const name = clean(item, 100);
  if (!name) throw new LedgerError('What did you buy?');
  const cents = toCents(price) || null; // a price of 0 means "not given" (small models send 0 for unknown)
  const arrives = said ? resolveDate(said, today) : null;
  const status = arrives ? 'ordered' : 'bought';
  let g = findGift(ledger, p, name, { statuses: ['idea'] });
  const fromIdea = Boolean(g);
  if (!g) {
    g = { id: newId('g'), personId: p.id, item: name, status, price: null, store: '', link: '', arrives: null, note: '', addedAt: Date.now() };
    ledger.gifts.push(g);
  }
  g.status = status;
  if (cents !== null) g.price = cents;
  if (store) g.store = clean(store, 60);
  g.arrives = arrives || null;
  let first = `${status === 'ordered' ? 'Ordered' : 'Bought'}: ${g.item} for ${p.name}`;
  if (g.price !== null) first += `, ${money(g.price, ledger.currency)}`;
  if (g.store) first += `, from ${g.store}`;
  if (arrives) first += `, arriving ${prettyDay(arrives)}`;
  first += fromIdea ? ' (was on the ideas list).' : '.';
  const lines = [first];
  if (added) lines.push(`New person: ${p.name} wasn't on the list, so I added them (no budget yet).`);
  const ev = eventDate(ledger, today);
  if (arrives && arrives > ev) lines.push(`Late delivery: it arrives ${plural(daysBetween(ev, arrives), 'day')} after ${ledger.event.name} (${prettyDay(ev)}).`);
  const after = left(ledger, p);
  if (after !== null) lines.push(after < 0 ? `Over budget: ${p.name} is now ${money(-after, ledger.currency)} over (${money(spentOn(ledger, p), ledger.currency)} of ${money(p.budget, ledger.currency)}).` : `Budget: ${money(after, ledger.currency)} left for ${p.name}.`);
  return lines.join('\n');
}

export function setStatus(ledger, { person, item, status }) {
  if (!STATUSES.includes(status) || status === 'idea') throw new LedgerError(`Status must be one of: ${STATUSES.filter((s) => s !== 'idea').join(', ')}.`);
  const p = findPerson(ledger, person);
  const g = findGift(ledger, p, item);
  if (!g) throw new LedgerError(`I can't find "${item}" for ${p.name}. Their gifts: ${listFor(ledger, p) || 'none yet'}.`);
  g.status = status;
  return `${g.item} for ${p.name} is now ${status}.`;
}

export function removeEntry(ledger, { person, item }) {
  const p = findPerson(ledger, person);
  if (!item) {
    const n = ledger.gifts.filter((g) => g.personId === p.id).length;
    ledger.people = ledger.people.filter((x) => x.id !== p.id);
    ledger.gifts = ledger.gifts.filter((g) => g.personId !== p.id);
    return `Removed ${p.name}${n ? ` and their ${n} gift${n === 1 ? '' : 's'}` : ''}.`;
  }
  const g = findGift(ledger, p, item);
  if (!g) throw new LedgerError(`I can't find "${item}" for ${p.name}.`);
  ledger.gifts = ledger.gifts.filter((x) => x.id !== g.id);
  return `Removed ${g.item} from ${p.name}'s list.`;
}

// ---------- reading ----------

export function eventDate(ledger, today) {
  if (ledger.event.date) return ledger.event.date;
  return today ? `${today.slice(0, 4)}-12-25` : null;
}

export function spentOn(ledger, p) {
  return ledger.gifts.filter((g) => g.personId === p.id && COUNTS.has(g.status)).reduce((a, g) => a + (g.price || 0), 0);
}

function left(ledger, p) {
  return p.budget === null || p.budget === undefined ? null : p.budget - spentOn(ledger, p);
}

function listFor(ledger, p) {
  return ledger.gifts.filter((g) => g.personId === p.id).map((g) => `${g.item} (${g.status})`).join(', ');
}

export function overview(ledger, today) {
  const cur = ledger.currency;
  const ev = eventDate(ledger, today);
  const lines = [`${ledger.event.name}: ${prettyDate(ev)} (${plural(daysBetween(today, ev), 'day')} away). Online orders need ${plural(ledger.shippingDays, 'day')}.`];
  let budget = 0;
  let spent = 0;
  const people = ledger.people.map((p) => {
    const s = spentOn(ledger, p);
    spent += s;
    budget += p.budget || 0;
    const gifts = ledger.gifts.filter((g) => g.personId === p.id && g.status !== 'returned');
    const b = p.budget === null || p.budget === undefined ? 'no budget' : `${money(s, cur)} of ${money(p.budget, cur)}`;
    const g = gifts.length ? gifts.map((x) => `${x.item} [${x.status}${x.price !== null ? ` ${money(x.price, cur)}` : ''}${x.arrives && x.status === 'ordered' ? `, arrives ${prettyDate(x.arrives)}` : ''}]`).join('; ') : 'nothing yet';
    lines.push(`- ${p.name} (${b}): ${g}${p.notes ? ` | notes: ${p.notes}` : ''}`);
    return { name: p.name, budget: p.budget, spent: s, gifts: gifts.map((x) => ({ item: x.item, status: x.status, price: x.price, arrives: x.arrives })) };
  });
  if (!people.length) lines.push('- Nobody on the list yet.');
  lines.push(`Total: ${money(spent, cur)} spent of ${money(budget, cur)} budgeted.`);
  return { text: lines.join('\n'), people, spent, budget };
}

/**
 * What needs doing, most urgent first. This is what the morning check-in sends.
 * Returns { text, items: [{ kind, person, title, action }], next, ... }.
 * `text` is a finished message, written to be sent as is.
 */
// A gift that counts and won't miss the day.
function onTime(g, ev) {
  return COUNTS.has(g.status) && !(g.status === 'ordered' && g.arrives && g.arrives > ev);
}

export function digest(ledger, today) {
  const cur = ledger.currency;
  const ev = eventDate(ledger, today);
  const toEvent = daysBetween(today, ev);
  const orderBy = addDays(ev, -ledger.shippingDays);
  const toOrderBy = daysBetween(today, orderBy);
  const items = [];
  const add = (kind, person, title, action, next) => items.push({ kind, person, title, action, next });
  const ideasOf = (gifts) => {
    const ideas = gifts.filter((g) => g.status === 'idea');
    return ideas.length ? `Saved ideas: ${ideas.map((g) => g.item + (g.price !== null ? ` (~${money(g.price, cur)})` : '')).join(', ')}.` : 'No ideas saved yet.';
  };

  for (const p of ledger.people) {
    const gifts = ledger.gifts.filter((g) => g.personId === p.id);
    const sorted = gifts.filter((g) => onTime(g, ev));
    const hasLate = gifts.some((g) => g.status === 'ordered' && g.arrives && g.arrives > ev);

    for (const g of gifts.filter((x) => x.status === 'ordered')) {
      if (!g.arrives) add('check', p.name, `${cap(g.item)} for ${p.name} has no delivery date.`, 'Check the order confirmation.', `Check when ${p.name}'s ${g.item} arrives.`);
      else if (g.arrives > ev) add('late', p.name, `${cap(g.item)} for ${p.name} arrives ${prettyDay(g.arrives)}, ${plural(daysBetween(ev, g.arrives), 'day')} after ${ledger.event.name}.`, 'Cancel it or get a backup.', `Find a backup for ${p.name}, or switch to faster delivery.`);
      else if (g.arrives < today) add('chase', p.name, `${cap(g.item)} for ${p.name} was due ${prettyDay(g.arrives)}.`, 'Check the doorstep, or chase the order.', `Chase ${p.name}'s ${g.item}.`);
      else if (g.arrives === today) add('today', p.name, `${cap(g.item)} for ${p.name} should arrive today.`, 'Mark it arrived when it comes.', `Watch for ${p.name}'s ${g.item} today.`);
    }

    if (!sorted.length && !hasLate && toEvent >= 0) {
      if (toOrderBy < 0) add('shop', p.name, `${p.name} has no gift, and it's too late to order online.`, `Buy one in a shop. ${ideasOf(gifts)}`, `Buy ${p.name}'s gift in a shop.`);
      else if (toOrderBy === 0) add('order', p.name, `${p.name} has no gift. Today is the last day to order online.`, ideasOf(gifts), `Order ${p.name}'s gift today.`);
      else add('needs', p.name, `${p.name} has no gift yet.`, `Order online by ${prettyDay(orderBy)} (${plural(toOrderBy, 'day')} from today). ${ideasOf(gifts)}`, `Choose ${p.name}'s gift and order it by ${prettyDay(orderBy)}.`);
    }

    const l = left(ledger, p);
    if (l !== null && l < 0) add('budget', p.name, `${p.name} is ${money(-l, cur)} over budget.`, `${money(spentOn(ledger, p), cur)} spent of ${money(p.budget, cur)}.`, `Decide whether ${p.name}'s budget can stretch.`);

    if (toEvent >= 0 && toEvent <= 3) {
      for (const g of gifts.filter((x) => x.status === 'bought' || x.status === 'arrived')) add('wrap', p.name, `Wrap ${g.item} for ${p.name}.`, '', `Wrap ${p.name}'s ${g.item}.`);
    }
  }

  const order = ['late', 'shop', 'order', 'chase', 'check', 'today', 'needs', 'budget', 'wrap'];
  items.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));

  const done = ledger.people.filter((p) => ledger.gifts.some((g) => g.personId === p.id && onTime(g, ev))).length;
  const { spent, budget } = overview(ledger, today);
  const money_ = budget > 0 ? `${money(spent, cur)} of ${money(budget, cur)} spent` : `${money(spent, cur)} spent`;
  const head = toEvent > 0
    ? `**${plural(toEvent, 'day')} to ${ledger.event.name}** · ${done} of ${ledger.people.length} people sorted · ${money_}`
    : toEvent === 0 ? `**It's ${ledger.event.name}!** · ${done} of ${ledger.people.length} people sorted` : `**${ledger.event.name} was ${plural(-toEvent, 'day')} ago.**`;
  const MARK = { late: '🔴', shop: '🔴', order: '🔴', chase: '🟠', check: '🟠', today: '📦', needs: '🟡', budget: '💸', wrap: '🎀' };
  const lines = [head, ''];
  if (!items.length) lines.push(ledger.people.length ? 'Nothing needs doing right now. 🎉' : 'The list is empty. Tell me who you are buying for.');
  for (const i of items.slice(0, 8)) lines.push(`${MARK[i.kind]} **${i.title}**${i.action ? ` ${i.action}` : ''}`);
  if (items.length > 8) lines.push(`…and ${items.length - 8} more.`);
  const next = items[0]?.next ?? null;
  if (next) lines.push('', `**Next step:** ${next}`);
  return { text: lines.join('\n'), items, next, daysToEvent: toEvent, orderBy, done, people: ledger.people.length };
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---------- loading ----------

/** Check a ledger read from disk and fill in anything missing. Throws LedgerError if unusable. */
export function normalizeLedger(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.people) || !Array.isArray(raw.gifts)) throw new LedgerError('The ledger file is not in the expected format.');
  const base = emptyLedger();
  const ledger = { ...base, ...raw, event: { ...base.event, ...(raw.event || {}) } };
  const ids = new Set(ledger.people.map((p) => p.id));
  ledger.gifts = ledger.gifts.filter((g) => ids.has(g.personId) && STATUSES.includes(g.status));
  return ledger;
}
