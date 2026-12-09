#!/usr/bin/env python3
"""Give everyday words that have no Chinese gloss a machine translation of their English JMdict glosses.

Runs at build time with an open-source offline model (Argos Translate en->zh, CTranslate2), so the app
stays offline and uses no paid service. Results go to e.mz and are labelled as machine translation in the app.

usage: mt_glosses.py dict.db
"""
import io, json, os, re, sqlite3, sys, time, urllib.request, zipfile

INDEX = 'https://raw.githubusercontent.com/argosopentech/argospm-index/main/index.json'


def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'furigana-build'})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def load_model(work):
    idx = json.loads(fetch(INDEX))
    pk = [p for p in idx if p.get('from_code') == 'en' and p.get('to_code') == 'zh']
    if not pk:
        raise SystemExit('no en->zh package in the Argos index')
    pk.sort(key=lambda p: str(p.get('package_version', '')), reverse=True)
    data = None
    for link in pk[0].get('links', []):
        try:
            data = fetch(link)
            print('model from', link, len(data) // 1_000_000, 'MB', file=sys.stderr)
            break
        except Exception as e:
            print('download failed', link, e, file=sys.stderr)
    if not data:
        raise SystemExit('could not download the model')
    zipfile.ZipFile(io.BytesIO(data)).extractall(work)
    model_dir = sp_path = None
    for root, dirs, files in os.walk(work):
        if 'model.bin' in files and model_dir is None:
            model_dir = root
        for f in files:
            if f.endswith('.model') and 'sentencepiece' in f and sp_path is None:
                sp_path = os.path.join(root, f)
    if not model_dir or not sp_path:
        raise SystemExit(f'unexpected package layout: {model_dir} {sp_path}')
    return model_dir, sp_path


def main(db_path):
    import ctranslate2, sentencepiece
    try:
        from opencc import OpenCC
        cc = OpenCC('t2s')
    except Exception:
        cc = None
    t0 = time.time()
    db = sqlite3.connect(db_path)
    zw = {r[0] for r in db.execute('SELECT DISTINCT word FROM z')}
    todo = []
    for i, kj, kn, s in db.execute('SELECT id,kj,kn,s FROM e WHERE c=1'):
        forms = json.loads(kj) + json.loads(kn)
        if any(f in zw for f in forms):
            continue
        senses = json.loads(s)
        gl = []
        # one line per sense, glosses together, so the model sees them as context for each other
        for sense in senses[:2]:
            parts = [re.sub(r'\s*\(.*?\)\s*', ' ', g).strip() for g in sense[1][:3]]
            line = '; '.join(p for p in parts if p and len(p) < 50)
            if line and line not in gl:
                gl.append(line)
        if gl:
            todo.append((i, gl))
    print(f'{len(todo)} common words need a Chinese gloss', file=sys.stderr)
    model_dir, sp_path = load_model('/tmp/argos')
    sp = sentencepiece.SentencePieceProcessor(model_file=sp_path)
    tr = ctranslate2.Translator(model_dir, device='cpu', compute_type='int8', inter_threads=2, intra_threads=max(1, (os.cpu_count() or 2) // 2))
    flat = sorted({g for _, gl in todo for g in gl})
    out = {}
    B = 64
    for k in range(0, len(flat), B):
        batch = flat[k:k + B]
        toks = [sp.encode(x, out_type=str) for x in batch]
        res = tr.translate_batch(toks, beam_size=2, max_decoding_length=48)
        for src, r in zip(batch, res):
            t = sp.decode(r.hypotheses[0]).replace('\u2581', '').strip().strip('。.')
            t = re.sub(r'\s*;\s*', '；', t)
            out[src] = cc.convert(t) if cc else t
        if k % (B * 50) == 0:
            print(f'  {k}/{len(flat)}', file=sys.stderr)
    n = 0
    for i, gl in todo:
        zs = []
        for g in gl:
            t = out.get(g, '')
            if t and t not in zs and not re.search(r'[A-Za-z]{3,}', t):
                zs.append(t)
        if zs:
            db.execute('UPDATE e SET mz=? WHERE id=?', (json.dumps(zs, ensure_ascii=False), i))
            n += 1
    db.execute("INSERT OR REPLACE INTO meta VALUES('mt_entries', ?)", (str(n),))
    db.commit()
    db.execute('VACUUM')
    db.close()
    sample = [(gl, [out.get(g) for g in gl]) for _, gl in todo[:40:2]]
    print(json.dumps(sample, ensure_ascii=False), file=sys.stderr)
    print(f'machine-translated glosses for {n} words in {time.time() - t0:.0f}s', file=sys.stderr)


if __name__ == '__main__':
    main(sys.argv[1])
