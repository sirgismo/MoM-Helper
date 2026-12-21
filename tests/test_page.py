"""End-to-end checks for index.html.

Run from the repository root, after `python build.py`:

    pip install playwright pillow
    playwright install chromium        (or set CHROME_PATH to an installed Chrome)
    python tests/test_page.py

Every check prints PASS or FAIL. The script exits with 1 if any check failed.
The page is loaded from disk with the network blocked, so the tests also prove
that it needs no outside requests.
"""
import ast, asyncio, json, os, re, sys, tempfile
from PIL import Image
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
URL = 'file:///' + os.path.join(ROOT, 'index.html').replace(os.sep, '/').lstrip('/')
FIX = os.path.join(ROOT, 'tests', 'fixtures')
data = lambda *p: os.path.join(ROOT, 'data', *p)

COLLECTIONS = json.load(open(os.path.join(FIX, 'collections.json')))      # known sets of missing souvenirs
FULL = ast.literal_eval(re.search(r'^FULL=(\{.*\})$', open(os.path.join(ROOT, 'build.py'), encoding='utf-8').read(), re.M).group(1))
HEROES = sorted(FULL.values())
ITEMS = json.load(open(data('items', 'page_items.json'), encoding='utf-8'))   # [slug, name, kind, gold, [hero positions]]
RECIPES = json.load(open(data('items', 'recipes.json'), encoding='utf-8'))
SIG = open(data('desc', 'sig.txt')).read().strip()
ITEM_SIG = open(data('items', 'item_sig.txt')).read().strip()
OFFERS = json.load(open(data('items', 'offers.json'), encoding='utf-8'))
UPGRADES = json.load(open(data('desc', 'upgrades.json'), encoding='utf-8'))
FX = json.load(open(data('items', 'item_fx.json'), encoding='utf-8'))
POOLED = '#antGrid .it, #shopGrid .it'

results = []
def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS  ' if ok else 'FAIL  ') + name + (('  | ' + str(detail)) if detail and not ok else ''))


def expected_ranking(missing, done, mode):
    """The hero list worked out straight from data/pools_all.txt, independent of the page."""
    st = {n: [0, 0, 0] for n in HEROES}          # exclusive, flex on main list, extra list
    for line in open(data('pools_all.txt'), encoding='utf-8'):
        if not line.strip():
            continue
        slug, main, extra = line.rstrip('\n').split('|')
        main = [x for x in main.split(',') if x]
        extra = [x for x in extra.split(',') if x]
        if slug not in missing:
            continue
        if len(main) == 1 and not extra:
            st[FULL[main[0]]][0] += 1
        else:
            for a in main:
                st[FULL[a]][1] += 1
        for a in extra:
            st[FULL[a]][2] += 1
    shown = lambda n: st[n][0] + st[n][1] + (st[n][2] if mode == 'all' else 0)
    names = [n for n in HEROES if n not in done]
    names.sort(key=lambda n: (-shown(n), -st[n][0], -st[n][2], n))
    return [(n, shown(n)) for n in names]


async def table(pg):
    names = await pg.eval_on_selector_all('#rows .hero .name span', 'e=>e.map(x=>x.textContent)')
    vals = await pg.eval_on_selector_all('#rows .hero .val', 'e=>e.map(x=>+x.textContent)')
    return list(zip(names, vals))

async def saved(pg):
    return sorted(json.loads(await pg.evaluate("localStorage.getItem('mom-helper.missing.v1')||'[]'")))

async def feed(pg, path):
    await pg.set_input_files('#shotFile', path)
    await pg.wait_for_function("!document.getElementById('shotBtn').disabled", timeout=60000)


