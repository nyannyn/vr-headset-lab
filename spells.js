// ============================================================
// 法術表：想改咒語、手印、傷害，只要改這個檔案
// ============================================================
//
// seals：手印順序（要連續比出來，每個手印停一下，大約 0.2 秒，整串在 4 秒內比完）
//   seals 是空的 [] 代表不用結印：用 gesture 的單一動作施放。
// gesture：'punch' 握拳往前推出去，或握拳停住 0.8 秒。
//          'point' 食指指出去（其他手指握起來）停 0.3 秒，就從指尖沿著食指的方向射出雷射，
//          一直指著就一直射，會持續扣魔力。沒有在結印的時候才會射；
//          結印到一半、下一個剛好是「指」的時候，指出去算手印，不會射雷射。
//          所以法術的第一個手印不要用「指」。
//   可以用的手印（相機認得的 7 種手勢）：
//     '拳'  握拳          '掌'  張開手掌      '指'  食指伸直（朝上或指出去）
//     '剪'  比 V（剪刀）   '讚'  大拇指朝上    '倒'  大拇指朝下
//     '愛'  比「我愛你」（大拇指、食指、小指伸直）
//   同一個法術裡，相鄰兩個手印不能一樣。
//
// voice：唸出來會施法的詞，中文英文都可以，想加自己的詞直接加在後面。
//   不用完全唸對，差一兩個字也會認得。英文大小寫沒關係。
//   最後幾個是經典電影、動漫的咒語彩蛋。
//
// kind：'attack' 攻擊、'shield' 護盾、'heal' 回血、'beam' 持續的光束（perSec 每秒扣的魔力，dps 每秒傷害）
// cost：要花的魔力（滿的是 100，每秒回 8）
// damage：打中對方扣的血（滿的是 100）
// speed：飛多快（公尺 / 秒），越快越難擋
// ============================================================

export const SPELLS = [
  {
    id: 'punch',
    name: '拳氣彈',
    kind: 'attack', cost: 8, damage: 8, speed: 10, color: 0xffd36b,
    seals: [], gesture: 'punch',
    voice: [
      '拳氣', '出拳', '氣彈', 'punch', 'smash', 'hit',
      // 彩蛋
      '波動拳', 'hadouken', '天馬流星拳',
    ],
  },
  {
    id: 'laser',
    name: '雷射光',
    kind: 'beam', cost: 4, perSec: 18, dps: 22, cooldown: 0.5, color: 0xff3b5c,
    seals: [], gesture: 'point',
    voice: [
      '雷射', '激光', '光線', 'laser', 'beam', 'ray',
      // 彩蛋
      '斯派修姆光線', 'specium', '鐳射眼', 'optic blast', '光子砲',
    ],
  },
  {
    id: 'fire',
    name: '赤焰珠',
    kind: 'attack', cost: 20, damage: 15, speed: 6, color: 0xff6a1a,
    seals: ['剪', '拳', '指'],
    voice: [
      '火球', '赤焰', '焰珠', '火焰', 'fireball', 'fire', 'ember',
      // 彩蛋
      '火焰熊熊', 'incendio', '豪火球之術', '豪火球', '火遁', 'katon',
    ],
  },
  {
    id: 'thunder',
    name: '雷鳴矛',
    kind: 'attack', cost: 30, damage: 20, speed: 18, color: 0x9ad8ff,
    seals: ['剪', '指', '掌'],
    voice: [
      '雷擊', '閃電', '雷鳴', 'thunder', 'lightning', 'bolt',
      // 彩蛋
      '千鳥', 'chidori', '去去武器走', 'expelliarmus', '十萬伏特', 'thunderbolt',
    ],
  },
  {
    id: 'frost',
    name: '霜晶刃',
    kind: 'attack', cost: 15, damage: 12, speed: 8, color: 0xb8f4ff,
    seals: ['讚', '剪', '拳'],
    voice: [
      '冰霜', '冰凍', '霜晶', '冰箭', 'frost', 'freeze', 'ice',
      // 彩蛋
      'glacius', '冰凍三尺',
    ],
  },
  {
    id: 'wind',
    name: '風旋丸',
    kind: 'attack', cost: 25, damage: 18, speed: 7, color: 0x7dffb0,
    seals: ['掌', '倒', '拳'],
    voice: [
      '風旋', '旋風', '龍捲風', 'wind', 'tornado', 'cyclone',
      // 彩蛋
      '螺旋丸', 'rasengan', '龜派氣功', 'kamehameha',
    ],
  },
  {
    id: 'shield',
    name: '星盾',
    kind: 'shield', cost: 25, duration: 3, color: 0x6fa8ff,
    seals: ['拳', '掌'],
    voice: [
      '護盾', '防護罩', '星盾', '防禦', 'shield', 'protect', 'guard', 'block',
      // 彩蛋
      '盔甲護身', 'protego', '絕對防禦', 'at field',
    ],
  },
  {
    id: 'heal',
    name: '回春光',
    kind: 'heal', cost: 30, amount: 20, color: 0x8dff6a,
    seals: ['愛', '掌'],
    voice: [
      '治療', '回復', '補血', 'heal', 'cure', 'restore',
      // 彩蛋
      '愈合如初', 'episkey', '掌仙術',
    ],
  },
];

// 聽咒語用哪個語言：'zh-TW' 中文、'en-US' 英文、'auto' 中英輪流
// iPhone 的中文聽寫通常也聽得懂簡單英文字，所以預設用中文。
export const VOICE_LANG = 'zh-TW';
