"""Builds index.html, the one file GitHub Pages serves.

Run from the repository root:  python build.py
It fills the placeholders in src/template.html with the data in data/ and the
screenshot reader in src/shot_core.js. Never edit index.html by hand.
"""
import os
os.chdir(os.path.dirname(os.path.abspath(__file__)))
import json
ALL=['AW','Axe','BB','CM','DS','Dawn','Daz','Gyro','Hood','Inv','KotL','Kez','Kun','Largo','LC','Lina','Marci','Mars','Mir','Mue','Ora','Snap','Snip','SB','Tech','Timb','Troll','Ursa','Veno','VS','WR']
FULL={'AW':'Arc Warden','Axe':'Axe','BB':'Bex & Bogg','CM':'Crystal Maiden','DS':'Dark Seer','Dawn':'Dawnbreaker','Daz':'Dazzle','Gyro':'Gyrocopter','Hood':'Hoodwink','Inv':'Invoker','KotL':'Keeper of the Light','Kez':'Kez','Kun':'Kunkka','Largo':'Largo','LC':'Legion Commander','Lina':'Lina','Marci':'Marci','Mars':'Mars','Mir':'Mirana','Mue':'Muerta','Ora':'Oracle','Snap':'Snapfire','Snip':'Sniper','SB':'Spirit Breaker','Tech':'Techies','Timb':'Timbersaw','Troll':'Troll Warlord','Ursa':'Ursa','Veno':'Venomancer','VS':'Void Spirit','WR':'Windranger'}
special={'Timbersaw':'shredder','Windranger':'windrunner','Bex & Bogg':'bex'}
names=sorted(FULL.values()); hidx={n:i for i,n in enumerate(names)}
heroes=[[n, special.get(n,n.lower().replace(' ','_'))] for n in names]
slug2name=dict(l.rstrip('\n').split('|') for l in open('data/slug_order.txt',encoding='utf-8') if l.strip())
slug2name['counter-helix']='Axe (Counter Helix)'
rows=[]
for l in open('data/pools_all.txt',encoding='utf-8'):
    if not l.strip(): continue
    slug,m,f=l.rstrip('\n').split('|')
    rows.append([slug, slug2name[slug], sorted(hidx[FULL[a]] for a in m.split(',') if a), sorted(hidx[FULL[a]] for a in f.split(',') if a)])
rows.sort(key=lambda r: r[0].replace('-','~'))      # in-game order
src=json.load(open('data/embed_src.json',encoding='utf-8'))
assert len(rows)==184 and set(r[0] for r in rows)==set(src['icon']) and set(h[1] for h in heroes)==set(src['hero'])
t=open('src/template.html',encoding='utf-8').read()
dump=lambda o: json.dumps(o,ensure_ascii=False,separators=(',',':')).replace('</','<\\/')
for ph,val in (('/*__HEROES__*/[]',heroes),('/*__SV__*/[]',rows),('/*__ICONSRC__*/{}',{r[0]:src['icon'][r[0]] for r in rows}),('/*__HEROSRC__*/{}',src['hero'])):
    assert t.count(ph)==1, ph; t=t.replace(ph,dump(val))
core=open('src/shot_core.js',encoding='utf-8').read().split("if (typeof module !== 'undefined')")[0].rstrip()
fonts=json.load(open('data/fonts.json',encoding='utf-8'))
face=lambda fam,w,k: "@font-face { font-family: '%s'; font-weight: %d; font-style: normal; font-display: swap; src: url(%s) format('woff2'); }" % (fam,w,fonts[k])
assert t.count('/*__FONTS__*/')==1
t=t.replace('/*__FONTS__*/', '\n  '.join([face('Rozha One',400,'display'),face('Barlow',400,'text400'),face('Barlow',600,'text600'),face('Barlow Condensed',600,'label600')]))
items=json.load(open('data/items/page_items.json',encoding='utf-8')); isrc=json.load(open('data/items/item_icons.json',encoding='utf-8'))
fx=json.load(open('data/items/item_fx.json',encoding='utf-8')); offers=json.load(open('data/items/offers.json',encoding='utf-8'))
assert len(items)==80 and all(i[0] in isrc and i[0] in fx for i in items) and t.count('/*__ITEMS__*/[]')==1 and t.count('/*__ITEMSRC__*/{}')==1
assert {i[0] for i in items if i[2]=='offer'} <= set(offers['items']) and set(offers['items']) <= {i[0] for i in items}
for ph,val in (('/*__ITEMFX__*/{}',fx),('/*__OFFERS__*/{}',offers),('/*__UPGRADES__*/{}',json.load(open('data/desc/upgrades.json',encoding='utf-8')))):
    assert t.count(ph)==1, ph; t=t.replace(ph,dump(val))
desc=json.load(open('data/desc/desc.json',encoding='utf-8')); assert len(desc)==184 and t.count('/*__DESC__*/{}')==1
t=t.replace('/*__DESC__*/{}',json.dumps(desc,ensure_ascii=False,separators=(',',':')))
assert t.count('/*__RECIPES__*/{}')==1
t=t.replace('/*__RECIPES__*/{}',json.dumps(json.load(open('data/items/recipes.json',encoding='utf-8')),ensure_ascii=False,separators=(',',':')))
t=t.replace('/*__ITEMS__*/[]',json.dumps(items,ensure_ascii=False,separators=(',',':'))).replace('/*__ITEMSRC__*/{}',json.dumps(isrc,separators=(',',':')))
assert t.count('/*__SHOTCORE__*/')==1 and t.count('__SAMPLE__')==1
t=t.replace('/*__SHOTCORE__*/',core).replace('__SAMPLE__',open('data/sample_uri.txt',encoding='utf-8').read().strip())
open('index.html','w',encoding='utf-8',newline='\n').write(t)   # LF on every OS, so the build is byte-identical
print('souvenirs',len(rows),'heroes',len(heroes),'| index.html KB',round(len(t.encode())/1024))
print('first in-game order:',[r[1] for r in rows[:6]],'...',[r[1] for r in rows[-4:]])
