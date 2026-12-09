#!/usr/bin/env python3
"""Build the app's offline dictionary (SQLite) from two free sources.

  JMdict (EDRDG, CC BY-SA 4.0)   via scriptin/jmdict-simplified, English glosses + part of speech
  Chinese Wiktionary (CC BY-SA)  via kaikki.org wiktextract, Japanese entries with Chinese glosses

usage: build_dict.py --jmdict jmdict-eng.json --zh zh-ja.jsonl[.gz] --out dict.db
"""
import argparse, gzip, json, re, sqlite3, sys, time

KANA = re.compile(r'^[ぁ-ゟ゠-ヿー・]+$')


def kata2hira(s):
    return ''.join(chr(ord(c) - 0x60) if 0x30a1 <= ord(c) <= 0x30f6 else c for c in s)


def is_kana(s):
    return bool(s) and bool(KANA.match(s))


def open_text(path):
    if path.endswith('.gz'):
        return gzip.open(path, 'rt', encoding='utf-8')
    return open(path, encoding='utf-8')


def apply_ruby(text, ruby):
    """Rebuild a kana reading from a form and its ruby pairs, e.g. 食べる + [[食,た]] -> たべる."""
    out, i = '', 0
    for pair in ruby or []:
        if not isinstance(pair, (list, tuple)) or len(pair) < 2:
            return None
        base, rt = pair[0], pair[1]
        j = text.find(base, i)
        if j < 0:
            return None
        out += text[i:j] + rt
        i = j + len(base)
    out += text[i:]
    return out if is_kana(out) else None


def load_jmdict(path):
    with open(path, encoding='utf-8') as f:
        data = json.load(f)
    rows = []
    for w in data['words']:
        kanji = [k['text'] for k in w.get('kanji', [])]
        kana = [k['text'] for k in w.get('kana', [])]
        common = int(any(k.get('common') for k in w.get('kanji', []) + w.get('kana', [])))
        senses, prev = [], []
        ng, ns = (4, 6) if common else (3, 3)          # keep rare words short: the database ships inside the APK
        for s in w.get('sense', []):
            pos = s.get('partOfSpeech') or prev
            prev = pos
            gl = [g['text'] for g in s.get('gloss', []) if g.get('lang', 'eng') == 'eng'][:ng]
            if gl:
                senses.append([pos, gl])
        if not senses or not kana:
            continue
        rows.append((int(w['id']), kanji, kana, common, senses[:ns]))
    return rows


GLOSS_JUNK = re.compile(r'\s+')
LANG_JA = re.compile(r'"lang_code":\s*"ja"')


def clean_gloss(g, cc):
    g = GLOSS_JUNK.sub(' ', g).strip(' ;；。')
    g = g.replace('()', '').replace('（）', '')
    if not g or len(g) > 60 or '【' in g or '】' in g:
        return ''
    return cc.convert(g) if cc else g


def load_zh(path, cc):
    """One pass over the Chinese Wiktionary data.

    Japanese entries give Chinese glosses directly. Chinese entries list Japanese words in their
    translation tables, which gives a Chinese meaning for many common Japanese words the first
    source lacks (新しい <- 新的, 行く <- 去)."""
    entries = []          # (word, set(readings), pos, [glosses], [redirect targets])
    trans = {}            # japanese word -> [chinese gloss]
    seen_lines = kept = tr_n = 0
    with open_text(path) as f:
        for line in f:
            seen_lines += 1
            if not LANG_JA.search(line):
                continue
            try:
                d = json.loads(line)
            except ValueError:
                continue
            lc = d.get('lang_code')
            if lc in ('zh', 'cmn') and d.get('translations'):
                head = d.get('word') or ''
                if not head or len(head) > 12:
                    continue
                zw = cc.convert(head) if cc else head
                for t in d['translations']:
                    if not isinstance(t, dict) or t.get('lang_code') != 'ja':
                        continue
                    for w in re.split(r'[,，、/；;]', t.get('word') or ''):
                        w = re.sub(r'[（(].*?[)）]', '', w).strip()
                        if not w or len(w) > 20 or re.search(r'[A-Za-z0-9]', w):
                            continue
                        sense = (t.get('sense') or '').strip()
                        sense = cc.convert(sense) if (cc and sense) else sense
                        g = zw if not sense or len(sense) > 14 or sense == zw else f'{zw}（{sense}）'
                        lst = trans.setdefault(w, [])
                        if g not in lst and len(lst) < 8:
                            lst.append(g)
                            tr_n += 1
                continue
            if lc != 'ja':
                continue
            word = d.get('word') or ''
            if not word or len(word) > 40:
                continue
            reads = set()
            if is_kana(word):
                reads.add(word)
            for fm in d.get('forms', []) or []:
                t = fm.get('form', '')
                if fm.get('ruby'):
                    r = apply_ruby(t, fm['ruby'])
                    if r and (t == word or not reads):
                        reads.add(r)
                elif is_kana(t) and 'romanization' not in (fm.get('tags') or []):
                    reads.add(t)
            gl, red = [], []
            for s in d.get('senses', []) or []:
                for key in ('form_of', 'alt_of'):
                    for x in s.get(key, []) or []:
                        if isinstance(x, dict) and x.get('word'):
                            red.append(x['word'])
                g = s.get('glosses') or s.get('raw_glosses') or []
                if g:
                    txt = clean_gloss(g[-1], cc)
                    if txt and txt not in gl:
                        gl.append(txt)
            if not gl and not red:
                continue
            kept += 1
            entries.append((word, reads, d.get('pos', ''), gl[:8], red[:3]))
    print(f'zh: read {seen_lines} lines, kept {kept} Japanese entries, {tr_n} translations for {len(trans)} Japanese words', file=sys.stderr)
    return entries, trans


