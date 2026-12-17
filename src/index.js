// Gift Ledger: an OpenClaw tool plugin for holiday gift planning.
// The agent turns everyday messages ("Mum wants a scarf, about 45") into these
// typed tool calls; the ledger itself is a JSON file on your own machine.

import { defineToolPlugin } from 'openclaw/plugin-sdk/tool-plugin';
import { Type } from 'typebox';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  emptyLedger, normalizeLedger, localToday, LedgerError,
  updateSettings, addPerson, addIdea, recordPurchase, setStatus, removeEntry, overview, digest,
} from './ledger.js';

function ledgerPath(config) {
  if (config?.dataFile) return path.resolve(config.dataFile);
  const state = process.env.OPENCLAW_STATE_DIR || path.join(os.homedir(), '.openclaw');
  return path.join(state, 'gift-ledger', 'ledger.json');
}

async function load(file) {
  try {
    return normalizeLedger(JSON.parse(await fs.readFile(file, 'utf8')));
  } catch (err) {
    if (err.code === 'ENOENT') return emptyLedger();
    if (err instanceof LedgerError) throw err;
    throw new LedgerError(`Could not read the ledger at ${file}: ${err.message}`);
  }
}

async function save(file, ledger) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(ledger, null, 2));
  await fs.rename(tmp, file); // replace in one step, so a crash never leaves half a file
}

// One change at a time, so two tool calls in the same turn can't overwrite each other.
let queue = Promise.resolve();
function withLedger(config, change, { write = true } = {}) {
  const run = queue.then(async () => {
    const file = ledgerPath(config);
    const ledger = await load(file);
    const result = change(ledger, localToday());
    if (write) await save(file, ledger);
    return result;
  });
  queue = run.catch(() => {});
  return run.then(
    (result) => (typeof result === 'string' ? { ok: true, message: result } : { ok: true, ...result }),
    (err) => {
      if (err instanceof LedgerError) return { ok: false, error: err.message };
      throw err;
    },
  );
}

const Person = Type.String({ description: 'Who the gift is for, as named on the list, e.g. "Mum" or "Sara".' });
const Item = Type.String({ description: 'The gift, in a few words, e.g. "cashmere scarf".' });
const Price = Type.Optional(Type.Number({ description: 'Price as a plain number in the ledger currency, e.g. 24.99. Only a price the user gave: never guess one. Leave it out if unknown, rather than sending 0.' }));
const Day = (what) => Type.Optional(Type.String({ description: `${what}: YYYY-MM-DD, or the user's own words such as "Sunday", "tomorrow", "in 3 days" or "Dec 20". Don't convert words to dates yourself; pass them through.` }));

const Result = Type.Object({ ok: Type.Boolean(), message: Type.Optional(Type.String()), error: Type.Optional(Type.String()), text: Type.Optional(Type.String()) }, { additionalProperties: true });

const URGENT = new Set(['late', 'shop', 'order', 'chase']);
const DIGEST = {
  name: 'gift_digest',
  label: 'Gift digest',
  description: 'What needs doing now for gifts, most urgent first: late deliveries, people with no gift and the online order deadline, orders to chase, budgets, wrapping. Use for "what\'s left?", "what do I need to do?", and the morning check-in. The result is shown to the user exactly as written, so call it on its own and don\'t repeat it.',
  parameters: Type.Object({}),
};

