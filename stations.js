/* 上り電車（東武スカイツリーライン → 半蔵門線直通）の駅の特ちょう
 * 2026-12-10 に東武鉄道・東京メトロの公式ページの「文字」から読めたことだけを入れた。
 * 構内図（号車と階段の位置）は画像なので読めていない → アプリの［自分のメモ］で足す。
 * pos：ホームでの位置。front＝渋谷寄り（上り電車の進行方向の前）、mid＝中央、rear＝後ろ寄り
 */
var STATION_INFO = {
  '新越谷': {
    company: '東武',
    transfer: 'JR 武蔵野線（南越谷駅）',
    riders: '146,858 人／日（2025 年度・東武）',
    facts: ['エスカレーター・エレベーターあり',
      'ホームと電車のすき間を小さくした所：2 番線・3 番線は 2 号車と 6 号車の 1 番ドア'],
    stairs: [],
    src: 'https://www.tobu.co.jp/railway/guide/station/info/1408.html'
  },
  '草加': {
    company: '東武',
    transfer: '（乗り換えの電車なし）',
    riders: '84,528 人／日（2025 年度・東武）',
    facts: ['エスカレーター・エレベーターあり'],
    stairs: [],
    src: 'https://www.tobu.co.jp/railway/guide/station/info/1402.html'
  },
  '北千住': {
    company: '東武',
    transfer: '東京メトロ 日比谷線・千代田線、JR 常磐線、つくばエクスプレス',
    riders: '422,760 人／日（2025 年度・東武）＝この中でいちばん多い',
    facts: ['乗り換えが多く、上り電車から大勢降りる駅', 'エスカレーター・エレベーターあり'],
    stairs: [],
    src: 'https://www.tobu.co.jp/railway/guide/station/info/1204.html'
  },
  '曳舟': {
    company: '東武',
    transfer: '東武 亀戸線、京成 押上線（京成曳舟駅）',
    riders: '31,282 人／日（2025 年度・東武）',
    facts: ['エスカレーター・エレベーターあり'],
    stairs: [],
    src: 'https://www.tobu.co.jp/railway/guide/station/info/1104.html'
  },
  '押上': {
    company: '東京メトロ 半蔵門線',
    transfer: '都営浅草線、京成線、東武線（とうきょうスカイツリー）',
    riders: '107,976 人／日（2025 年度・東武）',
    facts: ['改札（押上方面）へのエレベーターはホームの中央'],
    stairs: [
      { pos: 'mid', what: 'エスカレーター（上り・下り）→ 押上方面改札' },
      { pos: 'rear', what: 'エスカレーター（上り）→ 押上方面改札（曳舟寄り）' },
      { pos: 'front', what: 'エスカレーター（上り）→ 業平方面改札（渋谷寄り）' }
    ],
    src: 'https://www.tokyometro.jp/station/oshiage/accessibility/index.html'
  },
  '錦糸町': {
    company: '東京メトロ 半蔵門線',
    transfer: 'JR 総武線（快速・各駅停車）',
    riders: '',
    facts: ['改札へのエレベーターはホームの中央'],
    stairs: [
      { pos: 'mid', what: 'エスカレーター（上り・下り）→ 改札（中央〜渋谷寄り）' },
      { pos: 'front', what: 'エスカレーター（上り・下り）→ 改札（渋谷寄り）' },
      { pos: 'rear', what: 'エスカレーター（上り）→ 改札（押上寄り）' }
    ],
    src: 'https://www.tokyometro.jp/station/kinshicho/accessibility/index.html'
  }
};
var STATION_DEFAULT = ['新越谷', '草加', '北千住', '曳舟', '押上', '錦糸町'];
var LINE_DEFAULT = '東武スカイツリーライン 上り（半蔵門線直通）';
