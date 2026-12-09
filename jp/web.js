// Browser version of the bridge that app.js talks to (window.JP).
// Offline: Kuromoji.js (IPADIC, same dictionary as the Android app) + the dictionary split into small JSON files.
// Online: Google Translate's free web endpoint, MyMemory. Offline translation: the browser's own Translator API.
(function () {
  'use strict';
  const DATA = 'd1/';
  let tokenizer = null, meta = null, failed = '';
  const enc = new TextEncoder();
  const fnv = s => { let h = 0x811c9dc5; for (const b of enc.encode(s)) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; } return h; };
  const cb = (id, o) => setTimeout(() => window.onCb && window.onCb(id, JSON.stringify(o)), 0);
  const banner = (t) => { const b = document.getElementById('banner'); if (!b) return; if (t) { b.textContent = t; b.hidden = false; } else b.hidden = true; };

  // ---------- dictionary shards
  const shards = new Map();
  function shard(kind, n) {
    const name = kind + '/' + n.toString(16).padStart(3, '0') + '.json';
    if (!shards.has(name)) {
      shards.set(name, fetch(DATA + name).then(r => r.ok ? r.json() : {}).catch(() => { shards.delete(name); return {}; }));
    }
    return shards.get(name);
  }
  async function entries(ids) {
    const groups = {};
    for (const id of ids) (groups[id % meta.ne] = groups[id % meta.ne] || []).push(id);
    const got = {};
    await Promise.all(Object.keys(groups).map(async g => {
      const es = await shard('e', +g);
      for (const id of groups[g]) { const e = es[id]; if (e) got[id] = { id, kj: e[0], kn: e[1], c: e[2], s: e[3], mz: e[4] || [] }; }
    }));
    return ids.map(i => got[i]).filter(Boolean);
  }
  async function lookup(w) {
    if (!meta || !w) return { jm: [], zh: [] };
    const rec = (await shard('k', fnv(w) % meta.nk))[w] || {};
    const jm = await entries((rec.i || []).slice(0, 20));
    const zh = (rec.z || []).map(z => ({ w: z[0], r: z[1], pos: '', g: z[2] }));
    return { jm, zh };
  }
  async function reverse(q, lang) {
    if (!meta) return [];
    q = q.trim();
    if (lang === 'zh') {
      const rows = (await shard('r', fnv(q) % meta.nr))[q] || [];
      return rows.map(z => ({ w: z[0], r: z[1], pos: '', g: z[2], c: z[3] || 0 }));
    }
    const key = q.toLowerCase().replace(/^to\s+/, '');
    const ids = (await shard('x', fnv(key) % meta.nx))[key] || [];
    return entries(ids.slice(0, 30));
  }

  // ---------- Han characters Japanese never uses (outside JIS X 0208) -> Chinese
  let jis = null;
  function notJis(text) {
    if (!jis) {
      jis = new Set();
      try {
        const dec = new TextDecoder('shift_jis');
        const bytes = [];
        for (let a = 0x88; a <= 0xEA; a++) { if (a > 0x9F && a < 0xE0) continue; for (let b = 0x40; b <= 0xFC; b++) { if (b === 0x7F) continue; bytes.push(a, b); } }
        for (const ch of dec.decode(new Uint8Array(bytes))) jis.add(ch);
      } catch (e) { jis = null; return 0; }
    }
    let n = 0;
    for (const ch of text) if (/\p{Script=Han}/u.test(ch) && !jis.has(ch)) n++;
    return n;
  }

  // ---------- translation
  const code = l => l === 'zh' ? 'zh-CN' : l;
  function chunks(text, max) {
    const out = []; let cur = '';
    for (let line of text.split('\n')) {
      while (line.length > max) { if (cur) { out.push(cur); cur = ''; } out.push(line.slice(0, max)); line = line.slice(max); }
      if (cur && cur.length + line.length + 1 > max) { out.push(cur); cur = ''; }
      cur = cur ? cur + '\n' + line : line;
    }
    if (cur) out.push(cur);
    return out;
  }
  async function google(text, src, tgt) {
    const parts = chunks(text, 1500);
    let out = '', alts = [], det = '';
    for (let i = 0; i < parts.length; i++) {
      const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=' + code(src) + '&tl=' + code(tgt) + '&hl=zh-CN&dt=t&dt=bd&dj=1&ie=UTF-8&oe=UTF-8';
      const q = encodeURIComponent(parts[i]);
      const r = q.length < 1800 ? await fetch(url + '&q=' + q)
        : await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: 'q=' + q });
      if (!r.ok) throw new Error('服务器返回 ' + r.status);
      const o = await r.json();
      if (i) out += '\n';
      out += (o.sentences || []).map(s => s.trans || '').join('');
      det = o.src || det;
      if (parts.length === 1) alts = (o.dict || []).map(d => ({ pos: d.pos, terms: d.terms || [] }));
    }
    if (!out.trim()) throw new Error('Google 没有返回结果');
    return { ok: true, text: out, src: det, alts };
  }
  async function myMemory(text, src, tgt) {
    let out = '';
    const parts = chunks(text, 450);
    for (let i = 0; i < parts.length; i++) {
      const r = await fetch('https://api.mymemory.translated.net/get?q=' + encodeURIComponent(parts[i]) + '&langpair=' + encodeURIComponent(code(src) + '|' + code(tgt)));
      if (!r.ok) throw new Error('服务器返回 ' + r.status);
      const o = await r.json();
      const t = (o.responseData && o.responseData.translatedText) || '';
      if (String(o.responseStatus) !== '200' || !t || /^MYMEMORY WARNING/.test(t)) throw new Error('MyMemory：' + (o.responseDetails || '没有结果'));
      out += (i ? '\n' : '') + t;
    }
    return { ok: true, text: out };
  }
  const local = {};
  const hasLocal = () => typeof self.Translator !== 'undefined';
  async function browserTr(text, src, tgt) {
    if (!hasLocal()) throw new Error('这个浏览器没有内置离线翻译（需要 Chrome 138 以上）');
    const k = src + '>' + tgt;
    if (!local[k]) {
      const a = await self.Translator.availability({ sourceLanguage: src, targetLanguage: tgt });
      if (a === 'unavailable') throw new Error('浏览器不支持这个翻译方向');
      if (a !== 'available') throw new Error('浏览器的离线翻译模型还没下载（右上角设置里下载）');
      local[k] = await self.Translator.create({ sourceLanguage: src, targetLanguage: tgt });
    }
    return { ok: true, text: await local[k].translate(text) };
  }
  const friendly = e => (e && e.name === 'TypeError') ? '连不上（没有网络，或被网络拦截）' : (e && e.message) || String(e);

  // ---------- pictures: Tesseract.js, loaded only when someone sends a picture
  let tess = null;
  const workers = {};
  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('文字识别组件下载失败')); document.head.appendChild(s); });
  }
  async function worker(lang) {
    if (!tess) tess = loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js');
    await tess;
    if (!workers[lang]) workers[lang] = self.Tesseract.createWorker(lang);
    return workers[lang];
  }
  const tidy = t => t.replace(/([　-ヿ㐀-鿿＀-￯])[ \t]+(?=[　-ヿ㐀-鿿＀-￯])/g, '$1').replace(/\n{3,}/g, '\n\n').trim();
  function thumb(file) {
    return new Promise(res => {
      const url = URL.createObjectURL(file);
      const im = new Image();
      im.onload = () => {
        const s = Math.min(1, 360 / Math.max(im.width, im.height));
        const c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.72));
      };
      im.onerror = () => { URL.revokeObjectURL(url); res(''); };
      im.src = url;
    });
  }
  async function ocr(file) {
    const img = await thumb(file);
    try {
      banner('正在识别图片里的文字…（第一次要下载识别模型，约 20MB）');
      const ja = tidy((await (await worker('jpn')).recognize(file)).data.text || '');
      if (/[ぁ-ゖァ-ヺ]/.test(ja)) return { ok: true, text: ja, lang: 'ja', img };
      banner('再按中文识别一遍…');
      const zh = tidy((await (await worker('chi_sim+eng')).recognize(file)).data.text || '');
      return zh ? { ok: true, text: zh, lang: 'zh', img } : { ok: true, text: ja, lang: 'ja', img };
    } catch (e) {
      return { ok: false, err: '识别失败：' + friendly(e) };
    } finally { banner(''); }
  }
  function choose(id) {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    inp.addEventListener('change', async () => { const f = inp.files && inp.files[0]; cb(id, f ? await ocr(f) : { ok: false, err: '' }); });
    inp.addEventListener('cancel', () => cb(id, { ok: false, err: '' }));
    inp.click();
  }
  async function shareImage(file) {
    const o = await ocr(file);
    if (window.onShared) window.onShared(JSON.stringify(o));
  }
  document.addEventListener('paste', e => {
    const f = [...(e.clipboardData ? e.clipboardData.items : [])].find(i => i.kind === 'file' && /^image\//.test(i.type));
    if (f) { e.preventDefault(); shareImage(f.getAsFile()); }
  });
  let dragDepth = 0;
  document.addEventListener('dragenter', e => { if ([...(e.dataTransfer || {}).types || []].includes('Files')) { dragDepth++; document.body.classList.add('dragging'); } });
  document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => {
    e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging');
    const f = [...(e.dataTransfer ? e.dataTransfer.files : [])].find(x => /^image\//.test(x.type));
    if (f) shareImage(f);
    else { const t = e.dataTransfer && e.dataTransfer.getData('text/plain'); if (t && window.onShared) window.onShared(JSON.stringify({ ok: true, text: t })); }
  });

  // ---------- storage
  const KEY = n => 'furigana-' + n;
  function save(name, data) {
    try { localStorage.setItem(KEY(name), data); }
    catch (e) {
      try { const h = JSON.parse(data); h.forEach(m => { if (m && m.img) m.img = null; }); localStorage.setItem(KEY(name), JSON.stringify(h.slice(-40))); } catch (e2) { }
    }
  }

  // ---------- speech
  let voices = [];
  const loadVoices = () => { try { voices = speechSynthesis.getVoices(); } catch (e) { } };
  if (self.speechSynthesis) { loadVoices(); speechSynthesis.addEventListener('voiceschanged', loadVoices); }

  const LABELS = {
    mlkit: '浏览器内置离线翻译',
    offDesc: '离线优先：用浏览器内置的离线翻译（新版 Chrome），没网也能用；在线优先：质量通常更好',
    mlTitle: '浏览器离线翻译模型',
    mlBtn: '下载浏览器的离线翻译模型（日语、中文、英语）',
    mlWait: '下载中…（由浏览器负责，可能要几分钟）',
    mlNo: '这个浏览器用不了离线翻译：',
    mlAbout: '离线翻译：浏览器内置翻译（Chrome Translator API）；图片识别：Tesseract.js',
    helloImg: '中文/英文/图片：翻译成日语并标好假名（需要联网，免费）。截图可以直接 Ctrl+V 粘贴，或者拖进窗口。'
  };

  window.JP = {
    label: k => LABELS[k] || null,
    ready: () => failed || (tokenizer && meta ? '1' : '0'),
    tokenize(text) {
      if (!tokenizer) return '[]';
      return JSON.stringify(tokenizer.tokenize(text).map(t => ({
        s: t.surface_form, p: [t.pos, t.pos_detail_1, t.pos_detail_2, t.pos_detail_3], ct: t.conjugated_type, cf: t.conjugated_form,
        b: !t.basic_form || t.basic_form === '*' ? t.surface_form : t.basic_form, r: t.reading || '*', k: t.word_type === 'KNOWN'
      })));
    },
    lookup: w => lookup(w),
    reverse: (q, l) => reverse(q, l),
    notJis: t => String(notJis(t)),
    meta: () => JSON.stringify(Object.assign({}, meta || {}, { app: '网页版 · 词典 ' + ((meta && meta.built) || '') })),
    online: () => navigator.onLine === false ? '0' : '1',
    translate(id, text, src, tgt, engine) {
      const f = engine === 'mlkit' ? browserTr : engine === 'mymemory' ? myMemory : google;
      f(text, src, tgt).then(o => cb(id, o), e => cb(id, { ok: false, err: friendly(e) }));
    },
    async mlStatus(id) {
      if (!hasLocal()) return cb(id, { ok: false, err: '需要新版 Chrome（138 以上）。没有它也没关系，联网时会用在线翻译。' });
      try {
        const av = async (s, t) => (await self.Translator.availability({ sourceLanguage: s, targetLanguage: t })) === 'available';
        const langs = [];
        if (await av('ja', 'zh')) langs.push('ja', 'zh');
        if (await av('en', 'ja')) langs.push('en');
        cb(id, { ok: true, langs: [...new Set(langs)] });
      } catch (e) { cb(id, { ok: false, err: friendly(e) }); }
    },
    mlDownload(id) {
      if (!hasLocal()) return cb(id, { ok: false, err: '这个浏览器没有内置离线翻译' });
      // started inside the click, which the browser requires before it downloads a model
      const pairs = [['ja', 'zh'], ['zh', 'ja'], ['en', 'ja']];
      Promise.all(pairs.map(([s, t]) => self.Translator.create({ sourceLanguage: s, targetLanguage: t }).then(tr => { local[s + '>' + t] = tr; })))
        .then(() => cb(id, { ok: true }), e => cb(id, { ok: false, err: friendly(e) }));
    },
    pickImage: id => choose(id),
    takePhoto: id => choose(id),
    speak(text) {
      if (!self.speechSynthesis) return '这个浏览器不能朗读';
      const ja = voices.filter(v => /^ja/i.test(v.lang));
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ja-JP'; u.rate = 0.95;
      if (ja.length) u.voice = ja.find(v => /Nanami|Google|Kyoko|Haruka|Ayumi/i.test(v.name)) || ja[0];
      speechSynthesis.cancel(); speechSynthesis.speak(u);
      return ja.length || !voices.length ? 'ok' : '电脑没有日语语音：Windows 设置 → 时间和语言 → 语音 → 添加语音 → 日语';
    },
    copy(text) {
      if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => fallbackCopy(text)); else fallbackCopy(text);
    },
    save: (n, d) => save(n, d),
    load: n => { try { return localStorage.getItem(KEY(n)) || ''; } catch (e) { return ''; } }
  };
  function fallbackCopy(text) {
    const t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch (e) { } t.remove();
  }

  // ---------- start: dictionary metadata + Kuromoji
  function done() { if (tokenizer && meta && window.onReady) window.onReady(); }
  function fail(m) { failed = m; if (window.onReady) window.onReady(m); }
  document.addEventListener('DOMContentLoaded', () => {
    const cam = document.getElementById('cam'); if (cam) cam.hidden = true;
    const pick = document.getElementById('pick'); if (pick) pick.title = '选图片（也可以 Ctrl+V 粘贴截图，或拖进来）';
    const q = document.getElementById('q'); if (q) q.placeholder = '输入日语、中文或英文，回车发送（Shift+回车换行）';
    banner('正在加载离线词典…第一次打开要下载约 20MB，之后就快了');
  });
  fetch(DATA + 'meta.json').then(r => r.json()).then(m => { meta = m; done(); }).catch(() => fail('词典信息下载失败，请刷新'));
  if (!self.kuromoji) fail('分词组件没有加载');
  else self.kuromoji.builder({ dicPath: 'kuromoji/dict/' }).build((err, t) => { if (err) fail('离线词典下载失败：' + err); else { tokenizer = t; done(); } });
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => { }));
  }
})();
