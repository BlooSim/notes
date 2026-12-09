// Japanese text helpers: furigana, IME typing keys, part of speech in Chinese, conjugation.
// Pure functions; tokens come from Kuromoji (IPADIC) through the Android bridge:
//   {s: surface, p: [pos1,pos2,pos3,pos4], ct: conjType, cf: conjForm, b: base, r: reading(katakana), k: known}
(function (root) {
  'use strict';
  const J = {};
  const KJ = '㐀-䶿一-鿿豈-﫿々〆ヵヶ';
  const reKanji = new RegExp('[' + KJ + ']');
  const reRuns = new RegExp('[' + KJ + ']+|[^' + KJ + ']+', 'g');

  J.k2h = s => (s || '').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
  J.h2k = s => (s || '').replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60));
  J.hasKanji = s => reKanji.test(s || '');
  J.hasKana = s => /[ぁ-ゖァ-ヺ]/.test(s || '');
  J.isKana = s => /^[ぁ-ゟ゠-ヿー]+$/.test(s || '');
  J.hasLatin = s => /[A-Za-z]/.test(s || '');
  J.isPunct = s => /^[\s　-〿＀-／：-＠［-｀｛-･!-\/:-@\[-`{-~・…‥「」『』（）【】]+$/.test(s || '');

  // ---- furigana: split a word into [text, reading|null] parts so okurigana keeps no ruby
  J.furi = function (surf, read) {
    if (!read || read === '*' || !J.hasKanji(surf)) return [[surf, null]];
    const r = J.k2h(read);
    const runs = surf.match(reRuns) || [surf];
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      const re = new RegExp('^' + runs.map(x => reKanji.test(x) ? '(.+?)' : '(' + esc(J.k2h(x)) + ')').join('') + '$');
      const m = r.match(re);
      if (m) return runs.map((x, i) => reKanji.test(x) ? [x, m[i + 1]] : [x, null]);
    } catch (e) { /* fall through */ }
    return [[surf, r]];
  };

  // ---- IME typing keys (romaji you actually press on a Japanese keyboard)
  const B = {
    'あ': 'a', 'い': 'i', 'う': 'u', 'え': 'e', 'お': 'o', 'か': 'ka', 'き': 'ki', 'く': 'ku', 'け': 'ke', 'こ': 'ko',
    'さ': 'sa', 'し': 'shi', 'す': 'su', 'せ': 'se', 'そ': 'so', 'た': 'ta', 'ち': 'chi', 'つ': 'tsu', 'て': 'te', 'と': 'to',
    'な': 'na', 'に': 'ni', 'ぬ': 'nu', 'ね': 'ne', 'の': 'no', 'は': 'ha', 'ひ': 'hi', 'ふ': 'fu', 'へ': 'he', 'ほ': 'ho',
    'ま': 'ma', 'み': 'mi', 'む': 'mu', 'め': 'me', 'も': 'mo', 'や': 'ya', 'ゆ': 'yu', 'よ': 'yo',
    'ら': 'ra', 'り': 'ri', 'る': 'ru', 'れ': 're', 'ろ': 'ro', 'わ': 'wa', 'ゐ': 'wi', 'ゑ': 'we', 'を': 'wo',
    'が': 'ga', 'ぎ': 'gi', 'ぐ': 'gu', 'げ': 'ge', 'ご': 'go', 'ざ': 'za', 'じ': 'ji', 'ず': 'zu', 'ぜ': 'ze', 'ぞ': 'zo',
    'だ': 'da', 'ぢ': 'di', 'づ': 'du', 'で': 'de', 'ど': 'do', 'ば': 'ba', 'び': 'bi', 'ぶ': 'bu', 'べ': 'be', 'ぼ': 'bo',
    'ぱ': 'pa', 'ぴ': 'pi', 'ぷ': 'pu', 'ぺ': 'pe', 'ぽ': 'po', 'ゔ': 'vu',
    'ぁ': 'la', 'ぃ': 'li', 'ぅ': 'lu', 'ぇ': 'le', 'ぉ': 'lo', 'ゃ': 'lya', 'ゅ': 'lyu', 'ょ': 'lyo', 'ゎ': 'lwa', 'ゕ': 'lka', 'ゖ': 'lke'
  };
  const D = {};
  const yRow = { 'き': 'ky', 'ぎ': 'gy', 'に': 'ny', 'ひ': 'hy', 'び': 'by', 'ぴ': 'py', 'み': 'my', 'り': 'ry', 'ぢ': 'dy' };
  for (const c in yRow) { D[c + 'ゃ'] = yRow[c] + 'a'; D[c + 'ゅ'] = yRow[c] + 'u'; D[c + 'ょ'] = yRow[c] + 'o'; D[c + 'ぇ'] = yRow[c] + 'e'; }
  for (const [c, p] of [['し', 'sh'], ['ち', 'ch'], ['じ', 'j']]) { D[c + 'ゃ'] = p + 'a'; D[c + 'ゅ'] = p + 'u'; D[c + 'ょ'] = p + 'o'; D[c + 'ぇ'] = p + 'e'; }
  Object.assign(D, {
    'ふぁ': 'fa', 'ふぃ': 'fi', 'ふぇ': 'fe', 'ふぉ': 'fo', 'ふゅ': 'fyu', 'てぃ': 'thi', 'てゅ': 'thu', 'でぃ': 'dhi', 'でゅ': 'dhu',
    'とぅ': 'twu', 'どぅ': 'dwu', 'うぃ': 'wi', 'うぇ': 'we', 'うぉ': 'who', 'ゔぁ': 'va', 'ゔぃ': 'vi', 'ゔぇ': 've', 'ゔぉ': 'vo',
    'つぁ': 'tsa', 'つぃ': 'tsi', 'つぇ': 'tse', 'つぉ': 'tso', 'いぇ': 'ye', 'くぁ': 'kwa', 'ぐぁ': 'gwa', 'すぃ': 'swi', 'ずぃ': 'zwi'
  });

  const PU = { '、': ',', '。': '.', '・': '/', '「': '[', '」': ']', '？': '?', '！': '!', '　': ' ', ' ': ' ', '～': '~' };
  // returns [{kana, keys, kind}] kind: '' | 'sokuon' (っ) | 'long' (ー) | 'n' (ん) | 'other'
  J.keys = function (kana) {
    const h = J.k2h(kana || '');
    const units = [];
    for (let i = 0; i < h.length;) {
      const two = h.substr(i, 2);
      if (two.length === 2 && D[two]) { units.push({ kana: two, keys: D[two], kind: '' }); i += 2; continue; }
      const c = h[i];
      if (c === 'っ') units.push({ kana: c, keys: '', kind: 'sokuon' });
      else if (c === 'ー' || c === '〜' || c === '～') units.push({ kana: 'ー', keys: '-', kind: 'long' });
      else if (c === 'ん') units.push({ kana: c, keys: '', kind: 'n' });
      else if (B[c]) units.push({ kana: c, keys: B[c], kind: '' });
      else if (PU[c]) units.push({ kana: c, keys: PU[c], kind: 'other' });
      else units.push({ kana: c, keys: c, kind: 'other' });
      i++;
    }
    for (let i = 0; i < units.length; i++) {
      const u = units[i], nx = units[i + 1];
      if (u.kind === 'sokuon') {
        const k = nx && nx.kind === '' ? nx.keys : '';
        u.keys = k && /^[bcdfghjkmpqrstvwxyz]/.test(k) ? k[0] : 'ltu';
      } else if (u.kind === 'n') {
        const k = nx ? (nx.kind === 'n' ? 'n' : nx.keys) : '';
        u.keys = !nx || nx.kind === 'n' || /^[aiueony]/.test(k) ? 'nn' : 'n';
      }
    }
    // restore the original script (katakana stays katakana) for display
    let pos = 0; const src = kana || '';
    for (const u of units) { u.kana = src.substr(pos, u.kana.length); pos += u.kana.length; }
    return units;
  };
  J.keyString = kana => J.keys(kana).map(u => u.keys).join('');
  // kana a token is typed with (its reading, or the text itself for kana / symbols / unknown words)
  J.tokKana = t => (t.r && t.r !== '*' ? t.r : t.s);
  // typing units for a run of tokens, computed across token edges (っ at the end of 行っ needs the next token)
  J.keysFor = function (toks) {
    const all = J.keys(toks.map(J.tokKana).join(''));
    const out = []; let i = 0;
    for (const t of toks) {
      const n = J.tokKana(t).length, mine = []; let len = 0;
      while (i < all.length && len < n) { mine.push(all[i]); len += all[i].kana.length; i++; }
      out.push(mine);
    }
    return out;
  };

  // ---- part of speech, in the words a Chinese learner uses
  const JM = {
    'v1': '二类动词（一段）', 'v1-s': '二类动词（一段·特殊）', 'vk': '三类动词（カ变「来る」）', 'vs-i': '三类动词（サ变「する」）',
    'vs-s': '三类动词（サ变）', 'vz': '三类动词（ザ变）', 'vs': '名词＋する 可作三类动词', 'vs-c': '三类动词（文语サ变）',
    'adj-i': 'い形容词（一类形容词）', 'adj-ix': 'い形容词（「いい/よい」特殊）', 'adj-na': 'な形容词（二类形容词）',
    'adj-no': '可加「の」修饰名词', 'adj-pn': '连体词（只修饰名词）', 'adj-t': 'たる形容词', 'adj-f': '修饰名词用',
    'adv': '副词', 'adv-to': '副词（可加「と」）', 'n': '名词', 'n-adv': '名词（可作副词）', 'n-t': '时间名词', 'n-suf': '名词后缀',
    'n-pref': '名词前缀', 'pn': '代词', 'num': '数词', 'ctr': '量词', 'exp': '短语/惯用说法', 'int': '感叹词', 'conj': '接续词',
    'prt': '助词', 'aux': '助动词', 'aux-v': '助动词', 'aux-adj': '补助形容词', 'pref': '接头词', 'suf': '接尾词', 'cop': '系动词（だ）',
    'vi': '自动词', 'vt': '他动词', 'v5r-i': '一类动词（五段·否定用「ない」）', 'v5aru': '一类动词（五段·敬语特殊）',
    'v5k-s': '一类动词（五段·て形「って」）', 'v5u-s': '一类动词（五段·特殊）', 'unc': '未分类'
  };
  J.jmPosZh = function (codes) {
    const out = [];
    for (const c of codes || []) {
      let z = JM[c];
      if (!z && /^v5/.test(c)) z = '一类动词（五段）';
      if (!z && /^v2|^v4/.test(c)) z = '古语动词';
      if (z && !out.includes(z)) out.push(z);
    }
    return out;
  };

  // from a Kuromoji token, when the dictionary has nothing better
  J.tokPosZh = function (t) {
    const [p1, p2, p3] = t.p || [];
    const ct = t.ct || '';
    if (p1 === '動詞') {
      if (p2 === '非自立') return ['补助动词'];
      if (p2 === '接尾') return ['动词后缀'];
      if (/^五段/.test(ct)) return ['一类动词（五段）'];
      if (/^一段/.test(ct)) return ['二类动词（一段）'];
      if (/^カ変/.test(ct)) return ['三类动词（カ变「来る」）'];
      if (/^サ変/.test(ct)) return ['三类动词（サ变「する」）'];
      return ['动词'];
    }
    if (p1 === '形容詞') return [p2 === '非自立' ? '补助形容词' : 'い形容词（一类形容词）'];
    if (p1 === '名詞') {
      if (p2 === '形容動詞語幹') return ['な形容词（二类形容词）'];
      if (p2 === 'サ変接続') return ['名词', '名词＋する 可作三类动词'];
      if (p2 === '代名詞') return ['代词'];
      if (p2 === '数') return ['数词'];
      if (p2 === '固有名詞') return ['专有名词' + ({ '人名': '（人名）', '地域': '（地名）', '組織': '（组织名）' }[p3] || '')];
      if (p2 === '副詞可能') return ['名词（可作副词）'];
      if (p2 === '接尾') return ['接尾词'];
      if (p2 === '非自立') return ['形式名词'];
      return ['名词'];
    }
    const M = { '副詞': '副词', '連体詞': '连体词（只修饰名词）', '接続詞': '接续词', '感動詞': '感叹词', '助動詞': '助动词', '接頭詞': '接头词', 'フィラー': '语气填充词', '記号': '符号' };
    if (p1 === '助詞') return ['助词' + ({ '格助詞': '（格助词）', '係助詞': '（提示助词）', '副助詞': '（副助词）', '接続助詞': '（接续助词）', '終助詞': '（语气助词）', '並立助詞': '（并列助词）', '連体化': '（の）' }[p2] || '')];
    return [M[p1] || p1 || '未知'];
  };

  // which conjugation table fits
  J.conjType = function (t, jmCodes) {
    const c = jmCodes || [];
    const has = x => c.includes(x);
    const b = t ? t.b : '';
    if (t && t.p[0] === '動詞') {
      if (/^カ変/.test(t.ct)) return 'vk';
      if (/^サ変/.test(t.ct)) return 'vs-i';
      if (/^一段/.test(t.ct)) return 'v1';
      if (/^五段/.test(t.ct)) {
        if (b === '行く' || b === 'いく' || b === '逝く') return 'v5k-s';
        if (b === 'ある' || b === '有る' || b === '在る') return 'v5r-i';
        if (/^五段・ラ行特殊/.test(t.ct)) return 'v5aru';
        if (/^五段・ワ行ウ音便/.test(t.ct)) return 'v5u-s';
        return 'v5';
      }
    }
    if (t && t.p[0] === '形容詞') return /いい$/.test(b) ? 'adj-ix' : 'adj-i';
    if (t && t.p[0] === '名詞' && t.p[1] === '形容動詞語幹') return 'adj-na';
    if (t && t.p[0] === '名詞' && t.p[1] === 'サ変接続') return 'vs';
    for (const x of ['vk', 'vs-i', 'vs-s', 'v1', 'v5k-s', 'v5r-i', 'v5aru', 'v5u-s', 'adj-ix', 'adj-i', 'adj-na']) if (has(x)) return x;
    if (c.some(x => /^v5/.test(x))) return 'v5';
    if (has('vs')) return 'vs';
    return '';
  };

  const GO = { 'う': 'いわえお', 'く': 'きかけこ', 'ぐ': 'ぎがげご', 'す': 'しさせそ', 'つ': 'ちたてと', 'ぬ': 'になねの', 'ぶ': 'びばべぼ', 'む': 'みまめも', 'る': 'りられろ' };
  const TE = { 'う': 'って', 'つ': 'って', 'る': 'って', 'む': 'んで', 'ぶ': 'んで', 'ぬ': 'んで', 'く': 'いて', 'ぐ': 'いで', 'す': 'して' };
  // returns [[label, form]] (forms are written words; readings come from the tokenizer)
  J.conjugate = function (base, type) {
    const F = [];
    const add = (l, f) => F.push([l, f]);
    if (!base) return F;
    if (type === 'v1') {
      const s = base.slice(0, -1);
      add('ます形（礼貌）', s + 'ます'); add('て形', s + 'て'); add('た形（过去）', s + 'た'); add('ない形（否定）', s + 'ない');
      add('可能形', s + 'られる'); add('意向形（～吧）', s + 'よう'); add('ば形（如果）', s + 'れば'); add('被动形', s + 'られる'); add('使役形', s + 'させる'); add('命令形', s + 'ろ');
      return F;
    }
    if (/^v5/.test(type)) {
      const last = base.slice(-1), st = base.slice(0, -1), g = GO[last];
      if (!g) return F;
      const [i, a, e, o] = g;
      let te = st + TE[last];
      if (type === 'v5k-s') te = st + 'って';
      if (type === 'v5u-s') te = st + 'うて';
      const ta = te.replace(/て$/, 'た').replace(/で$/, 'だ');
      const masu = type === 'v5aru' ? st + 'います' : st + i + 'ます';
      add('ます形（礼貌）', masu); add('て形', te); add('た形（过去）', ta);
      add('ない形（否定）', type === 'v5r-i' ? 'ない' : st + a + 'ない');
      add('可能形', st + e + 'る'); add('意向形（～吧）', st + o + 'う'); add('ば形（如果）', st + e + 'ば');
      add('被动形', st + a + 'れる'); add('使役形', st + a + 'せる'); add('命令形', type === 'v5aru' ? st + 'い' : st + e);
      return type === 'v5r-i' ? F.filter(x => !/可能|被动|使役/.test(x[0])) : F;
    }
    if (type === 'vk') {
      const k = base.endsWith('来る') ? base.slice(0, -2) + '来' : null;
      const p = base.slice(0, -2);
      const m = k ? [k + 'ます', k + 'て', k + 'た', k + 'ない', k + 'られる', k + 'よう', k + 'れば', k + 'させる', k + 'い']
        : [p + 'きます', p + 'きて', p + 'きた', p + 'こない', p + 'こられる', p + 'こよう', p + 'くれば', p + 'こさせる', p + 'こい'];
      ['ます形（礼貌）', 'て形', 'た形（过去）', 'ない形（否定）', '可能形', '意向形（～吧）', 'ば形（如果）', '使役形', '命令形'].forEach((l, i) => add(l, m[i]));
      return F;
    }
    if (type === 'vs-i' || type === 'vs-s' || type === 'vs') {
      const p = type === 'vs' ? base : base.replace(/する$/, '');
      add('辞书形', p + 'する'); add('ます形（礼貌）', p + 'します'); add('て形', p + 'して'); add('た形（过去）', p + 'した');
      add('ない形（否定）', p + 'しない'); add('可能形', p ? p + 'できる' : 'できる'); add('意向形（～吧）', p + 'しよう');
      add('ば形（如果）', p + 'すれば'); add('被动形', p + 'される'); add('使役形', p + 'させる');
      return F;
    }
    if (type === 'adj-i' || type === 'adj-ix') {
      const s = type === 'adj-ix' || /いい$/.test(base) ? base.slice(0, -2) + 'よ' : base.slice(0, -1);
      add('礼貌形', base + 'です'); add('过去形', s + 'かった'); add('否定形', s + 'くない'); add('过去否定', s + 'くなかった');
      add('て形', s + 'くて'); add('副词形', s + 'く'); add('ば形（如果）', s + 'ければ');
      return F;
    }
    if (type === 'adj-na') {
      add('简体', base + 'だ'); add('礼貌形', base + 'です'); add('过去形', base + 'だった'); add('否定形', base + 'じゃない');
      add('て形', base + 'で'); add('副词形', base + 'に'); add('修饰名词', base + 'な～');
      return F;
    }
    return F;
  };

  // ---- what the little words after a verb mean
  const AUX = {
    'ます': '礼貌（ます）', 'です': '礼貌（です）', 'た': '过去（た）', 'だ': '断定（だ）', 'ない': '否定（ない）', 'ぬ': '否定（ぬ）', 'ん': '否定（ん）',
    'たい': '想要（たい）', 'て': 'て形', 'で': 'て形', 'いる': '正在/状态（ている）', 'ある': '状态（てある）', 'おく': '预先做（ておく）',
    'しまう': '完了/遗憾（てしまう）', 'ちゃう': '完了/遗憾（ちゃう）', 'みる': '试试（てみる）', 'くる': '…起来（てくる）', 'いく': '…下去（ていく）',
    'れる': '被动/可能/尊敬（れる）', 'られる': '被动/可能/尊敬（られる）', 'せる': '使役（せる）', 'させる': '使役（させる）',
    'う': '意向（う）', 'よう': '意向（よう）', 'ば': '条件（ば）', 'たら': '条件（たら）', 'そう': '样态（そう）', 'らしい': '推测（らしい）',
    'ください': '请（ください）', 'くださる': '请（ください）', 'もらう': '请人做（てもらう）', 'あげる': '为人做（てあげる）', 'くれる': '为我做（てくれる）'
  };
  J.auxZh = t => AUX[t.b] || AUX[t.s] || null;

  // short Chinese explanations for particles, so tapping は or を says something useful
  const PART = {
    'は': '提示主题（“关于…”）。作助词时读 wa，但打字要打 ha', 'が': '主语标记；句尾接续时表示“但是”', 'を': '宾语标记（动作的对象）。读 o，打字打 wo',
    'に': '时间点、存在的地点、对象、目的、变化的结果', 'へ': '方向（“往…”）。读 e，打字打 he', 'で': '动作的地点、手段/工具、原因、范围',
    'と': '“和…”；引用（“说…”）；条件（“一…就”）', 'の': '“的”；也可把动词变成名词', 'も': '“也”', 'から': '“从…”；“因为…”',
    'まで': '“到…为止”', 'より': '“比…”；“从…”', 'や': '列举（“…和…等”）', 'か': '疑问；“或者”', 'ね': '语气：确认、征求同意（“…吧/呢”）',
    'よ': '语气：提醒、告诉对方', 'けど': '“但是”（口语）', 'けれど': '“但是”', 'けれども': '“但是”', 'し': '列举理由（“又…又…”）', 'ので': '“因为…”',
    'のに': '“明明…却…”', 'ながら': '“一边…一边…”', 'て': '连接前后动作（て形）', 'ば': '条件（“如果…”）', 'だけ': '“只，仅”', 'しか': '“只”（后面接否定）',
    'ばかり': '“光是…”；“刚刚…”', 'など': '“等等”', 'って': '引用或提出话题（口语）', 'な': '句尾：禁止（“不要…”）或感叹', 'わ': '语气（女性用语/关西）',
    'ぞ': '语气（男性用语，强调）', 'ぜ': '语气（男性用语）', 'さ': '语气（口语）', 'ても': '“即使…也”', 'でも': '“即使…”；“…之类的”', 'たり': '列举动作（“又…又…”）',
    'ほど': '程度（“…左右/越…越”）', 'くらい': '“大约”；程度', 'ぐらい': '“大约”；程度', 'こそ': '强调（“正是…”）', 'さえ': '“连…都”', 'ずつ': '“各…，每…”'
  };
  J.gramZh = t => t.p[0] === '助詞' ? (PART[t.s] || null) : t.p[0] === '助動詞' ? (AUX[t.b] || AUX[t.s] || null) : null;
  // kana to show for a token: words written in kana keep their script; kanji get hiragana
  J.kanaOf = t => J.isKana(t.s) ? t.s : J.k2h(J.tokKana(t));
  J.kanaLine = toks => toks.filter(t => !/^\s+$/.test(t.s)).map((t, i) => (i > 0 && J.isContent(t) ? ' ' : '') + J.kanaOf(t)).join('');

  const CONTENT = ['名詞', '動詞', '形容詞', '副詞', '連体詞', '接続詞', '感動詞', '接頭詞'];
  J.isContent = t => CONTENT.includes(t.p[0]) && !(t.p[1] === '非自立' && t.p[0] !== '名詞') && t.p[1] !== '接尾';
  // a "word" = one content token plus the auxiliaries / suffixes that hang on it
  J.wordInfo = function (toks) {
    const tk = toks.filter(t => !J.isPunct(t.s) && t.p[0] !== '記号');
    if (!tk.length) return null;
    const ci = tk.findIndex(J.isContent);
    if (ci < 0) return tk.length === 1 ? { head: tk[0], rest: [] } : null;
    if (tk.slice(0, ci).some(t => t.p[0] !== '接頭詞')) return null;
    const rest = tk.slice(ci + 1);
    const suru = tk[ci].p[0] === '名詞' && tk[ci].p[1] === 'サ変接続';
    const ok = rest.every(t => t.p[0] === '助動詞' || (suru && t.p[0] === '動詞' && /^サ変/.test(t.ct)) || (t.p[0] === '動詞' && (t.p[1] === '非自立' || t.p[1] === '接尾')) ||
      (t.p[0] === '形容詞' && t.p[1] === '非自立') || (t.p[0] === '名詞' && t.p[1] === '接尾') ||
      (t.p[0] === '助詞' && t.p[1] === '接続助詞' && /^(て|で|ば|ちゃ)$/.test(t.s)));
    if (!ok) return null;
    if (tk[ci].p[0] === '名詞' && rest.some(t => t.p[0] === '名詞')) return null;
    return { head: tk[ci], pre: tk.slice(0, ci), rest };
  };

  // decide how to treat what the user typed
  J.route = function (text) {
    const t = (text || '').trim();
    if (!t) return 'empty';
    if (J.hasKana(t)) return 'ja';
    if (J.hasKanji(t)) return 'han';      // kanji only: Japanese word or Chinese, decided with the dictionary
    if (J.hasLatin(t)) return 'en';
    return 'ja';
  };

  root.J = J;
  if (typeof module !== 'undefined') module.exports = J;
})(typeof window !== 'undefined' ? window : globalThis);
