# MoM-Helper

A fan tool for Dota 2's Midway of Madness mode (Dark Carnival, Act 2). One static page, served by
GitHub Pages from the repository root: https://sirgismo.github.io/MoM-Helper/

It answers two questions for a player:

1. **Which hero should I play next?** Mark the souvenirs you are missing; the page ranks heroes by
   how many of them each hero can be offered.
2. **What can this hero get?** Which antiques a hero can build and which shop items it is offered.

## How it is put together

| Path | What it is |
|---|---|
| `index.html` | The built page. **Generated. Never edit it by hand.** |
| `build.py` | Fills the placeholders in the template with the data. Run `python build.py`. |
| `src/template.html` | All markup, CSS and page script, with `/*__NAME__*/` placeholders. |
| `src/shot_core.js` | The screenshot reader. No DOM in it; also loadable from Node. |
| `data/` | Everything the build embeds (see "Data" below). |
| `tests/test_page.py` | End-to-end checks in a real browser with the network blocked. |

Hard rules for the page:

- **One file, no network.** Icons, portraits and fonts are embedded as data URIs. The tests fail on
  any outside request. This is what lets it work offline and in sandboxed previews.
- **Nothing leaves the browser.** Screenshots are read locally. Picks live in `localStorage` under
  `mom-helper.missing.v1`, `mom-helper.done.v1` and `mom-helper.mode.v1`.
- **Dark only.** There is no light theme.

## Workflow

```
python build.py                 # regenerate index.html
python tests/test_page.py       # needs: pip install playwright pillow; playwright install chromium
git add -A && git commit && git push origin main
```

Pages serves `main` at the root, so a push is a release. Build and test before every push.
`tests/test_page.py` prints PASS/FAIL per check and exits 1 on any failure. Set `CHROME_PATH` to
use an installed Chrome.

## The page, section by section

- **Ticket ("Next up")**: the top row of the ranking, with the souvenirs behind the number and how
  many heroes are level with it.
- **01 Your collection**: 184 souvenir icons. A pressed icon (`aria-pressed="true"`, shown grey) is
  one the player is missing. The grid is laid out like the game: owned first, missing after, both in
  the game's order (slug order, with `-` sorting after letters). Fill it from a screenshot or by hand.
  Hover, press-and-hold or right-click shows what a souvenir does.
- **02 Heroes you have done**: heroes marked done are left out of the ranking.
- **03 Heroes to play**: the ranking. Bars are stacked: exclusive to the hero, flex on its main
  list, flex on its extra list. "Main list" counts the first two; "Main + extra list" counts all.
  Order: shown count, then exclusives, then extra-list count, then name.
- **04 Shop and antiques**: pick a hero to see its pool, or an item to see its heroes. An item that
  is an ingredient of an antique in the hero's pool is marked "part" for that hero.

## Data

All of it is a snapshot. The page prints the dates in its footer; keep them true.

| File | Content | Source and checks |
|---|---|---|
| `data/pools_all.txt` | `slug|main heroes|extra heroes` for 184 souvenirs (hero abbreviations are in `build.py`). | dotaantiques.com, read 19 Dec 2026. Matches the site's per-hero list sizes; unions match dotacounterpick.com. |
| `data/slug_order.txt` | `slug|display name`. | dotaantiques.com. |
| `data/embed_src.json` | Souvenir icons (56x56 WebP) and hero portraits (92x52) as data URIs. | Captured from dotaantiques.com and the Steam CDN. Valve's art. |
| `data/items/page_items.json` | `[slug, name, kind, gold, [hero positions]]` for 26 antiques and 38 pooled shop items. | dotaantiques.com, updated 19 Dec 2026. Antique pools match a Steam guide for all 31 heroes. Shop pools have one source only. |
| `data/items/recipes.json` | Antique -> routes, each a list of ingredient names. | dotaantiques.com. |
| `data/items/item_icons.json` | Item icons (66x48 WebP) as data URIs. | dotaantiques.com. |
| `data/items/items.json`, `steam.txt`, `recipes.txt` | Raw pull, the Steam guide's lists, raw recipes. Kept for re-checking; not used by the build. | |
| `data/desc/desc.json` | What each souvenir does. | **Written for this project, in its own words**, from dotaantiques.com text as of 19 Dec 2026. |
| `data/desc/sig.txt` | Per souvenir, `count:sum` of the numbers in the source text, in page order. | The tests compare the descriptions against it. |
| `data/fonts.json` | Subsets of Rozha One, Barlow, Barlow Condensed (SIL Open Font License 1.1). | @fontsource packages, subset with pyftsubset. |
| `data/sample_uri.txt` | The example screenshot shown on the page. | |