export default defineToolPlugin({
  id: 'gift-ledger',
  name: 'Gift Ledger',
  description: 'Holiday gift planning: people, budgets, ideas, orders and delivery deadlines, with a daily to-do digest.',
  configSchema: Type.Object({
    dataFile: Type.Optional(Type.String({ description: 'Where to keep the ledger JSON. Default: <OpenClaw state dir>/gift-ledger/ledger.json' })),
  }),
  tools: (tool) => [
    tool({
      ...DIGEST,
      workspaceAccess: false,
      // The digest is already a finished message, so OpenClaw sends it to the user as-is
      // (a "source reply") instead of asking the model to retell it. Small local models
      // tend to blur dates and numbers when they paraphrase a list like this.
      factory: ({ config }) => ({
        ...DIGEST,
        canDeliverSourceReply: true,
        async execute() {
          const result = await withLedger(config, (l, today) => {
            const d = digest(l, today);
            return { text: d.text, urgent: d.items.filter((i) => URGENT.has(i.kind)).length };
          }, { write: false });
          const text = result.ok ? result.text : `Gift Ledger error: ${result.error}`;
          return {
            content: [{ type: 'text', text }],
            details: result.ok ? { ...result, sourceReply: { text } } : result,
          };
        },
      }),
    }),
    tool({
      name: 'gift_overview',
      label: 'Gift overview',
      description: 'The whole gift list: every person with budget, money spent and each gift with its status. Use when the user asks to see the list or a budget summary.',
      parameters: Type.Object({}),
      outputSchema: Result,
      workspaceAccess: false,
      execute: (_p, config) => withLedger(config, (l, today) => ({ text: overview(l, today).text }), { write: false }),
    }),
    tool({
      name: 'gift_person_add',
      label: 'Add person',
      description: 'Add someone to the gift list, or update their budget or notes (interests, sizes, things to avoid). Call it once per person; "60 for Mum and 50 for Dad" is two calls.',
      parameters: Type.Object({
        name: Type.String({ description: 'Their name, e.g. "Mum" or "Sara".' }),
        budget: Type.Optional(Type.Number({ description: 'How much to spend on them in total, as a plain number.' })),
        notes: Type.Optional(Type.String({ description: 'Short notes such as interests or sizes.' })),
      }),
      outputSchema: Result,
      workspaceAccess: false,
      execute: (p, config) => withLedger(config, (l) => addPerson(l, p)),
    }),
    tool({
      name: 'gift_idea_add',
      label: 'Save gift idea',
      description: 'Save a gift idea for someone. Use it whenever the user mentions something a person wants or would like, even in passing.',
      parameters: Type.Object({
        person: Person,
        idea: Item,
        price: Price,
        link: Type.Optional(Type.String({ description: 'A shop link, if given.' })),
        note: Type.Optional(Type.String({ description: 'Where the idea came from or details like size or colour.' })),
      }),
      outputSchema: Result,
      workspaceAccess: false,
      execute: (p, config) => withLedger(config, (l) => addIdea(l, p)),
    }),
    tool({
      name: 'gift_purchase',
      label: 'Record purchase',
      description: 'Record that a gift was bought or ordered. Give arrives only for deliveries; leave it out if the gift is already in hand. A matching saved idea is updated instead of duplicated.',
      parameters: Type.Object({
        person: Person,
        item: Item,
        price: Price,
        store: Type.Optional(Type.String({ description: 'Shop or website, e.g. "Amazon".' })),
        arrives: Day('Expected delivery date'),
      }),
      outputSchema: Result,
      workspaceAccess: false,
      execute: (p, config) => withLedger(config, (l, today) => recordPurchase(l, p, today)),
    }),
    tool({
      name: 'gift_status',
      label: 'Update gift status',
      description: 'Move a gift along: arrived (delivery came), wrapped, given, or returned. Also bought or ordered.',
      parameters: Type.Object({
        person: Person,
        item: Item,
        status: Type.Union([Type.Literal('ordered'), Type.Literal('bought'), Type.Literal('arrived'), Type.Literal('wrapped'), Type.Literal('given'), Type.Literal('returned')], { description: 'The new status.' }),
      }),
      outputSchema: Result,
      workspaceAccess: false,
      execute: (p, config) => withLedger(config, (l) => setStatus(l, p)),
    }),
    tool({
      name: 'gift_remove',
      label: 'Remove from list',
      description: 'Remove one gift from someone\'s list, or remove the person entirely if no item is given. Only when the user clearly asks.',
      parameters: Type.Object({
        person: Person,
        item: Type.Optional(Type.String({ description: 'The gift to remove. Leave out to remove the person and all their gifts.' })),
      }),
      outputSchema: Result,
      workspaceAccess: false,
      execute: (p, config) => withLedger(config, (l) => removeEntry(l, p)),
    }),
    tool({
      name: 'gift_settings',
      label: 'Gift settings',
      description: 'Set the occasion (name and date), how many days online orders take to arrive, and the currency. It does not add people or budgets: call gift_person_add for each person too.',
      parameters: Type.Object({
        eventName: Type.Optional(Type.String({ description: 'The occasion, e.g. "Christmas" or "Eid" or "Mum\'s birthday".' })),
        eventDate: Day('The occasion date'),
        shippingDays: Type.Optional(Type.Integer({ description: 'Days to allow for online delivery, e.g. 4.' })),
        currency: Type.Optional(Type.String({ description: 'Three-letter currency code, e.g. USD, EUR, GBP, EGP.' })),
      }),
      outputSchema: Result,
      workspaceAccess: false,
      execute: (p, config) => withLedger(config, (l, today) => updateSettings(l, p, today)),
    }),
  ],
});
