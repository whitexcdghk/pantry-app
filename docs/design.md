# Design notes

How each part works, and why it was made that way.

## Claude connector

`src/claude.ts` + `wrangler.claude.jsonc`: a second Worker, `pantry-claude`, that lets Claude do at `/mcp` what
the app can: read everything, add food, change dates, "opened" and the amount left (`edit_packages`), correct products
(`edit_product`), move, throw away, keep the shopping list, and undo (`undo_change`, by the first 8 characters of
the event's id). It cannot erase a product or change a barcode. What was used while cooking goes on the cooking list
(`items.pending`) and leaves the inventory only when confirmed, in the app or by voice; by voice it needs the
code from `review_cooking_list`, so only the list that was read out can be confirmed. When a request is unclear (several
products, different dates, no number) nothing changes and Claude is told to ask. The same change within two minutes counts as
a repeat unless `another` is set. Changes are recorded as "ADDRESS via Claude" and can be undone in the app.
Shared rules are in `src/store.ts`, so after changing that file publish both Workers. It accepts only
the addresses in its own ALLOWED_EMAILS secret. Its login is a second Access application with Managed OAuth (redirect
`https://claude.ai/api/mcp/auth_callback`), so a sign-in for it opens nothing else.

## Several of the same

"How many?" after an addition sets how many packages it stands for (`POST /api/howmany/EVENT`, 1 to 50). The
extra packages are listed in the event's `data.more`, so one Undo removes them all.

## What is left in one package

`items.amount_left` is a short free text for one package ("6", "half", "200 g"), set in its details or by Claude
(`edit_packages`, `add_food`). The size of a full one is `products.size`, which holds for every package and every future scan.
Noting an amount marks the package as opened; "not opened" clears it. Nothing is subtracted by itself.

## Italian and English names

`products.aka` holds hidden names, separated by commas: Claude and the app's search find a product by any of them, but only
`name` is shown. They come from the old name on a rename, from the barcode database, and from Workers AI (`src/names.ts`: a few
words after the reply, asked again at the next addition if it failed). Claude adds or removes them with `edit_product`.
Matching (`match` in `src/claude.ts`): the exact label, then an exact hidden name, then every word, then singular against plural.

## Expiry dates by photo

"Read the date" sends the framed part of the camera picture to Cloudflare's AI (`src/expiry.ts`; two models, `EXPIRY_MODELS` in
`wrangler.jsonc`; the date is only called sure when both read the same). The AI only copies what is printed; `src/dates.ts` decides what it means (day before month, month
only = its last day). The phone also sends a copy with the dots of dot-printed dates blurred together (`public/merge.js`); only when the two
models disagree, the first model reads that copy too, and a date two of the three agree on is offered as "probably". Nothing is saved until the date is tapped, and photos are not stored. In tests a stand-in answers (`AI_STUB`).
`test/expiry-bench.mjs` compares models on real photos: the evaluation part of ExpDate (Seker and Ahn, KIST, CC BY 4.0, felizang.github.io/expdate).
`test/expiry-live.mjs` sends some of those photos through the real app and the real AI. Neither is part of `npm test`: both use the free daily allowance.

## Spices and condiments

Table `spices` (migration 0004): not counted, only `state` have / low / out, or NULL = on the starter list, not tracked;
`kind` spice or condiment. Low and out put a line on the shopping list (`shopping.spice_id`); have, or ticking that line
off, takes it off. Opened from its own group on the Inventory page, above the fridge. Changes are `spice` events with an undo (`setSpice` in
`src/store.ts`); Claude marks them with `set_spices`. `get_inventory` gives them to Claude for cooking ideas and questions, with the instruction not to read them out in a recap of the stock.
A barcode scanned on that page (the square button, or the hardware scanner) is linked to a list entry once (`spices.code`,
route `spice/scan`); after that the same barcode marks it have from any page, and "Use" on the Scan page marks it out.

## Recipes

Table `recipes` (migration 0005), saved only through Claude (`save_recipe`, `edit_recipe`, `delete_recipe`, `get_recipes`), which offers it when the
user liked a dish and saves after a yes. The page (Recipes, on the Tools tab, where further tools can get a row too) reads, searches and deletes. Every change, saving and deleting too, is a
`recipe` event with an undo; a deleted one keeps its row (`deleted_at`). Whether one can be cooked now is for Claude to work out from
`get_inventory`: names differ in language, so the database does not try. "Cooked" counts days, once a day.

## Cookware

Table `cookware` (migration 0006): a name and one free line. Filled in on the Tools tab or by Claude (`set_cookware`); Claude gets it at the end of
`get_inventory`, to fit recipes to it. Recipes have `equipment`, plain names. Recipes and cookware share their rules (`KEPT` in `src/store.ts`).

## Where the connector runs

Claude calls it from America and the database is in Western Europe, so `placement` in `wrangler.claude.jsonc` runs it in Frankfurt. Nearly every
request starts it fresh; making the tool definitions once at the top was tried and did not help, because it only moves the work.

## Kinds of food

`src/category.ts` sorts products by the product database's tags, otherwise by name (Italian and English); the
page groups by them within each place. Pictures and headings: `public/icons.js`. A wrong one is corrected in the
product's details. Moves and new names are events with an undo; brand, size and kind changed in the app are not, but through Claude they are (`edit` in `src/store.ts`).

## Backups

`backup.sh` keeps 30 copies in `~/pantry-backups` (or `PANTRY_BACKUPS`). A copy is kept only if it opens as a sound database.

To restore one: `npx wrangler d1 create pantry-restored`, then
`npx wrangler d1 execute pantry-restored --remote --file pantry-DATE.sql`, put the new database's id and name in both
wrangler files, and deploy. The old database stays untouched.
