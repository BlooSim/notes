// Chat UI. Offline work (tokens, dictionary) is synchronous through window.JP;
// slow work (translation, OCR, model download) answers through window.onCb(id, json).
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const JP = window.JP;
  const log = $('#log'), q = $('#q');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const S = { mode: 'auto', keys: true, jaFirst: 'offline', engine: 'google', keepH: 'all' };
  let H = [];            // history: [{t:'u',text,img} | card]
  const cards = {};      // id -> card data
  let seq = 0;

  // ---------- bridge helpers
  const pend = {};
  window.onCb = (id, json) => { const f = pend[id]; delete pend[id]; if (f) { try { f(JSON.parse(json)); } catch (e) { f({ ok: false, err: String(e) }); } } };
  const call = (name, ...a) => new Promise(res => { const id = 'c' + (++seq); pend[id] = res; try { JP[name](id, ...a); } catch (e) { delete pend[id]; res({ ok: false, err: String(e) }); } });
  const sync = (name, ...a) => { try { return JSON.parse(JP[name](...a)); } catch (e) { return null; } };
  const ask = async (name, ...a) => { try { let r = JP[name](...a); if (r && typeof r.then === 'function') r = await r; return typeof r === 'string' ? JSON.parse(r) : r; } catch (e) { return null; } };
  const LBL = (k, d) => { try { return (JP.label && JP.label(k)) || d; } catch (e) { return d; } };
  const tok = s => (s && s.trim() ? sync('tokenize', s) || [] : []);
  const tokLines = text => String(text).split(/\r?\n/).map(l => tok(l));
  const look = async w => (await ask('lookup', w)) || { jm: [], zh: [] };
  const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 1600); };
  const copy = s => { try { JP.copy(s); toast('已复制'); } catch (e) { toast('复制失败'); } };
  const speak = s => { try { const r = JP.speak(s); if (r && r !== 'ok') toast(r); } catch (e) { toast('朗读不可用'); } };
  const save = () => { try { JP.save('history', S.keepH === 'off' ? '[]' : JSON.stringify(H.slice(-160))); } catch (e) { } };
  const saveSet = () => { try { JP.save('settings', JSON.stringify(S)); } catch (e) { } };

  // ---------- small renderers
  const ruby = parts => parts.map(([t, r]) => r ? '<ruby>' + esc(t) + '<rt>' + esc(r) + '</rt></ruby>' : esc(t)).join('');
  const rubyOf = toks => toks.map(t => ruby(J.furi(t.s, t.r))).join('');
  const rubyRead = (w, r) => ruby(J.furi(w, r || ''));
  const cls = k => (k === 'sokuon' || k === 'long' || k === 'n') ? ({ sokuon: 'so', long: 'lo', n: 'nn' })[k] : '';
  const keysHtml = units => units.map(u => cls(u.kind) ? '<b class="' + cls(u.kind) + '">' + esc(u.keys) + '</b>' : esc(u.keys)).join('');
  const kanaHtml = units => units.map(u => cls(u.kind) ? '<span class="' + cls(u.kind) + '">' + esc(u.kana) + '</span>' : esc(u.kana)).join('');
  const hira = toks => toks.map(t => J.tokKana(t)).join('');

  function unitsBlock(kana) {
    const us = J.keys(kana);
    const kinds = new Set(us.map(u => u.kind));
    const tips = [];
    if (kinds.has('sokuon')) tips.push('<li><span class="so">っ</span> 小つ：把后面的辅音按两次，' + us.filter(u => u.kind === 'sokuon').map(u => esc(u.keys === 'ltu' ? 'ltu' : u.keys + '→' + u.keys + u.keys)).slice(0, 2).join('，') + '</li>');
    if (kinds.has('long')) tips.push('<li><span class="lo">ー</span> 长音：按减号键 <b>-</b></li>');
    if (kinds.has('n')) tips.push('<li><span class="nn">ん</span> 后面接元音、y、n 或在词尾时打 <b>nn</b>，其他时候打 n</li>');
    if (/[\u30a1-\u30fa]/.test(kana)) tips.push('<li>片假名：照样打字母，打完按 <b>F7</b>，或在候选里选片假名</li>');
    return '<div class="kana" lang="ja">' + kanaHtml(us) + '</div>' +
      '<div class="units" lang="ja">' + us.map(u => '<span class="un ' + (u.kind || '') + '"><i>' + esc(u.kana) + '</i><b>' + esc(u.keys) + '</b></span>').join('') + '</div>' +
      '<div class="ks"><span class="lbl">打字</span><code>' + keysHtml(us) + '</code><button class="ab" data-copy="' + esc(us.map(u => u.keys).join('')) + '">复制</button></div>' +
      (tips.length ? '<ul class="tips">' + tips.join('') + '</ul>' : '');
  }

  function tokensHtml(cid, lines) {
    return lines.map((toks, li) => {
      const ks = J.keysFor(toks);
      return toks.map((t, i) => {
        if (/^\s+$/.test(t.s)) return ' ';
        const tap = !J.isPunct(t.s) && t.p[0] !== '記号';
        return '<span class="tk' + (tap ? ' tap' : '') + '" data-c="' + cid + '" data-l="' + li + '" data-i="' + i + '"><span class="w">' + ruby(J.furi(t.s, t.r)) + '</span><span class="ky">' + (tap ? keysHtml(ks[i]) : '') + '</span></span>';
      }).join('');
    }).join('<br>');
  }

  const annotated = lines => lines.map(toks => toks.map(t => J.furi(t.s, t.r).map(([a, r]) => r ? a + '(' + r + ')' : a).join('')).join('')).join('\n');

  // ---------- word analysis (offline)
  async function wordData(head, rest, pre, q) {
    const base = head.b && head.b !== '*' ? head.b : head.s;
    const btoks = base === head.s ? [head] : tok(base);
    const read = hira(btoks);
    const hr = J.k2h(read);
    const L = await look(base);
    let jm = L.jm || [];
    const jmM = jm.filter(e => (e.kn || []).some(k => J.k2h(k) === hr));
    if (jmM.length) jm = jmM;
    jm = jm.slice().sort((a, b) => b.c - a.c).slice(0, 3);
    let zh = L.zh || [];
    const zM = zh.filter(z => z.r && J.k2h(z.r) === hr && (z.w === base || J.isKana(base)));
    zh = zM.length ? zM : zh.filter(z => z.w === base || J.isKana(base));
    const seen = new Set(); const gl = [];
    const gz = J.gramZh(head);
    if (gz) { gl.push(gz); seen.add(gz); }
    for (const z of zh) for (const g of z.g || []) if (!seen.has(g)) { seen.add(g); gl.push(g); }
    let mz = [];
    if (!gl.length) for (const e of jm) if (e.mz && e.mz.length) { mz = e.mz; break; }
    const codes = jm.length ? [...new Set([].concat(...jm[0].s.map(x => x[0])))] : [];
    let pos = codes.length ? J.jmPosZh(codes) : J.tokPosZh(head);
    if (!pos.length) pos = J.tokPosZh(head);
    const ct = J.conjType(head, codes);
    const suru = ct === 'vs' && rest.some(t => /^サ変/.test(t.ct));
    const conj = J.conjugate(base, ct).map(([l, f]) => { const w = f.replace('～', ''); return [l, f, tok(w)]; });
    const aux = rest.map(J.auxZh).filter(Boolean);
    const surface = pre.concat([head], rest).map(t => t.s).join('');
    const kanjiForms = jm.length && J.isKana(base) ? (jm[0].kj || []).slice(0, 3) : [];
    const otherReads = jm.length ? (jm[0].kn || []).filter(k => J.k2h(k) !== hr).slice(0, 3) : [];
    return { mz, base: suru ? base + 'する' : base, btoks: suru ? btoks.concat(tok('する')) : btoks, surface, read: suru ? read + 'スル' : read, pos, gl: gl.slice(0, 8), jm, conj, aux, ct, kanjiForms, otherReads, mt: null };
  }

  function wordHtml(w, cid) {
    let h = '<div class="wh"><div class="big" lang="ja">' + rubyOf(w.btoks) + '</div>' +
      '<button class="ib" data-say="' + esc(w.base) + '" aria-label="朗读"><svg viewBox="0 0 24 24"><path d="M4 10v4h4l5 4V6L8 10z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg></button></div>';
    h += unitsBlock(J.isKana(w.base) ? w.base : J.k2h(w.read));
    h += '<div class="chips">' + w.pos.map(p => '<span class="chip">' + esc(p) + '</span>').join('') + '</div>';
    if (w.surface && w.surface !== w.base) {
      h += '<div class="infl" lang="ja"><b>' + esc(w.surface) + '</b> 的原形是 <b>' + esc(w.base) + '</b>' + (w.aux.length ? '<br><span lang="zh-CN">' + w.aux.map(esc).join(' ＋ ') + '</span>' : '') + '</div>';
    }
    if (w.kanjiForms.length) h += '<div class="row"><span class="lbl">汉字写法</span><span lang="ja">' + w.kanjiForms.map(esc).join('・') + '</span></div>';
    if (w.otherReads.length) h += '<div class="row"><span class="lbl">其他读音</span><span lang="ja">' + w.otherReads.map(esc).join('・') + '</span></div>';
    h += '<h4>中文意思</h4>';
    if (w.gl.length) h += '<ol class="m">' + w.gl.map(g => '<li>' + esc(g) + '</li>').join('') + '</ol>';
    else if (w.mt && w.mt.ok) h += '<div>' + esc(w.mt.text) + '<span class="eng">词典没有中文释义，这是' + esc(engName(w.mt.engine)) + '的机器翻译，仅供参考</span></div>';
    else if (w.mt && w.mz && w.mz.length) h += '<ol class="m">' + w.mz.map(g => '<li>' + esc(g) + '</li>').join('') + '</ol><div class="mt">词典没有中文释义；这是根据英文释义离线机器翻译的，可能不准，请对照下面的英文释义</div>';
    else if (w.mt && !w.mt.ok) h += '<div class="small">词典没有中文释义，机器翻译也没成功（' + esc(w.mt.err || '') + '），请参考下面的英文释义</div>';
    else h += '<div class="wait">词典没有中文释义，正在机器翻译</div>';
    if (w.jm.length) {
      h += '<details' + (w.gl.length ? '' : ' open') + '><summary>英文释义（JMdict）</summary><ol class="en">' +
        w.jm[0].s.slice(0, 5).map(x => '<li>' + esc(x[1].join('; ')) + (x[0].length ? ' <span class="small">' + esc(J.jmPosZh(x[0]).join('，')) + '</span>' : '') + '</li>').join('') + '</ol></details>';
    }
    if (w.conj.length) {
      h += '<details' + (/^v|adj/.test(w.ct) ? ' open' : '') + '><summary>变形（活用）</summary><table class="cj" lang="ja">' + w.conj.map(([l, f, tk]) =>
        '<tr><td lang="zh-CN">' + esc(l) + '</td><td>' + (tk.length ? rubyOf(tk) + (f.endsWith('～') ? '～' : '') : esc(f)) + '</td><td class="k">' + esc(J.keyString(hira(tk))) + '</td></tr>').join('') + '</table></details>';
    }
    return h;
  }

  // ---------- translation chains
  const ENG = { google: 'Google 翻译', mymemory: 'MyMemory', mlkit: LBL('mlkit', '离线翻译（ML Kit）'), dict: '离线词典' };
  const engName = e => ENG[e] || e;
  async function chain(text, src, tgt, prefer) {
    const other = S.engine === 'google' ? 'mymemory' : 'google';
    const order = prefer === 'offline' ? ['mlkit', S.engine, other] : [S.engine, other, 'mlkit'];
    const errs = [];
    for (const e of order) {
      if (e !== 'mlkit' && JP.online && JP.online() === '0') { errs.push('没有网络'); continue; }
      const r = await call('translate', text, src, tgt, e);
      if (r && r.ok && r.text) { r.engine = e; return r; }
      errs.push(engName(e) + '：' + ((r && r.err) || '失败'));
    }
    return { ok: false, err: [...new Set(errs)].join('；') };
  }

  // ---------- cards
  function newId() { return 'k' + Date.now().toString(36) + (++seq); }
  function addEl(html, cls, parent) { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; (parent || log).appendChild(d); log.scrollTop = log.scrollHeight; return d; }
  const recEl = rid => rid ? log.querySelector('.rec[data-rid="' + rid + '"]') : null;
  const newRid = () => 'r' + Date.now().toString(36) + (++seq);
  const X_ICON = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  function recHtml(m) {
    return '<div class="uq"><button class="xdel" data-del="' + m.rid + '" aria-label="删除这条记录" title="删除这条记录">' + X_ICON + '</button>' +
      '<div class="u">' + (m.img ? '<img src="' + esc(m.img) + '" alt="">' : '') + esc(m.text) + '</div></div>';
  }
  function render(c) {
    let h = '';
    if (c.t === 'word') h = wordHtml(c.w, c.id) + switchHtml(c);
    else if (c.t === 'sent') h = sentHtml(c);
    else if (c.t === 'x') h = xHtml(c);
    let el = document.getElementById(c.id);
    if (!el) {
      if (c.rid && !recEl(c.rid)) return null;     // the record was deleted while its answer was loading
      el = addEl('', 'card', recEl(c.rid)); el.id = c.id;
    }
    el.className = 'card' + (S.keys ? '' : ' nokeys');
    el.innerHTML = h;
    return el;
  }
  const switchHtml = c => c.alt ? '<button class="switch" data-redo="' + c.id + '" data-as="' + c.alt + '">' + (c.alt === 'zh' ? '这是中文？翻译成日语 →' : '这是日语？查读音和意思 →') + '</button>' : '';

  function sentHtml(c) {
    let h = '<div class="jt" lang="ja">' + tokensHtml(c.id, c.lines) + '</div>';
    h += '<div class="row"><span class="lbl">平假名</span><span lang="ja">' + c.lines.map(l => kanaHtml(J.keys(J.kanaLine(l)))).join('<br>') + '</span></div>';
    h += '<div class="tr"><span class="lbl">中文</span>' + trHtml(c.tr) + '</div>';
    h += '<div class="acts"><button class="ab" data-say="' + esc(c.q) + '">朗读</button><button class="ab" data-copy="' + esc(c.q) + '">复制原文</button><button class="ab" data-copyann="' + c.id + '">复制带假名</button><button class="ab" data-keys="1">' + (S.keys ? '隐藏按键' : '显示按键') + '</button></div>';
    return h + switchHtml(c);
  }
  const trHtml = tr => !tr ? '<span class="wait">翻译中</span>' : tr.ok ? '<span class="tt">' + esc(tr.text) + '</span><span class="eng">' + esc(engName(tr.engine)) + '</span>'
    : '<span class="err">' + esc(tr.err) + '</span> <button class="ab" data-retr="1">重试</button>';

  function xHtml(c) {
    let h = '<div class="src">' + (c.src === 'en' ? '英文' : '中文') + ' → 日语' + (c.engine ? ' · ' + esc(engName(c.engine)) : '') + '</div>';
    if (c.pending) return h + '<div class="wait">翻译中</div>';
    if (c.lines) {
      h += '<div class="jt" lang="ja">' + tokensHtml(c.id, c.lines) + '</div>';
      h += '<div class="row"><span class="lbl">平假名</span><span lang="ja">' + c.lines.map(l => kanaHtml(J.keys(J.kanaLine(l)))).join('<br>') + '</span></div>';
    }
    if (c.alts && c.alts.length) h += '<h4>其他说法</h4>' + c.alts.map(altHtml).join('');
    if (c.dict && c.dict.length) h += '<h4>离线词典里的日语词</h4>' + c.dict.map(altHtml).join('');
    if (c.err && !c.lines) h += '<div class="err">' + esc(c.err) + '</div><button class="ab" data-retr="1">重试</button>';
    if (c.ja) h += '<div class="acts"><button class="ab" data-say="' + esc(c.ja) + '">朗读</button><button class="ab" data-copy="' + esc(c.ja) + '">复制日语</button><button class="ab" data-copyann="' + c.id + '">复制带假名</button><button class="ab" data-keys="1">' + (S.keys ? '隐藏按键' : '显示按键') + '</button></div>';
    return h + switchHtml(c);
  }
  function altHtml(a) {
    const kana = a.r || hira(a.toks || []);
    const rb = a.r ? rubyRead(a.w, a.r) : rubyOf(a.toks || []);
    return '<div class="alt"><span class="aw" lang="ja" data-look="' + esc(a.w) + '">' + rb + '</span><code>' + keysHtml(J.keys(J.k2h(kana))) + '</code>' +
      (a.pos ? '<span class="chip g">' + esc(a.pos) + '</span>' : '') + '<button class="ab" data-copy="' + esc(a.w) + '">复制</button>' +
      (a.g ? '<span class="ag">' + esc(a.g) + '</span>' : '') + '</div>';
  }

  // ---------- routing
  async function decideHan(text) {
    if (Number(JP.notJis(text)) > 0) return 'zh';
    if ([...text].length > 8) return 'zh';
    const toks = tok(text);
    if (toks.some(t => !t.k)) return 'zh';
    const L = await look(text);
    if ((L.jm && L.jm.length) || (L.zh && L.zh.length)) return 'ja';
    if (J.wordInfo(toks)) return 'ja';
    return 'zh';
  }

  async function jaCard(text, alt) {
    const c = { id: newId(), q: text, alt: alt || null };
    const one = !/\n/.test(text) && [...text].length <= 24;
    if (one) {
      const toks = tok(text);
      const L = await look(text);
      if ((L.jm && L.jm.length) || (L.zh && L.zh.length)) {
        const head = toks.length === 1 ? toks[0] : { s: text, b: text, r: hira(toks), p: ['名詞', '一般', '*', '*'], ct: '*', cf: '*', k: true };
        c.t = 'word'; c.w = await wordData(head, [], [], text);
      } else {
        const wi = J.wordInfo(toks);
        if (wi) { c.t = 'word'; c.w = await wordData(wi.head, wi.rest, wi.pre || [], text); }
      }
    }
    if (!c.t) { c.t = 'sent'; c.lines = tokLines(text); c.tr = null; }
    return c;
  }

  async function fill(c) {
    if (c.t === 'word' && !c.w.gl.length && !c.w.mt) {
      c.w.mt = await chain(c.w.base, 'ja', 'zh', S.jaFirst);
      render(c); save();
    } else if (c.t === 'sent' && !c.tr) {
      c.tr = await chain(c.q, 'ja', 'zh', S.jaFirst);
      render(c); save();
    } else if (c.t === 'x' && c.pending) {
      const r = await chain(c.q, c.src, 'ja', 'online');
      c.pending = false;
      if (r.ok) {
        c.ja = r.text.trim(); c.engine = r.engine; c.lines = tokLines(c.ja);
        c.alts = [];
        for (const d of (r.alts || []).slice(0, 3)) for (const w of (d.terms || []).slice(0, 4)) {
          if (c.alts.length < 8 && !c.alts.some(a => a.w === w) && w !== c.ja) c.alts.push({ w, toks: tok(w), pos: POS[d.pos] || d.pos || '' });
        }
      } else c.err = r.err;
      if (c.single) c.dict = await reverse(c.q, c.src);
      if (!r.ok && c.dict && c.dict.length) c.engine = 'dict';
      render(c); save();
    }
  }
  const POS = { noun: '名词', verb: '动词', adjective: '形容词', adverb: '副词', pronoun: '代词', conjunction: '接续词', preposition: '介词', interjection: '感叹词', abbreviation: '缩写', phrase: '短语', particle: '助词', prefix: '前缀', suffix: '后缀', 'auxiliary verb': '助动词', article: '冠词' };

  async function reverse(text, src) {
    const rows = (await ask('reverse', text, src)) || [];
    const ql = text.toLowerCase();
    const out = [];
    if (src === 'zh') {
      const sc = r => { const items = [].concat(...(r.g || []).map(g => g.split(/[,，;；、]/).map(x => x.trim()))); return items.includes(text) ? 0 : (r.g || []).some(g => g.startsWith(text)) ? 1 : 2; };
      const first = r => { const g0 = ((r.g || [])[0] || '').split(/[,，;；、]/)[0].replace(/（.*?）|\(.*?\)/g, '').trim(); return g0 === text ? 0 : 1; };
      rows.sort((a, b) => sc(a) - sc(b) || first(a) - first(b) || ((b.c || 0) - (a.c || 0)) || (a.w.length - b.w.length));
      for (const r of rows) { if (out.length >= 6 || sc(r) > 1 && out.length >= 3) break; if (!out.some(o => o.w === r.w)) out.push({ w: r.w, r: r.r && J.hasKanji(r.w) ? r.r : '', toks: tok(r.w), g: (r.g || []).slice(0, 3).join('；') }); }
    } else {
      const sc = e => e.s.findIndex(x => x[1].some(g => { const l = g.toLowerCase(); return l === ql || l === 'to ' + ql; }));
      const ok = rows.filter(e => sc(e) >= 0).sort((a, b) => (b.c - a.c) || (sc(a) - sc(b)));
      for (const e of ok.slice(0, 6)) { const w = (e.kj && e.kj[0]) || e.kn[0]; out.push({ w, r: e.kj && e.kj.length ? e.kn[0] : '', toks: tok(w), g: e.s[0][1].slice(0, 3).join('; '), pos: J.jmPosZh(e.s[0][0])[0] || '' }); }
    }
    return out;
  }

  function addUser(text, img) {
    const m = { t: 'u', text, img: img || null, rid: newRid(), ts: Date.now() };
    H.push(m);
    const r = addEl(recHtml(m), 'rec');
    r.dataset.rid = m.rid;
    return r;
  }

  async function processInput(text, opt) {
    opt = opt || {};
    text = String(text || '').trim();
    if (!text) return;
    if (!ready) { toast('词典还在加载，请稍等'); return; }
    const hello = $('.hello'); if (hello) hello.remove();
    const ub = addUser(text, opt.img);
    const rid = ub.dataset.rid;
    let route = S.mode === 'ja' ? 'ja' : S.mode === 'x' ? (J.hasKanji(text) || J.hasKana(text) ? 'zh' : 'en') : J.route(text);
    let alt = null;
    if (opt.force) route = opt.force;
    else if (route === 'han') { route = opt.lang === 'ja' ? 'ja' : await decideHan(text); alt = route === 'ja' ? 'zh' : 'ja'; }
    let c;
    if (route === 'ja') { c = await jaCard(text, alt); c.rid = rid; }
    else {
      const src = route === 'en' ? 'en' : 'zh';
      c = { id: newId(), rid, t: 'x', q: text, src, pending: true, alt, single: src === 'zh' ? [...text].length <= 6 && !/[\s，。,.!?！？、]/.test(text) : text.split(/\s+/).length <= 3 && text.length <= 30 };
    }
    cards[c.id] = c; H.push(c);
    render(c); save();
    ub.scrollIntoView({ block: 'start' });
    fill(c);
  }

  // ---------- word sheet (tap a word inside a sentence)
  function tapGroup(line, i) {
    const head = line[i], rest = [];
    for (let j = i + 1; j < line.length; j++) {
      const t = line[j];
      const ok = t.p[0] === '助動詞' || (t.p[0] === '動詞' && (t.p[1] === '非自立' || t.p[1] === '接尾')) || (t.p[0] === '名詞' && t.p[1] === '接尾') ||
        (t.p[0] === '助詞' && t.p[1] === '接続助詞' && /^(て|で)$/.test(t.s)) || (head.p[1] === 'サ変接続' && t.p[0] === '動詞' && /^サ変/.test(t.ct));
      if (!ok || head.p[0] === '助詞') break;
      rest.push(t);
    }
    return { head, rest };
  }
  function openSheet(html) { $('#sheetBody').innerHTML = html; $('#sheet').classList.add('on'); $('#scrim').classList.add('on'); $('#sheet').scrollTop = 0; }
  function closeSheet() { $('#sheet').classList.remove('on'); $('#scrim').classList.remove('on'); }
  window.onBack = () => { if ($('#sheet').classList.contains('on')) { closeSheet(); return true; } return false; };
  async function showWord(head, rest, pre, label) {
    const w = await wordData(head, rest, pre || [], label);
    const c = { id: newId(), t: 'word', w };
    openSheet('<div class="card" id="' + c.id + '">' + wordHtml(w, c.id) + '</div>');
    if (!w.gl.length) { w.mt = await chain(w.base, 'ja', 'zh', S.jaFirst); const el = document.getElementById(c.id); if (el) el.innerHTML = wordHtml(w, c.id); }
  }

  // ---------- history
  function records() {
    const out = [], by = {};
    for (const m of H) if (m.t === 'u') { const r = { rid: m.rid, text: m.text, ts: m.ts || 0, img: !!m.img, kind: '' }; by[m.rid] = r; out.push(r); }
    for (const m of H) if (m.t !== 'u' && by[m.rid]) by[m.rid].kind = m.t;
    return out.reverse();
  }
  const KIND = { word: '查词', sent: '句子', x: '译成日语' };
  const when = ts => { if (!ts) return '较早'; const d = new Date(ts), n = new Date(); const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); return d.toDateString() === n.toDateString() ? '今天 ' + hm : (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm; };
  let undoSnap = null;
  function removeRecords(rids, msg) {
    const set = new Set(rids);
    if (!set.size) return;
    undoSnap = H.slice();
    H = H.filter(m => !set.has(m.rid));
    for (const id in cards) if (set.has(cards[id].rid)) delete cards[id];
    for (const rid of set) { const el = recEl(rid); if (el) el.remove(); }
    save();
    if (!H.length && !$('.hello')) hello();
    showUndo(msg || ('已删除 ' + set.size + ' 条记录'));
  }
  function showUndo(msg) {
    const u = $('#undo');
    u.querySelector('span').textContent = msg;
    u.hidden = false;
    clearTimeout(showUndo.h);
    showUndo.h = setTimeout(() => { u.hidden = true; undoSnap = null; }, 7000);
  }
  function undo() {
    if (!undoSnap) return;
    H = undoSnap; undoSnap = null;
    $('#undo').hidden = true;
    renderLog(); save();
    if ($('#sheet').classList.contains('on') && $('.hist')) showHistory();
    toast('已恢复');
  }
  function keepCut(days) { return Date.now() - days * 864e5; }
  function applyKeep(now) {
    if (S.keepH !== '7' && S.keepH !== '30') { save(); return; }
    const cut = keepCut(+S.keepH);
    const old = records().filter(r => r.ts < cut).map(r => r.rid);
    if (!old.length) return;
    if (now) removeRecords(old, '已按设置删除 ' + old.length + ' 条旧记录');
    else { const set = new Set(old); H = H.filter(m => !set.has(m.rid)); }
  }
  function showHistory() {
    const rs = records();
    let h = '<div class="hist"><h3>查询记录 <span class="small">共 ' + rs.length + ' 条</span></h3>';
    if (rs.length) {
      h += '<div class="hbar"><label class="chk"><input type="checkbox" id="hAll"> 全选</label>' +
        '<button class="ab" id="hOld">选中 7 天前的</button><button class="ab danger" id="hDel" disabled>删除所选</button></div>' +
        '<ul class="hl">' + rs.map(r => '<li><label class="chk"><input type="checkbox" data-hr="' + r.rid + '"><span class="ht"><span lang="ja">' + esc(r.text.length > 60 ? r.text.slice(0, 60) + '…' : r.text) + '</span>' +
          '<span class="hm">' + esc((r.img ? '图片 · ' : '') + (KIND[r.kind] || '') + (r.kind ? ' · ' : '') + when(r.ts)) + '</span></span></label>' +
          '<button class="ab" data-goto="' + r.rid + '">查看</button></li>').join('') + '</ul>';
    } else h += '<p class="small">还没有记录。</p>';
    h += '<div class="opt"><div class="t">自动清理</div><div class="d">打开 App 时自动删掉旧记录；选“不保存”则关掉后什么都不留</div>' +
      segHtml('keepH', [['all', '一直保存'], ['30', '保留 30 天'], ['7', '保留 7 天'], ['off', '不保存']]) + '</div>';
    if (rs.length) h += '<button class="ab danger" id="hClear">清空全部记录</button>';
    openSheet(h + '</div>');
  }
  function histSel() {
    const all = [...document.querySelectorAll('.hl input[data-hr]')], on = all.filter(x => x.checked);
    const d = $('#hDel'); if (d) { d.disabled = !on.length; d.textContent = on.length ? '删除所选（' + on.length + '）' : '删除所选'; }
    const a = $('#hAll'); if (a) { a.checked = on.length > 0 && on.length === all.length; a.indeterminate = on.length > 0 && on.length < all.length; }
    return on.map(x => x.dataset.hr);
  }
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'hAll') { document.querySelectorAll('.hl input[data-hr]').forEach(x => { x.checked = t.checked; }); histSel(); }
    else if (t.dataset && t.dataset.hr) histSel();
  });

  // ---------- settings
  function segHtml(key, opts) { return '<div class="seg" data-set="' + key + '">' + opts.map(([v, l]) => '<button data-v="' + v + '" aria-pressed="' + (S[key] === v) + '">' + l + '</button>').join('') + '</div>'; }
  async function showSettings() {
    const meta = sync('meta') || {};
    openSheet('<div class="set"><h3>设置</h3>' +
      '<div class="opt"><div class="t">日语句子的中文意思</div><div class="d">' + esc(LBL('offDesc', '离线优先：用手机上的离线翻译模型，没网也能用；在线优先：质量通常更好')) + '</div>' + segHtml('jaFirst', [['offline', '离线优先'], ['online', '在线优先']]) + '</div>' +
      '<div class="opt"><div class="t">在线翻译引擎（都免费）</div><div class="d">一个失败会自动换另一个，再不行用离线模型</div>' + segHtml('engine', [['google', 'Google'], ['mymemory', 'MyMemory']]) + '</div>' +
      '<div class="opt"><div class="t">' + esc(LBL('mlTitle', '离线翻译模型')) + '</div><div class="d" id="mlst">正在检查…</div><button class="ab" id="mldl">' + esc(LBL('mlBtn', '下载 / 更新离线模型（日语、中文、英语，约 90MB）')) + '</button></div>' +
      '<div class="opt"><div class="t">在句子下面显示打字按键</div>' + segHtml('keys', [[true, '显示'], [false, '隐藏']]) + '</div>' +
      '<div class="opt"><div class="t">查询记录</div><div class="d">可以多选删除，也可以设置自动清理</div><button class="ab" id="hist2">管理查询记录…</button></div>' +
      '<div class="opt small">读音和词性：Kuromoji（IPADIC），离线。<br>词典：JMdict（EDRDG，CC BY-SA 4.0）' + (meta.jmdict_entries ? ' ' + esc(meta.jmdict_entries) + ' 词' : '') +
      '；中文释义来自维基词典（Wiktionary，CC BY-SA，经 kaikki.org 整理）' + (meta.zh_entries ? ' ' + esc(meta.zh_entries) + ' 词' : '') + '。<br>' + esc(LBL('mlAbout', '离线翻译：Google ML Kit')) + '；在线翻译：Google 翻译免费网页接口 / MyMemory。<br>版本 ' + esc(meta.app || '') + '</div></div>');
    const st = await call('mlStatus');
    const el = $('#mlst'); if (!el) return;
    el.textContent = st.ok ? (st.langs.length ? '已下载：' + st.langs.map(l => ({ ja: '日语', zh: '中文', en: '英语' }[l] || l)).join('、') : '还没有下载。下载后，没网也能翻译日语句子。') : LBL('mlNo', '离线翻译在这台手机上不可用：') + (st.err || '');
  }

  // ---------- events
  document.addEventListener('click', async e => {
    const b = e.target.closest('button,[data-look],.tk.tap,.ex button');
    if (!b) return;
    if (b.dataset.copy != null) return copy(b.dataset.copy);
    if (b.dataset.say != null) return speak(b.dataset.say);
    if (b.dataset.copyann) { const c = cards[b.dataset.copyann]; if (c) copy(annotated(c.lines)); return; }
    if (b.dataset.keys) { S.keys = !S.keys; saveSet(); for (const id in cards) if (document.getElementById(id)) render(cards[id]); return; }
    if (b.dataset.retr) { const el = b.closest('.card'); const c = el && cards[el.id]; if (c) { if (c.t === 'sent') c.tr = null; if (c.t === 'x') { c.pending = true; c.err = null; } if (c.t === 'word') c.w.mt = null; render(c); fill(c); } return; }
    if (b.dataset.redo) { const c = cards[b.dataset.redo]; if (c) processInput(c.q, { force: b.dataset.as }); return; }
    if (b.dataset.look) { const toks = tok(b.dataset.look); const wi = J.wordInfo(toks); if (wi) showWord(wi.head, wi.rest, wi.pre, b.dataset.look); else if (toks.length) showWord({ s: b.dataset.look, b: b.dataset.look, r: hira(toks), p: ['名詞', '一般', '*', '*'], ct: '*', k: true }, [], [], b.dataset.look); return; }
    if (b.classList.contains('tk')) { const c = cards[b.dataset.c]; if (!c) return; const line = c.lines[+b.dataset.l]; const g = tapGroup(line, +b.dataset.i); return showWord(g.head, g.rest, [], g.rest.length ? [g.head].concat(g.rest).map(t => t.s).join('') : g.head.s); }
    if (b.dataset.ex) return processInput(b.dataset.ex);
    if (b.dataset.m) { S.mode = b.dataset.m; saveSet(); syncMode(); return; }
    const set = b.parentElement && b.parentElement.dataset.set;
    if (set) {
      let v = b.dataset.v; if (v === 'true' || v === 'false') v = v === 'true';
      S[set] = v; saveSet(); b.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
      if (set === 'keys') for (const id in cards) if (document.getElementById(id)) render(cards[id]);
      if (set === 'keepH') { applyKeep(true); if (v === 'off') toast('从现在起不保存记录，关掉后就没有了'); if ($('.hist')) showHistory(); }
      return;
    }
    if (b.id === 'mldl') { b.disabled = true; b.textContent = LBL('mlWait', '下载中…（约 90MB，建议连 Wi-Fi）'); const r = await call('mlDownload'); b.disabled = false; b.textContent = r.ok ? '下载完成' : '下载失败：' + (r.err || ''); const st = await call('mlStatus'); const el = $('#mlst'); if (el && st.ok) el.textContent = '已下载：' + st.langs.map(l => ({ ja: '日语', zh: '中文', en: '英语' }[l] || l)).join('、'); return; }
    if (b.dataset.del) return removeRecords([b.dataset.del], '已删除 1 条记录');
    if (b.id === 'hist' || b.id === 'hist2') return showHistory();
    if (b.id === 'undoBtn') return undo();
    if (b.id === 'hDel') { const sel = histSel(); if (sel.length) { removeRecords(sel); showHistory(); } return; }
    if (b.id === 'hOld') { const cut = keepCut(7); const old = new Set(records().filter(r => r.ts < cut).map(r => r.rid)); document.querySelectorAll('.hl input[data-hr]').forEach(x => { x.checked = old.has(x.dataset.hr); }); const n = histSel().length; if (!n) toast('没有 7 天前的记录'); return; }
    if (b.id === 'hClear') { removeRecords(records().map(r => r.rid), '已清空全部记录'); showHistory(); return; }
    if (b.dataset.goto) { closeSheet(); const el = recEl(b.dataset.goto); if (el) { el.scrollIntoView({ block: 'start' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1400); } return; }
    if (b.id === 'gear') return showSettings();
    if (b.id === 'send') { const t = q.value; q.value = ''; grow(); return processInput(t); }
    if (b.id === 'pick' || b.id === 'cam') {
      if (!ready) return toast('词典还在加载，请稍等');
      toast(b.id === 'cam' ? '打开相机…' : '选择图片…');
      const r = await call(b.id === 'cam' ? 'takePhoto' : 'pickImage');
      if (!r.ok) { if (r.err) toast(r.err); return; }
      if (!r.text || !r.text.trim()) { const u = addUser('（图片）', r.img); addEl('<div class="small">图片里没有识别到文字</div>', 'card', u); save(); return; }
      return processInput(r.text, { img: r.img, lang: r.lang });
    }
  });
  $('#scrim').addEventListener('click', closeSheet);
  const grow = () => { q.style.height = 'auto'; q.style.height = Math.min(q.scrollHeight, 150) + 'px'; };
  q.addEventListener('input', grow);
  const desk = window.matchMedia && window.matchMedia('(pointer: fine)').matches;
  q.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
    if (e.ctrlKey || e.metaKey || (desk && !e.shiftKey)) { e.preventDefault(); $('#send').click(); }
  });
  function syncMode() {
    document.querySelectorAll('#mode button').forEach(x => x.setAttribute('aria-pressed', x.dataset.m === S.mode));
    q.placeholder = S.mode === 'ja' ? '输入日语，看读音、意思、打法' : S.mode === 'x' ? '输入中文或英文，翻译成日语' : '输入日语、中文或英文…';
  }
  function hello() {
    addEl('<div class="card hello"><h2>发日语给我，或者发中文/英文</h2>' +
      '<p>日语：汉字上标假名，给出中文意思、词性和<b>打字时要按的键</b>，全部离线。</p>' +
      '<p>' + esc(LBL('helloImg', '中文/英文/图片：翻译成日语并标好假名（需要联网，免费）。')) + '</p>' +
      '<div class="legend" lang="ja"><span><span class="so">っ</span> 双写辅音</span><span><span class="lo">ー</span> 按 -</span><span><span class="nn">ん</span> nn 或 n</span></div>' +
      '<div class="ex" lang="ja">' + ['切手', 'コーヒー', '行ってきました', '新しい靴を買いたいです', '学习', 'appointment'].map(x => '<button data-ex="' + esc(x) + '">' + esc(x) + '</button>').join('') + '</div></div>', 'hello');
  }

  // ---------- start
  let ready = false;
  function boot() {
    try { Object.assign(S, JSON.parse(JP.load('settings') || '{}')); } catch (e) { }
    syncMode();
    try { H = JSON.parse(JP.load('history') || '[]') || []; } catch (e) { H = []; }
    if (S.keepH === 'off') H = [];
    let cur = null, n = 0;
    for (const m of H) {                 // records saved by older versions have no ids yet
      if (m.t === 'u') { if (!m.rid) m.rid = 'old' + (n++); cur = m.rid; }
      else if (!m.rid) m.rid = cur || ('old' + (n++));
    }
    applyKeep(false);
    for (const m of H) {
      if (m.t === 'x' && m.pending) { m.pending = false; m.err = m.err || '上次没有完成'; }
      if (m.t === 'sent' && !m.tr) m.tr = { ok: false, err: '上次没有完成' };
      if (m.t === 'word' && !m.w.gl.length && !m.w.mt) m.w.mt = { ok: false, err: '上次没有完成' };
    }
    renderLog();
    save();
  }
  function renderLog() {
    log.innerHTML = '';
    for (const k in cards) delete cards[k];
    for (const m of H) {
      if (m.t === 'u') { const r = addEl(recHtml(m), 'rec'); r.dataset.rid = m.rid; }
      else if (m.id) { cards[m.id] = m; if (!recEl(m.rid)) { const r = addEl('', 'rec'); r.dataset.rid = m.rid; } render(m); }
    }
    if (!H.length) hello();
    log.scrollTop = log.scrollHeight;
  }
  let queued = null;
  window.onShared = json => {
    let o; try { o = JSON.parse(json); } catch (e) { return; }
    if (!o.ok) { if (o.err) toast(o.err); return; }
    const go = () => { if (o.text && o.text.trim()) processInput(o.text, { img: o.img, lang: o.lang }); else { const u = addUser('（图片）', o.img); addEl('<div class="small">图片里没有识别到文字</div>', 'card', u); save(); } };
    if (ready) go(); else queued = go;
  };
  window.onReady = err => {
    if (err) { $('#banner').textContent = '离线词典加载失败：' + err; $('#banner').hidden = false; return; }
    ready = true; $('#banner').hidden = true;
    if (queued) { const f = queued; queued = null; f(); }
  };
  boot();
  if (JP.ready() === '1') window.onReady();
  else { const e = JP.ready(); if (e !== '0') window.onReady(e); }
})();
