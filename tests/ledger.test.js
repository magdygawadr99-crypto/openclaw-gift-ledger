import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyLedger, addPerson, addIdea, recordPurchase, setStatus, removeEntry, updateSettings,
  overview, digest, findPerson, normalizeLedger, toCents, daysBetween, addDays, isDate, resolveDate, LedgerError,
} from '../src/ledger.js';

const TODAY = '2026-12-17'; // a Thursday, 8 days before Christmas

function sample() {
  const l = emptyLedger();
  updateSettings(l, { eventDate: '2026-12-25', shippingDays: 4 }, TODAY);
  addPerson(l, { name: 'Mum', budget: 60 });
  addPerson(l, { name: 'Dad', budget: 50 });
  addPerson(l, { name: 'Sara', budget: 40 });
  addPerson(l, { name: 'Leo', budget: 25, notes: 'loves dinosaurs' });
  return l;
}

test('dates and money helpers', () => {
  assert.equal(daysBetween('2026-12-17', '2026-12-25'), 8);
  assert.equal(addDays('2026-12-25', -4), '2026-12-21');
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.ok(isDate('2026-02-28'));
  assert.ok(!isDate('2026-02-30'));
  assert.ok(!isDate('Dec 25'));
  assert.equal(toCents(24.99), 2499);
  assert.equal(toCents('$45'), 4500);
  assert.equal(toCents(undefined), null);
  assert.throws(() => toCents(-3), LedgerError);
});

