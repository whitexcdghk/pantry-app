# Pantry

A fridge, freezer and pantry inventory that you fill with a barcode scanner and talk to with Claude while you cook.

I made it for my own kitchen. Scan the shopping in, scan packages out when they are finished, and ask
"what should I cook tonight?" with an assistant that knows what is really in the fridge, what expires first and which pans I own.

![The kitchen screen: scanning on the left, the inventory on the right](docs/images/kitchen.png)

<p>
<img src="docs/images/phone-inventory.png" width="31%" alt="The inventory on a phone, soonest to expire first">
<img src="docs/images/phone-package.png" width="31%" alt="One package of eggs with 6 left">
<img src="docs/images/phone-recipe.png" width="31%" alt="A saved recipe">
</p>

*The pictures show made-up food.*

## What it does

- **Barcodes** from a phone camera or a USB scanner. Names come from [Open Food Facts](https://world.openfoodfacts.org); place and shelf life are estimated.
- **Expiry dates from a photo.** Two vision models read the date, and it is only called sure when they agree.
- **A Claude connector** (MCP server, 20 tools): ask, add, correct, move, save recipes and undo, by voice, in English or Italian.
- **Undo** for scans and for nearly everything Claude changes.
- **Shopping list, spices, recipes and cookware**, kept together so that ideas fit what is at home.

## How it is built

```mermaid
flowchart LR
  P[Phone or kitchen screen] --> A[Cloudflare Access] --> W[App Worker]
  C[Claude] --> O[Access with OAuth] --> M[Connector Worker, MCP]
  W --> D[(D1 database)]
  M --> D
  W --> V[Workers AI]
  W --> F[Open Food Facts]
```

- **TypeScript on Cloudflare Workers**, D1 (SQLite) and Workers AI. The page is plain JavaScript, without a framework or build step.
- **Two Workers, one set of rules.** The app and the connector share `src/store.ts`, so both follow the same rules and leave the same history.
- **Built for a model that mishears.** When a request is unclear, nothing changes and Claude is told what to ask. A repeated call does not count twice.
  Food used while cooking leaves the inventory only after the list has been read out and confirmed, which a code for exactly that list enforces.
- **Login checked twice**: by Cloudflare Access, and again in each Worker.
- **Tested end to end**: about 470 checks run the real Workers on a throw-away database, the page in a real browser with a filmed barcode, and the connector through a real MCP client.

More in the [design notes](docs/design.md).

## Try it

You need Node.js 22.19 or newer.

```sh
npm install
```

Put a test login in a file called `.dev.vars`. It works only on localhost:

```
ACCESS_AUD=""
DEV_USER="me@example.test"
ALLOWED_EMAILS="me@example.test"
```

Then `npm run dev` starts the app on http://localhost:8790 with a local database. Everything runs on your computer except the product
lookup. Reading dates from photos needs Cloudflare's AI: run `npx wrangler login` once, then `npm run dev:ai`.

Tests also need a browser, once: `npx playwright-core install chromium-headless-shell`, then `npm test`.
To use another Chrome, set `CHROME_PATH`.

### Put it online

1. `npx wrangler login`, then `npx wrangler d1 create pantry`.
2. In `wrangler.jsonc` and `wrangler.claude.jsonc`, fill in the database id, your addresses and your Access team.
3. In Cloudflare Zero Trust, make one Access application for each address and copy their audience tags (`ACCESS_AUD`) to the same files.
   Turn on Managed OAuth for the connector's.
4. Set who may enter: `npx wrangler secret put ALLOWED_EMAILS`, and again with `-c wrangler.claude.jsonc`.
5. `npx wrangler d1 migrations apply pantry --remote`, `npx wrangler deploy`, `npx wrangler deploy -c wrangler.claude.jsonc`.
6. In Claude, add a custom connector with the address `https://YOUR-CONNECTOR/mcp`.

## How it was made

I designed and directed it: what it does, how it behaves in the kitchen, and testing it with real shopping. The code was written with
[Claude Code](https://claude.com/claude-code).

## Licence

[MIT](LICENSE). Product data: Open Food Facts (ODbL). Barcode reading: barcode-detector and zxing-wasm, see
[their licences](public/vendor/LICENSES.txt).