async def main():
    tmp = tempfile.mkdtemp()
    panel = Image.open(os.path.join(FIX, 'panel.png')).convert('RGB')
    shots = {'whole': os.path.join(FIX, 'panel.png')}
    for name, box in (('lower_part', (0, 718, panel.width, panel.height)),      # top of the collection outside the picture
                      ('last_row_cut', (0, 0, panel.width, 1328)),             # must be refused
                      ('first_column_cut', (48, 0, panel.width, panel.height))):  # must be refused
        shots[name] = os.path.join(tmp, name + '.png')
        panel.crop(box).save(shots[name])
    shots['not_a_grid'] = os.path.join(tmp, 'flat.png')
    Image.new('RGB', (800, 600), (30, 30, 30)).save(shots['not_a_grid'])

    async with async_playwright() as p:
        opts = {'args': ['--no-sandbox']} if hasattr(os, 'geteuid') and os.geteuid() == 0 else {}
        if os.environ.get('CHROME_PATH'):
            opts['executable_path'] = os.environ['CHROME_PATH']
        browser = await p.chromium.launch(**opts)
        ctx = await browser.new_context(viewport={'width': 1360, 'height': 1000})
        errors, requests = [], []
        async def block(route):
            requests.append(route.request.url)
            await route.abort()
        await ctx.route(re.compile(r'^https?://'), block)
        pg = await ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(URL)
        await pg.wait_for_timeout(900)

        # ---- the page loads whole
        n = await pg.evaluate(f"({{sv:document.querySelectorAll('#grid .sv').length, done:document.querySelectorAll('#heroes .hb').length, items:document.querySelectorAll('{POOLED}').length, offers:document.querySelectorAll('#offGrid .it').length, imgs:[...document.images].filter(i=>i.getAttribute('src')&&(!i.complete||!i.naturalWidth)).length}})")
        check('184 souvenirs, 31 heroes, 64 items, 27 offers, every picture decodes', n == {'sv': 184, 'done': 31, 'items': 64, 'offers': 27, 'imgs': 0}, n)

        # ---- ranking and the ticket, against an independent calculation
        b = COLLECTIONS['b']
        await pg.evaluate("s=>localStorage.setItem('mom-helper.missing.v1',JSON.stringify(s))", b)
        await pg.reload()
        await pg.wait_for_timeout(600)
        check('ranking, main list', await table(pg) == expected_ranking(set(b), set(), 'main'))
        for h in ('Invoker', 'Windranger'):
            await pg.click(f'.hb[aria-label="{h}"]')
        done = {'Invoker', 'Windranger'}
        check('ranking leaves out heroes marked done', await table(pg) == expected_ranking(set(b), done, 'main'))
        await pg.click('button[data-mode="all"]')
        got = await table(pg)
        check('ranking, main + extra list', got == expected_ranking(set(b), done, 'all'))
        tk = await pg.evaluate("[document.querySelector('.tk-name').textContent, +document.querySelector('.tk-num').textContent]")
        check('the ticket shows row 1 of the ranking', tuple(tk) == got[0], tk)
        await pg.click('button[data-mode="main"]')
        await pg.reload()
        await pg.wait_for_timeout(600)
        check('picks survive a reload', await saved(pg) == sorted(b) and await table(pg) == expected_ranking(set(b), done, 'main'))

        # ---- reading screenshots
        await pg.click('#clearAll')
        await feed(pg, shots['whole'])
        check('screenshot of the whole panel gives the known collection', await saved(pg) == sorted(b), len(await saved(pg)))
        order = await pg.evaluate("[...document.querySelectorAll('#grid .sv')].map(x=>x.getAttribute('aria-pressed')==='true')")
        check('grid is laid out like the game: owned first, missing after', order == sorted(order))
        await pg.click('#clearAll')
        await feed(pg, shots['lower_part'])
        check('lower part of the panel (all grey icons in view) gives the same collection', await saved(pg) == sorted(b))
        for name in ('last_row_cut', 'first_column_cut', 'not_a_grid'):
            await feed(pg, shots[name])
            kind = await pg.evaluate("document.getElementById('status').dataset.kind")
            check(f'{name}: refused and nothing changed', kind == 'bad' and await saved(pg) == sorted(b), kind)

        # ---- shop and antiques, against data/items
        pool = {i[1]: set(i[4]) for i in ITEMS if i[2] != 'offer'}
        slug_name = {i[0]: i[1] for i in ITEMS}
        gain = {n: set() for n in pool}              # heroes who get an item only as a part of one of their antiques
        for antique, routes in RECIPES.items():
            for route in routes:
                for ing in route:
                    base = re.sub(r' \u00d7\d+$', '', ing)
                    if base in pool:
                        gain[base] |= pool[slug_name[antique]] - pool[base]
        bad = []
        for i, hero in enumerate(HEROES):
            await pg.evaluate("i=>document.querySelectorAll('#shopHeroes .hb')[i].click()", i)
            bright = set(await pg.evaluate(f"[...document.querySelectorAll('{POOLED}')].filter(e=>!e.matches('.dim,.part')).map(e=>e.querySelector('span').textContent)"))
            part = set(await pg.evaluate(f"[...document.querySelectorAll('{POOLED}')].filter(e=>e.matches('.part')).map(e=>e.querySelector('span').textContent)"))
            if bright != {n for n, s in pool.items() if i in s} or part != {n for n in pool if i in gain[n]}:
                bad.append(hero)
            # every offer stays lit for every hero; the ones this hero gets as another item say so
            swapped = set(await pg.evaluate("[...document.querySelectorAll('#offGrid .it')].filter(e=>e.matches('.swap')).map(e=>e.querySelector('span').textContent)"))
            dimmed = await pg.evaluate("document.querySelectorAll('#offGrid .it.dim').length")
            if dimmed or swapped != {slug_name[o] for o, by in OFFERS['swap'].items() if hero in by}:
                bad.append(hero + ' (offers)')
        check('shop: every hero shows exactly its own items, parts and offer swaps', not bad, bad)
        bad = []
        names = await pg.evaluate(f"[...document.querySelectorAll('{POOLED}')].map(e=>e.querySelector('span').textContent)")
        for k, name in enumerate(names):
            await pg.evaluate(f"k=>document.querySelectorAll('{POOLED}')[k].click()", k)
            lit = set(await pg.evaluate("[...document.querySelectorAll('#shopHeroes .hb')].map((e,i)=>e.classList.contains('dim')?-1:i).filter(i=>i>=0)"))
            if lit != pool[name] | gain[name]:
                bad.append(name)
        check('shop: every item lights exactly the heroes who can get it', not bad and set(names) == set(pool), bad)
        bad = []
        names = await pg.evaluate("[...document.querySelectorAll('#offGrid .it')].map(e=>e.querySelector('span').textContent)")
        for k, name in enumerate(names):
            await pg.evaluate("k=>document.querySelectorAll('#offGrid .it')[k].click()", k)
            got = await pg.evaluate("[...document.querySelectorAll('#shopHeroes .hb')].map(e=>e.classList.contains('dim')?'dim':e.classList.contains('swap')?'swap':'lit')")
            swap = OFFERS['swap'].get(OFFERS['items'][k], {})
            if got != ['swap' if h in swap else 'lit' for h in HEROES]:
                bad.append(name)
        check('offers: every offer lights every hero, and marks the heroes who get another item', not bad and names == [slug_name[o] for o in OFFERS['items']], bad)

        # ---- what each item does, and each souvenir's upgrades
        sig = await pg.evaluate("ITEMS.map(x=>{const f=ITEM_FX[x[0]];const n=((f[0]+' '+f[1]).match(/\\d+(?:\\.\\d+)?/g)||[]).map(Number);return n.length+':'+Math.round(n.reduce((a,b)=>a+b,0)*100)/100}).join(',')")
        check('every item text carries the same numbers as the source', sig == ITEM_SIG)
        await pg.click('#offGrid .it', button='right')
        card = await pg.evaluate("[!document.getElementById('sheet').hidden, document.getElementById('sheetName').textContent, document.getElementById('sheetText').textContent]")
        first = ITEMS[[i[0] for i in ITEMS].index(OFFERS['items'][0])]
        check('right-clicking an item opens its card', card[0] and card[1] == first[1] and FX[first[0]][1] in card[2], card)
        rows = await pg.evaluate("SV.map((s,i)=>{cells[i].dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}));return [s[0],[...document.querySelectorAll('#sheet .ups tbody')].map(b=>[...b.rows].map(r=>[...r.cells].map(c=>c.textContent)))]})")
        want = {k: [[[r[0]] + [r[i + 1] or '\u2014' for i in range(4) if any(x[i + 1] for g in v for x in g)] for r in g] for g in v] for k, v in UPGRADES.items()}
        check('every souvenir card shows its upgrades, rarity by rarity', dict(rows) == want, [k for k, v in rows if want.get(k) != v][:5])
        await pg.keyboard.press('Escape')

        # ---- descriptions
        sig = await pg.evaluate("SV.map(x=>{const n=((DESC[x[0]]||'').match(/\\d+(?:\\.\\d+)?/g)||[]).map(Number);return n.length+':'+Math.round(n.reduce((a,b)=>a+b,0)*100)/100}).join(',')")
        check('every souvenir description carries the same numbers as the source', sig == SIG)

        check('no outside requests', not requests, requests[:3])
        check('no script errors', not errors, errors[:3])
        check('no sideways scrolling at desktop width', not await pg.evaluate('document.documentElement.scrollWidth>innerWidth'))
        phone = await browser.new_page(viewport={'width': 375, 'height': 812})
        await phone.goto(URL)
        await phone.wait_for_timeout(600)
        check('no sideways scrolling at phone width', not await phone.evaluate('document.documentElement.scrollWidth>innerWidth'))
        await browser.close()

    print(f'\n{sum(results)} of {len(results)} checks passed')
    sys.exit(0 if all(results) else 1)

asyncio.run(main())