Decisions baked into the data:

- **Vambrace** is listed for every hero (one guide counts it as an antique any hero can build; two
  sites list it as a part with no pool). The footer says so.
- **Grove Bow and Imp Claw** are in no hero's pool and are left out.
- Only the 38 shop items that belong to hero pools are listed. Basic items and parts are not.
- **Descriptions are never copied from a source.** Reword them, keep every number and condition,
  and regenerate `sig.txt` from the source text so the test still guards the numbers. One source
  text (Chaotic Sacrifice) is cut off mid-sentence; the description says so.

### Refreshing the data after a patch

dotaantiques.com embeds its data as JSON in `<script type="application/json">` on each page:

- `/souvenirs`: `props.souvenirs[]` (`slug`, `gold`, `texts[0].name`, `.description`, `.ability`)
  and `props.heroes[].souvenirs[]` (`souvenir_id`, `flex`: true means the extra list).
- `/items`: `props.items[]` (the 38 pooled shop items) and `props.heroes[].items[]`.
- `/antiques`: `props.items[]` with `kind` antique/part/shop and `recipes[].ingredients[]`;
  `props.heroes[].antiques[]`.

Update the files above, update the dates in the footer of `src/template.html`, build, test.

## The screenshot reader (`src/shot_core.js`)

`ShotReader.prepare(icons)` then `ShotReader.read({data, width, height}, refs)` returns
`{ok, missing[], unsure[], seen, owned, cols, whole}` or `{ok:false, why}`. Steps:

1. Find the icon spacing by autocorrelating signed gradients; find the phase from the average tile.
2. Rescale so icons are 52 px apart; fine-tune the lattice on a sample of matched icons.
3. Learn the frame around the icons from this screenshot, and use it to tell icon cells from
   anything else. The collection is the largest connected block of framed cells.
4. Split owned from missing by saturation (the game lists owned first), then name every cell with
   a dynamic programme that keeps both groups in list order.

It **refuses rather than guesses**: icons cut by an edge, a covered grid, fewer than all 184 icons
unless the picture provably reaches the end of the list with colour icons still in view, or a poor
overall match. Do not loosen a refusal rule without a test image that justifies it. It has only seen
two real layouts (12 and 13 columns); other resolutions are covered by resized copies only.

## Design system

Dark Carnival: night-fair palette, ticket and marquee details, film grain. Tokens are CSS variables
at the top of the template's `<style>`.

- **Type**: Rozha One (display), Barlow Condensed 600 (labels, caps), Barlow 400/600 (text).
- **Chart colours** `--s-excl`, `--s-main`, `--s-flex` were checked for colour-blind separation on
  the panel colour. Gold failed that check as a bar colour, so gold is for the interface only.
  Text never takes a series colour.
- **Motion** always marks a cause: scan while reading a screenshot, wave when the grid changes,
  rows sliding to a new rank, the ticket flashing on a new pick, a ring where a moved icon lands.
  Use transform and opacity only. Everything is off under `prefers-reduced-motion`.
- Touch targets are at least 44 px on phones. Layout breakpoints: 560 px and 1080 px.

## Status and credits

Unofficial fan tool, not affiliated with Valve; Dota 2 and its art belong to Valve. Pool, item and
recipe data come from dotaantiques.com. The page has no licence file; add one before inviting reuse.
