#!/usr/bin/env python3
"""Assemble the web version of 日语注音 into one static folder (served by GitHub Pages).

  out/index.html, core.js, app.js      the same page and logic as the Android app
  out/web.js, sw.js, manifest          the browser bridge, offline cache, install info
  out/kuromoji/                        Kuromoji.js + IPADIC (same dictionary the Android app uses)
  out/d1/k|e|r|x/NNN.json + meta.json  the offline dictionary, split so a lookup fetches ~10 KB

usage: build_web.py --db dict.db --kuromoji path/to/kuromoji-package --out jp
"""
import argparse, json, os, re, shutil, sqlite3, sys
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # furigana/
ASSETS = os.path.join(ROOT, 'app', 'src', 'main', 'assets')
WEB = os.path.join(ROOT, 'web')
NK, NE, NR, NX = 2048, 2048, 512, 512


def fnv(s):
    h = 0x811c9dc5
    for b in s.encode('utf-8'):
        h ^= b
        h = (h * 0x01000193) & 0xffffffff
    return h


def dump(folder, n, buckets):
    os.makedirs(folder, exist_ok=True)
    total = 0
    for i in range(n):
        data = json.dumps(buckets.get(i, {}), ensure_ascii=False, separators=(',', ':'))
        with open(os.path.join(folder, f'{i:03x}.json'), 'w', encoding='utf-8') as f:
            f.write(data)
        total += len(data.encode('utf-8'))
    return total


def build_data(db_path, out):
    db = sqlite3.connect(db_path)
    k = defaultdict(dict)        # shard -> key -> {"i": [ids], "z": [[w, r, glosses]]}
    e = defaultdict(dict)        # shard -> id -> [kj, kn, c, senses, mz]
    rz = defaultdict(dict)       # shard -> chinese item -> [[w, r, glosses]]
    rx = defaultdict(dict)       # shard -> english gloss -> [ids]

    def kput(key, field, val, limit):
        b = k[fnv(key) % NK].setdefault(key, {})
        lst = b.setdefault(field, [])
        if val not in lst and len(lst) < limit:
            lst.append(val)

    rows = db.execute('SELECT id,kj,kn,c,s,mz FROM e ORDER BY c DESC, id').fetchall()
    common, reads = {}, defaultdict(set)      # for ranking and modern readings in the reverse index
    for i, kj, kn, c, s, mz in rows:
        kj, kn, s = json.loads(kj), json.loads(kn), json.loads(s)
        for t in kj + kn:
            common[t] = max(common.get(t, 0), c)
            reads[t].update(kn)
        rec = [kj, kn, c, s]
        if mz:
            rec.append(json.loads(mz))
        e[i % NE][i] = rec
        for t in kj + kn:
            kput(t, 'i', i, 20)
        senses = s[:3] if c else s[:1]
        for sense in senses:
            for g in (sense[1] if c else sense[1][:1]):
                key = re.sub(r'\s*\(.*?\)\s*', ' ', g).strip().lower()
                key = re.sub(r'^to\s+', '', key)
                if key and len(key) < 40:
                    b = rx[fnv(key) % NX].setdefault(key, [])
                    if i not in b and len(b) < 30:
                        b.append(i)

    for w, r, g in db.execute('SELECT word,r,g FROM z'):
        gl = json.loads(g)
        row = [w, r or '', gl[:6]]
        kput(w, 'z', row, 12)
        if r and r != w:
            kput(r, 'z', row, 12)
        items = set()
        for x in gl[:6]:
            if len(x) <= 10:
                items.add(x)
            for it in re.split(r'[,，;；、]', x):
                it = re.sub(r'[（(].*?[)）]', '', it).strip()
                if it:
                    items.add(it)
        rr = r if r and r != w and (not reads.get(w) or r in reads[w]) else ''
        short = [w, rr, gl[:2], common.get(w, 0)]
        for it in items:
            if len(it) > 10:
                continue
            b = rz[fnv(it) % NR].setdefault(it, [])
            old = next((z for z in b if z[0] == w), None)
            if old is None:
                if len(b) < 30:
                    b.append(short)
            elif not old[1] and rr:
                old[1] = rr

    data = os.path.join(out, 'd1')
    if os.path.exists(data):
        shutil.rmtree(data)
    sizes = {
        'k': dump(os.path.join(data, 'k'), NK, k),
        'e': dump(os.path.join(data, 'e'), NE, e),
        'r': dump(os.path.join(data, 'r'), NR, rz),
        'x': dump(os.path.join(data, 'x'), NX, rx),
    }
    meta = dict(db.execute('SELECT name,value FROM meta').fetchall())
    meta.update({'nk': NK, 'ne': NE, 'nr': NR, 'nx': NX})
    with open(os.path.join(data, 'meta.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, ensure_ascii=False)
    print('data sizes (MB):', {a: round(b / 1e6, 1) for a, b in sizes.items()}, file=sys.stderr)


def build_page(out, kuromoji_pkg):
    os.makedirs(out, exist_ok=True)
    for f in ('core.js', 'app.js'):
        shutil.copy(os.path.join(ASSETS, f), os.path.join(out, f))
    for f in ('web.js', 'sw.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-mask.png'):
        shutil.copy(os.path.join(WEB, f), os.path.join(out, f))
    html = open(os.path.join(ASSETS, 'index.html'), encoding='utf-8').read()
    head = ('<meta name="theme-color" content="#2340b8">\n<link rel="manifest" href="manifest.webmanifest">\n'
            '<link rel="icon" href="icon-192.png">\n<meta name="description" content="日语注音：汉字标假名、中文意思、词性和打字按键；中文/英文翻译成日语">\n')
    html = html.replace('</title>\n', '</title>\n' + head, 1)
    html = html.replace('<script src="core.js"></script>', '<script src="kuromoji/kuromoji.js"></script>\n<script src="web.js"></script>\n<script src="core.js"></script>', 1)
    with open(os.path.join(out, 'index.html'), 'w', encoding='utf-8') as f:
        f.write(html)
    kd = os.path.join(out, 'kuromoji')
    os.makedirs(os.path.join(kd, 'dict'), exist_ok=True)
    shutil.copy(os.path.join(kuromoji_pkg, 'build', 'kuromoji.js'), os.path.join(kd, 'kuromoji.js'))
    for f in os.listdir(os.path.join(kuromoji_pkg, 'dict')):
        shutil.copy(os.path.join(kuromoji_pkg, 'dict', f), os.path.join(kd, 'dict', f))
    lic = os.path.join(kuromoji_pkg, 'LICENSE-2.0.txt')
    if os.path.exists(lic):
        shutil.copy(lic, os.path.join(kd, 'LICENSE-2.0.txt'))


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--db')
    ap.add_argument('--kuromoji', required=True)
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    build_page(a.out, a.kuromoji)
    if a.db:
        build_data(a.db, a.out)