test('dates in plain words', () => {
  assert.equal(resolveDate('2026-12-20', TODAY), '2026-12-20');
  assert.equal(resolveDate('today', TODAY), '2026-12-17');
  assert.equal(resolveDate('Tomorrow', TODAY), '2026-12-18');
  assert.equal(resolveDate('next Sunday', TODAY), '2026-12-20');
  assert.equal(resolveDate('on Sunday', TODAY), '2026-12-20');
  assert.equal(resolveDate('thursday', TODAY), '2026-12-24');
  assert.equal(resolveDate('Fri', TODAY), '2026-12-18');
  assert.equal(resolveDate('in 3 days', TODAY), '2026-12-20');
  assert.equal(resolveDate('in a week', TODAY), '2026-12-24');
  assert.equal(resolveDate('Dec 20', TODAY), '2026-12-20');
  assert.equal(resolveDate('20th December', TODAY), '2026-12-20');
  assert.equal(resolveDate('January 3', TODAY), '2027-01-03');
  assert.throws(() => resolveDate('soonish', TODAY), /couldn't read "soonish"/);
});

test('people: add, update, find by partial name', () => {
  const l = sample();
  assert.equal(l.people.length, 4);
  assert.match(addPerson(l, { name: 'mum', budget: 70 }), /Updated Mum: budget \$70\.00/);
  assert.equal(l.people.length, 4);
  assert.equal(findPerson(l, 'sar').name, 'Sara');
  assert.throws(() => findPerson(l, 'Grandma'), /isn't on the list \(Mum, Dad, Sara, Leo\)/);
});

test('ideas for someone new add them in the same step', () => {
  const l = sample();
  const msg = addIdea(l, { person: 'Grandma', idea: 'photo book', price: 30 });
  assert.match(msg, /^Saved idea for Grandma: photo book \(about \$30\.00\)\.\nNew person: Grandma wasn't on the list/);
  assert.equal(l.people.length, 5);
  addPerson(l, { name: 'Sam Lee' });
  addPerson(l, { name: 'Sam Ortiz' });
  assert.throws(() => addIdea(l, { person: 'Sam', idea: 'mug' }), /could be Sam Lee or Sam Ortiz/);
  assert.equal(l.people.length, 7);
  // a price of 0 is treated as "no price given"
  assert.match(addIdea(l, { person: 'Leo', idea: 'kite', price: 0 }), /^Saved idea for Leo: kite\.$/m);
  assert.match(digest(l, TODAY).text, /Saved ideas: kite\./);
});

test('ideas become purchases, warnings are separate lines', () => {
  const l = sample();
  assert.match(addIdea(l, { person: 'Mum', idea: 'cashmere scarf', price: 45 }), /^Saved idea for Mum: cashmere scarf \(about \$45\.00\)\.$/);
  assert.match(addIdea(l, { person: 'Mum', idea: 'Cashmere Scarf' }), /already has/);
  assert.match(addIdea(l, { person: 'Leo', idea: 'telescope', price: 80 }), /\nBudget: that's \$55\.00 more than the \$25\.00 left for Leo\./);
  const msg = recordPurchase(l, { person: 'mum', item: 'scarf', price: 42, store: 'Marks', arrives: '2026-12-20' }, TODAY);
  assert.equal(msg, 'Ordered: cashmere scarf for Mum, $42.00, from Marks, arriving Sun, Dec 20 (was on the ideas list).\nBudget: $18.00 left for Mum.');
  assert.equal(l.gifts.filter((g) => g.personId === l.people[0].id).length, 1);
  const late = recordPurchase(l, { person: 'Dad', item: 'leather wallet', price: 58, arrives: 'Dec 28' }, TODAY);
  assert.equal(late.split('\n')[1], 'Late delivery: it arrives 3 days after Christmas (Fri, Dec 25).');
  assert.equal(late.split('\n')[2], 'Over budget: Dad is now $8.00 over ($58.00 of $50.00).');
  assert.match(setStatus(l, { person: 'Mum', item: 'scarf', status: 'arrived' }), /now arrived/);
  assert.throws(() => setStatus(l, { person: 'Mum', item: 'socks', status: 'wrapped' }), /can't find "socks"/);
  assert.throws(() => setStatus(l, { person: 'Mum', item: 'scarf', status: 'lost' }), /Status must be one of/);
});

test('digest is a finished message, most urgent first', () => {
  const l = sample();
  addIdea(l, { person: 'Leo', idea: 'dinosaur kit', price: 22 });
  recordPurchase(l, { person: 'Dad', item: 'kettle', price: 58, arrives: '2026-12-27' }, TODAY);
  recordPurchase(l, { person: 'Mum', item: 'scarf', price: 42, arrives: '2026-12-16' }, TODAY);
  const d = digest(l, TODAY);
  assert.deepEqual(d.items.map((i) => i.kind), ['late', 'chase', 'needs', 'needs', 'budget']);
  const lines = d.text.split('\n');
  // Dad's only gift arrives late, so he isn't sorted yet (and gets no second "no gift" line)
  assert.equal(lines[0], '**8 days to Christmas** · 1 of 4 people sorted · $100.00 of $175.00 spent');
  assert.equal(d.items.filter((i) => i.person === 'Dad' && i.kind === 'needs').length, 0);
  assert.equal(lines[2], '🔴 **Kettle for Dad arrives Sun, Dec 27, 2 days after Christmas.** Cancel it or get a backup.');
  assert.equal(lines[3], '🟠 **Scarf for Mum was due Wed, Dec 16.** Check the doorstep, or chase the order.');
  assert.match(d.text, /🟡 \*\*Leo has no gift yet\.\*\* Order online by Mon, Dec 21 \(4 days from today\)\. Saved ideas: dinosaur kit \(~\$22\.00\)\./);
  assert.match(d.text, /💸 \*\*Dad is \$8\.00 over budget\.\*\*/);
  assert.equal(lines.at(-1), '**Next step:** Find a backup for Dad, or switch to faster delivery.');
});

test('digest near the day: shop in person, wrap what is here', () => {
  const l = sample();
  recordPurchase(l, { person: 'Mum', item: 'scarf', price: 40 }, TODAY);
  const d = digest(l, '2026-12-23');
  assert.ok(d.items.some((i) => i.kind === 'shop' && i.person === 'Dad'));
  assert.ok(d.items.some((i) => i.kind === 'wrap' && /Wrap scarf for Mum/.test(i.title)));
  assert.equal(d.next, "Buy Dad's gift in a shop.");
  assert.equal(digest(l, '2026-12-21').items.filter((i) => i.kind === 'order').length, 3);
  assert.match(digest(emptyLedger(), TODAY).text, /The list is empty/);
});

test('overview and removal', () => {
  const l = sample();
  recordPurchase(l, { person: 'Sara', item: 'book', price: 18 }, TODAY);
  const o = overview(l, TODAY);
  assert.match(o.text, /- Sara \(\$18\.00 of \$40\.00\): book \[bought \$18\.00\]/);
  assert.equal(o.spent, 1800);
  assert.match(removeEntry(l, { person: 'Sara', item: 'book' }), /Removed book/);
  assert.match(removeEntry(l, { person: 'Leo' }), /Removed Leo/);
  assert.equal(l.people.length, 3);
});

test('settings and loading', () => {
  const l = emptyLedger();
  assert.throws(() => updateSettings(l, { eventDate: '25/12/2026' }, TODAY), /couldn't read "25\/12\/2026" as a date/);
  assert.throws(() => updateSettings(l, { currency: 'EURO' }, TODAY), /isn't a currency/);
  assert.match(updateSettings(l, { currency: 'eur' }, TODAY), /currency: EUR/);
  assert.match(updateSettings(l, { eventName: 'Eid', eventDate: 'in 3 days' }, TODAY), /event: Eid, date: Dec 20\)\.\nPeople on the list: none yet\. People and budgets are saved with gift_person_add\./);
  addPerson(l, { name: 'Mum', budget: 60 });
  addIdea(l, { person: 'Sara', idea: 'kettle' });
  assert.match(updateSettings(l, { shippingDays: 3 }, TODAY), /\nPeople on the list: Mum \(budget €60\.00\), Sara\.$/);
  // with no budgets at all, the header doesn't say "of $0.00"
  const nb = emptyLedger();
  recordPurchase(nb, { person: 'Dad', item: 'wallet', price: 58 }, TODAY);
  assert.match(digest(nb, TODAY).text, /^\*\*8 days to Christmas\*\* · 1 of 1 people sorted · \$58\.00 spent$/m);
  assert.throws(() => normalizeLedger({ hello: 1 }), LedgerError);
  assert.equal(normalizeLedger(JSON.parse(JSON.stringify(sample()))).people.length, 4);
  // with no date set, Christmas of the current year is assumed
  assert.match(digest(emptyLedger(), '2026-12-20').text, /^\*\*5 days to Christmas\*\*/);
});
