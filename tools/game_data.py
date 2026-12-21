"""Reads Midway of Madness data straight from a Dota 2 install.

    pip install vpk keyvalues3 lz4
    python tools/game_data.py ["C:/Program Files (x86)/Steam/steamapps/common/dota 2 beta"]

It checks the souvenir, shop and antique pools in data/ against the game's own
item pool file, prints every difference, and rewrites data/items/offers.json
(the limited-time offers). Run it after a patch, before trusting other sources.
"""
import ast, json, os, re, struct, sys
import vpk
from keyvalues3 import binaryreader, MemoryBuffer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GAME = (sys.argv[1] if len(sys.argv) > 1 else 'C:/Program Files (x86)/Steam/steamapps/common/dota 2 beta') + '/game'
pak = vpk.open(GAME + '/dota/pak01_dir.vpk')


def plain(v):
    if isinstance(v, dict): return {k: plain(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)): return [plain(x) for x in v]
    return plain(v.value) if hasattr(v, 'value') and not isinstance(v, (int, float, str)) else v


def vdata(path):
    """The DATA block of a compiled Source 2 resource, decoded."""
    b = pak.get_file(path).read()
    _, _, _, off, n = struct.unpack_from('<IHHII', b, 0)
    for i in range(n):
        p = 8 + off + 12 * i
        kind, rel, size = struct.unpack_from('<4sII', b, p)
        if kind == b'DATA':
            return plain(binaryreader.read_valve_keyvalue3(MemoryBuffer(b[p + 4 + rel:p + 4 + rel + size])))
    raise ValueError('no DATA block in ' + path)


def names(text):
    out = {}
    for m in re.finditer(r'"DOTA_Tooltip_[Aa]bility_(item_[a-z0-9_]+)"\s+"([^"]*)"', text):
        out.setdefault(m.group(1), m.group(2))
    return out


NAME = names(pak.get_file('resource/localization/abilities_english.txt').read().decode('utf-8-sig'))
NAME.update(names(open(GAME + '/dota_addons/dark_carnival/resource/addon_english.txt', encoding='utf-8-sig').read()))
NAME['item_dagon_5'] = 'Dagon (level 5)'
pools = {k: v for k, v in vdata('scripts/dark_carnival_game_mode_item_pool.vdata_c').items() if isinstance(v, dict)}
mode = vdata('scripts/dark_carnival_game_mode.vdata_c')['dark_carnival_act2']

src = open(os.path.join(ROOT, 'build.py'), encoding='utf-8').read()
FULL = ast.literal_eval(re.search(r'^FULL=(\{.*\})$', src, re.M).group(1))
special = ast.literal_eval(re.search(r'^special=(\{.*\})$', src, re.M).group(1))
HEROES = sorted(FULL.values())
hero_of = {special.get(n, n.lower().replace(' ', '_')): n for n in HEROES}   # game key -> our name
assert set(hero_of) == set(pools), set(hero_of) ^ set(pools)
data = lambda *p: os.path.join(ROOT, 'data', *p)
diffs = 0


def report(what, ours, game):
    global diffs
    if ours != game:
        diffs += 1
        print(f'{what}: only here {sorted(ours - game)}, only in the game {sorted(game - ours)}')


def holders(lst, key):
    return {hero_of[h] for h, v in pools.items() if key in v[lst]['m_vecItemNames']}


# souvenirs: main list and extra list
slug_of = {v: k for k, v in (l.rstrip('\n').split('|') for l in open(data('slug_order.txt'), encoding='utf-8') if l.strip())}
game_sv = {r for v in pools.values() for lst in ('m_Souvenirs', 'm_FlexSouvenirPool') for r in v[lst]['m_vecItemNames']}
for l in open(data('pools_all.txt'), encoding='utf-8'):
    if not l.strip(): continue
    slug, m, f = l.rstrip('\n').split('|')
    key = next((r for r in game_sv if slug_of.get(NAME.get(r)) == slug or (slug == 'counter-helix' and r.endswith('counter_helix'))), None)
    if not key:
        diffs += 1; print('souvenir not in the game pools:', slug); continue
    report(slug + ' main list', {FULL[a] for a in m.split(',') if a}, holders('m_Souvenirs', key))
    report(slug + ' extra list', {FULL[a] for a in f.split(',') if a}, holders('m_FlexSouvenirPool', key))

# shop items and antiques
items = json.load(open(data('items', 'page_items.json'), encoding='utf-8'))
key_of = {}
for slug, name, kind, gold, pos in items:
    lst = {'shop': 'm_Items', 'antique': 'm_Antiques'}.get(kind)
    keys = [k for k, n in NAME.items() if n == name]
    key_of[name] = keys
    if not lst: continue
    key = next((k for k in keys if any(k in v[lst]['m_vecItemNames'] for v in pools.values())), None)
    report(f'{name} ({kind})', {HEROES[p] for p in pos}, holders(lst, key) if key else set())
for lst in ('m_Items', 'm_Antiques'):
    for key in sorted({k for v in pools.values() for k in v[lst]['m_vecItemNames']}):
        if not any(key in ks for ks in key_of.values()):
            diffs += 1; print('in the game pools, not here:', key, NAME.get(key))

# limited-time offers: any hero, one shop slot, some heroes get an upgraded item instead
slug_by_name = {i[1]: i[0] for i in items}
def our_slug(key):
    s = slug_by_name.get(NAME.get(key))
    if not s: sys.exit(f'{key} ({NAME.get(key)}) is offered but not in data/items/page_items.json: add it first')
    return s
offers = {
    'discount': mode['m_flLimitedTimeOfferPriceDiscount'],
    'items': [our_slug(k) for k in mode['m_LimitedTimeOfferItems']['m_vecItemNames']],
    'swap': {our_slug(k): {hero_of[h.replace('npc_dota_hero_', '')]: our_slug(to) for h, to in v['m_mapHeroToUpgrade'].items()}
             for k, v in mode['m_mapLimitedTimeOfferUpgrades'].items()},
}
json.dump(offers, open(data('items', 'offers.json'), 'w', encoding='utf-8', newline='\n'), ensure_ascii=False, indent=1)
print(f"offers.json: {len(offers['items'])} offers, {offers['discount']}% off, swaps for {', '.join(offers['swap'])}")
print('differences from the game:', diffs)
