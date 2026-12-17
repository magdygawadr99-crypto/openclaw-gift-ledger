# Gift Ledger for OpenClaw

Tell your OpenClaw assistant about gifts the way you'd tell a friend. Gift Ledger keeps the list, the budgets and the delivery dates, and every morning it tells you what needs doing before the big day.

The write-up: **[Gift Ledger: an OpenClaw plugin that noticed Dad's present arrives 3 days after Christmas](https://dev.to/magdy_mahmoudmagdy_8a276/gift-ledger-an-openclaw-plugin-that-noticed-dads-present-arrives-3-days-after-christmas-11gd)**, a submission for DEV's OpenClaw Challenge: Round 2.

> **You:** I ordered Dad a leather wallet on Amazon for 58, arriving Dec 28.
>
> **Assistant:** Leather wallet ordered on Amazon for $58.00. Arrives Dec 28 (3 days after Christmas). **Over budget by $8.00** ($58 > $50).

Then at 9:00 the next morning, without being asked:

> **8 days to Christmas** · 0 of 3 people sorted · $58.00 of $110.00 spent
>
> 🔴 **Leather wallet for Dad arrives Mon, Dec 28, 3 days after Christmas.** Cancel it or get a backup.
> 🟡 **Mum has no gift yet.** Order online by Mon, Dec 21 (4 days from today). Saved ideas: cashmere scarf (~$45.00).
> 🟡 **Sara has no gift yet.** Order online by Mon, Dec 21 (4 days from today). Saved ideas: pour-over coffee kettle.
> 💸 **Dad is $8.00 over budget.** $58.00 spent of $50.00.
>
> **Next step:** Find a backup for Dad, or switch to faster delivery.

Both are real outputs from the demo setup below.

## Demo

![The morning digest in the OpenClaw Control UI, below the chat that built the list](media/screenshot.png)

**[Watch the 2-minute demo (MP4)](media/gift-ledger-demo.mp4).** It's a real recording of the OpenClaw Control UI with a local 4B model: three messages, then the daily automation started with **Run now**. The model's thinking time is sped up, and each sped-up part has a label on screen.

## What it does

- **Saves gift ideas from normal chat.** "Sara keeps talking about a pour-over coffee kettle" saves the idea under Sara. If Sara isn't on the list yet, she's added.
- **Tracks budgets.** Every purchase updates what's left for that person. You're told when someone goes over.
- **Knows delivery deadlines.** You set the occasion date and how many days online orders take. Gift Ledger works out the last day to order online, flags deliveries that will arrive too late, and tells you to chase orders that should have arrived.
- **Sends a morning digest.** An OpenClaw automation runs it every day: the most urgent things first, and one next step.
- **Works for any occasion.** Christmas is the default; set Eid, a birthday or a wedding instead.

## How it works

Gift Ledger is an OpenClaw **plugin**:

| Part | What it is |
| --- | --- |
| 8 typed tools ([`src/index.js`](src/index.js)) | `gift_person_add`, `gift_idea_add`, `gift_purchase`, `gift_status`, `gift_remove`, `gift_settings`, `gift_overview`, `gift_digest`, built with `defineToolPlugin` |
| The ledger logic ([`src/ledger.js`](src/ledger.js)) | Plain functions with no OpenClaw dependency, covered by unit tests |
| A skill ([`skills/gift-ledger/SKILL.md`](skills/gift-ledger/SKILL.md)) | Tells the agent which tool to use when, and how to reply |
| A morning automation | A scheduled OpenClaw job that runs the digest every day at 9:00 |

The model does the part that needs language: understanding the message, choosing tools and filling in their arguments. Everything that has to be exact is done in code:

- Money is stored in whole cents.
- Dates are worked out in code, including phrases like "next Sunday", "in 3 days" or "20th December". The tool descriptions ask the model to pass the user's words through unchanged.
- Warnings ("Late delivery: …", "Over budget: …", "New person: …") are written by the tool as separate lines, so the model reports them instead of working them out.
- `gift_digest` is a **source-reply tool** (`canDeliverSourceReply`). OpenClaw sends its text to the chat exactly as written, and the turn ends there. The model never retells the to-do list, so it can't get a date or an amount wrong.

The ledger is a JSON file on your machine, at `<OpenClaw state dir>/gift-ledger/ledger.json` by default (set `dataFile` in the plugin config to move it). Writes are atomic and queued, so two tool calls in one turn can't overwrite each other.

## Install

You need OpenClaw 2026.5.17 or newer, and Node 24.16+ (or 26.1+).

```bash
git clone https://github.com/magdygawadr99-crypto/openclaw-gift-ledger.git
cd openclaw-gift-ledger
npm install --omit=peer        # installs typebox only; OpenClaw provides its own SDK
openclaw plugins install --link "$PWD" --force --accept-capabilities
openclaw plugins inspect gift-ledger --runtime   # lists the 8 gift_* tools
```

Restart the Gateway, then tell your assistant: *"Christmas is on the 25th and online orders take about 4 days to arrive here. My budget is 60 for Mum and 50 for Dad."*

If your config limits tools with a profile, allow the gift tools in `openclaw.json`:

```json
"tools": {
  "alsoAllow": ["gift_digest", "gift_overview", "gift_person_add", "gift_idea_add",
                "gift_purchase", "gift_status", "gift_remove", "gift_settings"]
}
```

### Morning digest

```bash
openclaw automations create "0 9 * * *" "Morning gift check-in: call gift_digest." \
  --name "Gift check-in" --session main
```

The schedule uses the Gateway machine's time zone (add `--tz Europe/London`, for example, to choose one). `--session main` posts the digest in your main chat. To post it in a particular chat instead, use `--session "session:<key>"` with a key from `openclaw sessions list`. To try it right away, use **Run now** on the Automations page, or run `openclaw automations run <job-id>`.

## Running it on a small local model

The demo runs offline on **Qwen3 4B Instruct** through **Ollama**, on a 4 GB laptop GPU. That works, but a reply takes one to two minutes. These settings make a small model reliable here:

- `tools.profile: "minimal"`, plus `tools.alsoAllow` with the eight `gift_*` tools, and `tools.toolSearch: false`. The system prompt stays around 5,000 tokens, and the model calls the gift tools directly instead of searching for them.
- A 16k context window (`contextTokens: 16384` and `params.num_ctx: 16384` on the model entry).

A hosted model works too, and is much faster.

## Tests

```bash
npm test
```

The tests cover budgets, matching an idea to a later purchase, adding a new person automatically, the digest's priorities near and far from the date, and date phrases like "next Sunday" and "20th December".

## License

MIT
