// 【サンプル】架空の駅直結型施設のデータを生成するスクリプト（開発用）。
// 生成したファイル（facilities/sample-station-mall/ 以下）は、そのまま手で編集してもかまいません。
//
// 実行: npm run build:sample（apps/indoor-prototype フォルダで）
//
// 建物は 100m × 50m の3階建て（B1・1F・2F）。座標はいったん「施設の南西角を原点とするメートル」で作り、
// 最後に経度・緯度に変換して書き出す。
//
//   y=50 ┌────┬────┬──北コア──┬────┬────┐   北コア：上りエスカレーター(x45)・エレベーター(x50)・下りエスカレーター(x55)
//        │ N1 │ N2 │ ↑ EV ↓ │ N3 │ N4 │
//   y=30 ├────┴────┴────────┴────┴────┤
//   入口 │            通路（y=20〜30）         │ 入口   B1：西側に駅連絡通路（駅直結口）／1F：西口・東口
//   y=20 ├────┬────┬─南コア──┬────┬────┤
//        │ S1 │ S2 │階段│WC │ S3 │ S4 │   南コア：階段(x40〜50)・トイレ(x50〜60)
//   y=0  └────┴────┴────┴────┴────┴────┘
//        x=0  20   40   50   60   80  100
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, '..', 'facilities', 'sample-station-mall');

// 施設の南西角の経度・緯度（架空の施設。実在の建物とは無関係）
const ORIGIN = { lng: 139.3985, lat: 35.7045 };
const R = 6378137;
const DEG = Math.PI / 180;
const ll = ([x, y]) => [
  Number((ORIGIN.lng + x / (R * Math.cos(ORIGIN.lat * DEG)) / DEG).toFixed(7)),
  Number((ORIGIN.lat + y / R / DEG).toFixed(7)),
];
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(ll);
const DOOR = 1.5;

const FLOORS = [
  { id: 'B1', name: 'B1F', level: -1 },
  { id: '1F', name: '1F', level: 1 },
  { id: '2F', name: '2F', level: 2 },
];

// 部屋・店舗（すべて架空）。[スロット, 名前, 読み, 分類]
const ROOMS = {
  B1: [
    ['N1', 'スーパー・サンプル', 'すーぱーさんぷる', 'food'],
    ['N2', 'ベーカリー・テスト', 'べーかりーてすと', 'food'],
    ['N3', 'ドラッグ・モック', 'どらっぐもっく', 'shop'],
    ['N4', 'コンビニ・デモ', 'こんびにでも', 'shop'],
    ['S1', '駅前案内所（架空）', 'えきまえあんないじょ', 'service'],
    ['S2', 'コインロッカー', 'こいんろっかー', 'service'],
    ['S3', '花屋・ダミー', 'はなやだみー', 'shop'],
    ['S4', 'カフェ・サンプル', 'かふぇさんぷる', 'food'],
  ],
  '1F': [
    ['N1', '書店・テスト', 'しょてんてすと', 'shop'],
    ['N2', '雑貨・モック', 'ざっかもっく', 'shop'],
    ['N3', 'ファッション・デモ', 'ふぁっしょんでも', 'shop'],
    ['N4', '靴・サンプル', 'くつさんぷる', 'shop'],
    ['S1', '銀行ATM（架空）', 'ぎんこうえーてぃーえむ', 'service'],
    ['S2', '携帯ショップ・ダミー', 'けいたいしょっぷだみー', 'service'],
    ['S3', '眼鏡・テスト', 'めがねてすと', 'shop'],
    ['S4', 'インフォメーション', 'いんふぉめーしょん', 'service'],
  ],
  '2F': [
    ['N1', 'レストラン・サンプル', 'れすとらんさんぷる', 'food'],
    ['N2', 'ラーメン・テスト', 'らーめんてすと', 'food'],
    ['N3', 'クリニック・モック（架空）', 'くりにっくもっく', 'service'],
    ['N4', '歯科・デモ（架空）', 'しか', 'service'],
    ['S1', '学習塾・ダミー', 'がくしゅうじゅくだみー', 'service'],
    ['S2', '美容室・サンプル', 'びようしつさんぷる', 'service'],
    ['S3', '和食・テスト', 'わしょくてすと', 'food'],
    ['S4', '多目的室（架空）', 'たもくてきしつ', 'service'],
  ],
};
const SLOT = {
  N1: [0, 20], N2: [20, 40], N3: [60, 80], N4: [80, 100],
  S1: [0, 20], S2: [20, 40], S3: [60, 80], S4: [80, 100],
};
const SPINE_XS = [1, 10, 30, 45, 50, 55, 70, 90, 99]; // 両端は外壁に触れないよう 1m 内側

