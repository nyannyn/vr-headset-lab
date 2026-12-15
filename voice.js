// Matching what was heard against the spell words, in Chinese and English, forgiving small mistakes.

// a few simplified characters that show up in the spell words, turned into traditional ones
const S2T = { 闪: '閃', 电: '電', 护: '護', 疗: '療', 冻: '凍', 击: '擊', 发: '發', 龙: '龍', 风: '風', 卷: '捲',
  鸣: '鳴', 术: '術', 遁: '遁', 晶: '晶', 御: '御', 复: '復', 铠: '鎧', 盔: '盔', 体: '體', 气: '氣', 龟: '龜',
  丸: '丸', 万: '萬', 伏: '伏', 绝: '絕', 对: '對', 愈: '愈', 补: '補', 防: '防', 罩: '罩', 鸟: '鳥', 掌: '掌' };

export function normalize(text) {
  let s = String(text).normalize('NFKC').toLowerCase();
  s = s.replace(/[一-鿿]/g, (c) => S2T[c] || c);
  return s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const isCjk = (s) => /[㐀-鿿]/.test(s);

function lev(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

// how well one spell word appears in the heard text, 0..1
export function phraseScore(heardNorm, phrase) {
  const p = normalize(phrase);
  if (!p) return 0;
  const compact = heardNorm.replace(/ /g, '');
  const pc = p.replace(/ /g, '');
  if (isCjk(pc)) {
    if (compact.includes(pc)) return 1;
    // slide a window of the same length over the heard text and count matching characters
    const chars = [...compact]; const want = [...pc]; const n = want.length;
    if (n < 2 || chars.length < n - 1) return 0;
    let best = 0;
    for (let i = 0; i + n - 1 <= chars.length; i++) {
      const win = chars.slice(i, i + n);
      const pool = [...win]; let hit = 0;
      for (const c of want) { const k = pool.indexOf(c); if (k >= 0) { hit++; pool.splice(k, 1); } }
      best = Math.max(best, hit / n);
    }
    // two-character words must match exactly, longer ones may miss one character
    return n === 2 ? (best === 1 ? 1 : 0) : best >= (n - 1) / n ? best * 0.95 : 0;
  }
  // English: compare against groups of heard words with the same word count, by spelling distance
  const words = heardNorm.split(' ').filter(Boolean);
  const k = p.split(' ').length;
  let best = 0;
  for (let len = Math.max(1, k - 1); len <= k + 1; len++) {
    for (let i = 0; i + len <= words.length; i++) {
      const w = words.slice(i, i + len).join('');
      const d = lev(w, pc);
      best = Math.max(best, 1 - d / Math.max(w.length, pc.length));
    }
  }
  if (best === 1) return 1;
  if (pc.length <= 3) return 0;
  return best >= 0.72 ? best * 0.95 : 0;
}

// best spell for the heard text, or null
export function matchSpell(heard, spells) {
  const h = normalize(heard);
  if (!h) return null;
  let best = null;
  for (const sp of spells) {
    for (const word of sp.voice || []) {
      const score = phraseScore(h, word);
      if (score > 0 && (!best || score > best.score || (score === best.score && word.length > best.word.length))) best = { spell: sp, word, score };
    }
  }
  return best;
}