def resolve_redirects(entries):
    by_word = {}
    for e in entries:
        by_word.setdefault(e[0], []).append(e)
    out = []
    for word, reads, pos, gl, red in entries:
        if red:
            for tgt in red:
                for te in by_word.get(tgt, []):
                    # a kana page pointing to its kanji page also tells us the kanji word's reading
                    if is_kana(word) and not te[1]:
                        te[1].add(word)
                    if not gl:
                        gl = [g for g in te[3]]
        if gl:
            out.append((word, reads, pos, gl, red))
    return out


def merge_zh(entries, trans):
    """One record per Japanese word: all readings, all glosses (Wiktionary entry first, then translations)."""
    words = {}
    for word, reads, pos, gl, red in entries:
        rec = words.setdefault(word, {'r': set(), 'pos': pos, 'g': []})
        rec['r'] |= reads
        for g in gl:
            if g not in rec['g']:
                rec['g'].append(g)
    for w, gl in trans.items():
        rec = words.setdefault(w, {'r': {w} if is_kana(w) else set(), 'pos': '', 'g': []})
        for g in gl:
            if g not in rec['g']:
                rec['g'].append(g)
    return words


def build(args):
    t0 = time.time()
    cc = None
    try:
        from opencc import OpenCC
        cc = OpenCC('t2s')
    except Exception as e:  # pragma: no cover
        print('OpenCC not available, keeping traditional characters:', e, file=sys.stderr)

    jm = load_jmdict(args.jmdict)
    print(f'jmdict: {len(jm)} entries', file=sys.stderr)
    zh = {}
    if args.zh:
        ents, trans = load_zh(args.zh, cc)
        zh = merge_zh(resolve_redirects(ents), trans)
    print(f'zh: {len(zh)} Japanese words with Chinese glosses', file=sys.stderr)

    db = sqlite3.connect(args.out)
    db.executescript('''
      PRAGMA page_size=4096;
      DROP TABLE IF EXISTS e; DROP TABLE IF EXISTS k; DROP TABLE IF EXISTS z; DROP TABLE IF EXISTS meta;
      CREATE TABLE e(id INTEGER PRIMARY KEY, kj TEXT, kn TEXT, c INTEGER, s TEXT, mz TEXT);
      CREATE TABLE k(key TEXT, id INTEGER);
      CREATE TABLE z(word TEXT, r TEXT, pos TEXT, g TEXT);
      CREATE TABLE meta(name TEXT PRIMARY KEY, value TEXT);
    ''')
    db.executemany('INSERT INTO e(id,kj,kn,c,s) VALUES(?,?,?,?,?)',
                   [(i, json.dumps(kj, ensure_ascii=False), json.dumps(kn, ensure_ascii=False), c,
                     json.dumps(s, ensure_ascii=False, separators=(',', ':'))) for i, kj, kn, c, s in jm])
    keys = set()
    for i, kj, kn, c, s in jm:
        for t in kj + kn:
            keys.add((t, i))
    db.executemany('INSERT INTO k VALUES(?,?)', sorted(keys))
    zrows = []
    for word, rec in zh.items():
        g = json.dumps(rec['g'][:10], ensure_ascii=False)
        for r in sorted(rec['r']) or ['']:
            zrows.append((word, r, rec['pos'], g))
    db.executemany('INSERT INTO z VALUES(?,?,?,?)', zrows)
    db.executescript('CREATE INDEX k_key ON k(key); CREATE INDEX z_word ON z(word); CREATE INDEX z_r ON z(r);')
    # how many everyday words (JMdict "common") get a Chinese meaning
    zw = set(zh)
    common = [x for x in jm if x[3]]
    hit = sum(1 for x in common if any(t in zw for t in x[1] + x[2]))
    print(f'common JMdict entries with Chinese glosses: {hit}/{len(common)}', file=sys.stderr)
    meta = {'jmdict_entries': len(jm), 'zh_entries': len(zh), 'zh_rows': len(zrows),
            'built': time.strftime('%Y-%m-%d'), 'jmdict_version': args.jmdict_version or ''}
    db.executemany('INSERT INTO meta VALUES(?,?)', [(k, str(v)) for k, v in meta.items()])
    db.commit()
    db.execute('VACUUM')
    db.close()
    print(json.dumps(meta, ensure_ascii=False), f'{time.time() - t0:.1f}s', file=sys.stderr)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--jmdict', required=True)
    ap.add_argument('--zh')
    ap.add_argument('--out', required=True)
    ap.add_argument('--jmdict-version')
    build(ap.parse_args())