const graph = { nodes: [], edges: [] };
const nodeIds = new Set();
const node = (id, floor, xy, type, extra = {}) => {
  if (nodeIds.has(id)) throw new Error(`duplicate node ${id}`);
  nodeIds.add(id);
  graph.nodes.push({ id, floor, coord: ll(xy), type, ...extra });
};
const edge = (from, to, type = 'walk', extra = {}) => graph.edges.push({ id: `${from}~${to}`, from, to, type, ...extra });

const floorsOut = {};
for (const f of FLOORS) {
  const F = f.id;
  const feats = [];
  const poly = (props, coords) => feats.push({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [coords] } });
  const line = (coords) => feats.push({ type: 'Feature', properties: { type: 'wall' }, geometry: { type: 'LineString', coordinates: coords.map(ll) } });
  const point = (props, xy) => feats.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: ll(xy) } });

  poly({ type: 'outline', name: `${f.name} フロア` }, rect(0, 0, 100, 50));
  poly({ type: 'corridor', name: '通路' }, rect(0, 20, 100, 30));
  poly({ type: 'corridor' }, rect(40, 30, 60, 41));

  // 外壁（B1 は西側に駅直結口、1F は西口・東口を開ける）
  const westOpen = F === 'B1' || F === '1F';
  const eastOpen = F === '1F';
  line(westOpen ? [[0, 25 - DOOR * 1.5], [0, 0], [100, 0], [100, eastOpen ? 25 - DOOR * 1.5 : 50]] : [[0, 50], [0, 0], [100, 0], [100, 50]]);
  if (westOpen) line([[0, 25 + DOOR * 1.5], [0, 50]]);
  if (eastOpen) line([[100, 25 + DOOR * 1.5], [100, 50]]);
  line([[0, 50], [100, 50]]);

  // 通路の背骨
  for (const x of SPINE_XS) node(`${F}-c${x}`, F, [x, 25], 'corridor');
  for (let i = 0; i + 1 < SPINE_XS.length; i++) edge(`${F}-c${SPINE_XS[i]}`, `${F}-c${SPINE_XS[i + 1]}`);

  // 部屋・店舗
  for (const [slot, name, kana, category] of ROOMS[F]) {
    const [x0, x1] = SLOT[slot];
    const north = slot.startsWith('N');
    const front = north ? 30 : 20;
    const back = north ? 50 : 0;
    const cx = (x0 + x1) / 2;
    const id = `${F}-${slot}`;
    poly({ type: 'room', id, name, kana, category }, rect(x0, Math.min(front, back), x1, Math.max(front, back)));
    line([[x0, front], [cx - DOOR, front]]);
    line([[cx + DOOR, front], [x1, front]]);
    line([[x0, front], [x0, back]]);
    line([[x1, front], [x1, back]]);
    node(`${id}-door`, F, [cx, front], 'door');
    node(`${id}-room`, F, [cx, north ? 40 : 10], 'room', { room: id, name });
    edge(`${F}-c${cx}`, `${id}-door`);
    edge(`${id}-door`, `${id}-room`);
  }

  // 北コア：上りエスカレーター(x45)・エレベーター(x50)・下りエスカレーター(x55)
  poly({ type: 'escalator', name: '上りエスカレーター' }, rect(43.5, 31, 46.5, 41));
  poly({ type: 'elevator', name: 'エレベーター' }, rect(47, 42, 53, 50));
  poly({ type: 'escalator', name: '下りエスカレーター' }, rect(53.5, 31, 56.5, 41));
  line([[40, 41], [47, 41], [47, 50]]);
  line([[53, 50], [53, 41], [60, 41]]);
  node(`${F}-esc-up`, F, [45, 30.5], 'escalator', { name: '上りエスカレーター' });
  node(`${F}-ev`, F, [50, 41], 'elevator', { name: 'エレベーター' });
  node(`${F}-esc-down`, F, [55, 30.5], 'escalator', { name: '下りエスカレーター' });
  edge(`${F}-c45`, `${F}-esc-up`);
  edge(`${F}-c50`, `${F}-ev`);
  edge(`${F}-c55`, `${F}-esc-down`);

  // 南コア：階段(x40〜50)・トイレ(x50〜60)
  poly({ type: 'stairs', name: '階段' }, rect(40, 0, 50, 19));
  poly({ type: 'toilet', name: 'トイレ' }, rect(50, 0, 60, 19));
  line([[40, 20], [45 - DOOR, 20]]);
  line([[45 + DOOR, 20], [55 - DOOR, 20]]);
  line([[55 + DOOR, 20], [60, 20]]);
  node(`${F}-stairs`, F, [45, 15], 'stairs', { name: '階段' });
  node(`${F}-toilet`, F, [55, 10], 'toilet', { name: 'トイレ' });
  edge(`${F}-c45`, `${F}-stairs`);
  edge(`${F}-c55`, `${F}-toilet`);

  // 入口
  if (F === 'B1') {
    poly({ type: 'area', name: '駅連絡通路' }, rect(-40, 21, 0, 29));
    line([[-40, 21], [0, 21]]);
    line([[-40, 29], [0, 29]]);
    point({ type: 'entrance', name: '駅直結口' }, [0, 25]);
    point({ type: 'entrance', name: '地下鉄 さんぷる駅 改札（架空）' }, [-40, 25]);
    node('B1-entrance-station', F, [0, 25], 'entrance', { name: '駅直結口（B1）' });
    node('B1-gate', F, [-40, 25], 'entrance', { name: 'さんぷる駅 改札（架空）' });
    edge('B1-gate', 'B1-entrance-station');
    edge('B1-entrance-station', `${F}-c1`);
  }
  if (F === '1F') {
    point({ type: 'entrance', name: '西口' }, [0, 25]);
    point({ type: 'entrance', name: '東口' }, [100, 25]);
    node('1F-entrance-west', F, [-3, 25], 'entrance', { name: '西口（1F）' });
    node('1F-entrance-east', F, [103, 25], 'entrance', { name: '東口（1F）' });
    edge('1F-entrance-west', '1F-c1');
    edge('1F-entrance-east', '1F-c99');
  }
  floorsOut[F] = { type: 'FeatureCollection', features: feats };
}

// 階をまたぐ線
for (let i = 0; i + 1 < FLOORS.length; i++) {
  const a = FLOORS[i].id;
  const b = FLOORS[i + 1].id;
  edge(`${a}-stairs`, `${b}-stairs`, 'stairs');
  edge(`${a}-ev`, `${b}-ev`, 'elevator');
  edge(`${a}-esc-up`, `${b}-esc-up`, 'escalator', { oneway: true });
  edge(`${b}-esc-down`, `${a}-esc-down`, 'escalator', { oneway: true });
}

const facility = {
  // サーバー（Supabase）の施設IDと同じ UUID
  id: '00000000-0000-4000-8000-000000000002',
  name: '【サンプル】さんぷる駅ビル（架空）',
  sample: true,
  center: ll([50, 25]),
  zoom: 18.3,
  floors: FLOORS,
  defaultFloor: 'B1',
  note: '架空の施設です。地下1階で駅（架空）と直結しています。',
  version: { versionNo: 1, publishedAt: '2026-12-25T00:00:00.000Z' },
};

mkdirSync(join(OUT, 'floors'), { recursive: true });
writeFileSync(join(OUT, 'facility.json'), JSON.stringify(facility, null, 2) + '\n');
for (const [id, fc] of Object.entries(floorsOut)) writeFileSync(join(OUT, 'floors', `${id}.geojson`), JSON.stringify(fc, null, 1) + '\n');
writeFileSync(join(OUT, 'graph.json'), JSON.stringify(graph, null, 1) + '\n');
console.log(`サンプル施設を出力しました（階 ${FLOORS.length} / 通路の点 ${graph.nodes.length} / 線 ${graph.edges.length}）: ${OUT}`);
