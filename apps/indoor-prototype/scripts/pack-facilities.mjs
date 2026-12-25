// 施設データ（facilities/ フォルダ）を読み込み、内容を検査して、アプリに組み込む1つのファイルにまとめる。
// アプリの起動時（npm run web / npm start）に自動で実行されます。施設を追加してもコードの変更は不要です。
//
// 出力: src/generated/facilities.json
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..', 'facilities');
const OUT = join(here, '..', 'src', 'generated', 'facilities.json');

const errors = [];
const readJson = (path, label) => {
  if (!existsSync(path)) {
    errors.push(`${label}: ファイルがありません（${path}）`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    errors.push(`${label}: JSON の書き方に誤りがあります（${e.message}）`);
    return null;
  }
};
const isLngLat = (c) => Array.isArray(c) && c.length === 2 && c.every((n) => typeof n === 'number') && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90;

const index = readJson(join(ROOT, 'index.json'), 'facilities/index.json');
const packs = [];
for (const folder of index?.facilities ?? []) {
  const base = join(ROOT, folder);
  const L = (s) => `${folder}/${s}`;
  const facility = readJson(join(base, 'facility.json'), L('facility.json'));
  const graph = readJson(join(base, 'graph.json'), L('graph.json'));
  if (!facility || !graph) continue;

  for (const k of ['id', 'name', 'center', 'floors', 'defaultFloor']) {
    if (facility[k] === undefined) errors.push(`${L('facility.json')}: 「${k}」がありません`);
  }
  if (facility.center && !isLngLat(facility.center)) errors.push(`${L('facility.json')}: center は [経度, 緯度] で書いてください`);
  const floorIds = new Set((facility.floors ?? []).map((f) => f.id));
  if (facility.defaultFloor && !floorIds.has(facility.defaultFloor)) errors.push(`${L('facility.json')}: defaultFloor「${facility.defaultFloor}」が floors にありません`);

  const floors = {};
  const roomIds = new Set();
  for (const f of facility.floors ?? []) {
    const fc = readJson(join(base, 'floors', `${f.id}.geojson`), L(`floors/${f.id}.geojson`));
    if (!fc) continue;
    if (fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) {
      errors.push(`${L(`floors/${f.id}.geojson`)}: FeatureCollection ではありません`);
      continue;
    }
    fc.features.forEach((feat, i) => {
      const t = feat?.properties?.type;
      if (!t) errors.push(`${L(`floors/${f.id}.geojson`)}: ${i + 1}番目の地物に properties.type がありません`);
      if (t === 'room') {
        if (!feat.properties.id) errors.push(`${L(`floors/${f.id}.geojson`)}: ${i + 1}番目の部屋に id がありません`);
        else if (roomIds.has(feat.properties.id)) errors.push(`${folder}: 部屋の id「${feat.properties.id}」が重複しています`);
        else roomIds.add(feat.properties.id);
      }
    });
    floors[f.id] = fc;
  }

  const nodeById = new Map();
  for (const n of graph.nodes ?? []) {
    if (nodeById.has(n.id)) errors.push(`${L('graph.json')}: 点の id「${n.id}」が重複しています`);
    nodeById.set(n.id, n);
    if (!floorIds.has(n.floor)) errors.push(`${L('graph.json')}: 点「${n.id}」の階「${n.floor}」が facility.json にありません`);
    if (!isLngLat(n.coord)) errors.push(`${L('graph.json')}: 点「${n.id}」の coord は [経度, 緯度] で書いてください`);
    if (n.type === 'room' && !roomIds.has(n.room)) errors.push(`${L('graph.json')}: 点「${n.id}」の room「${n.room}」がフロア図にありません`);
  }
  const edgeIds = new Set();
  for (const e of graph.edges ?? []) {
    if (e.id !== undefined) {
      if (edgeIds.has(e.id)) errors.push(`${L('graph.json')}: 線の id「${e.id}」が重複しています`);
      edgeIds.add(e.id);
    }
    const a = nodeById.get(e.from);
    const b = nodeById.get(e.to);
    if (!a || !b) {
      errors.push(`${L('graph.json')}: 線 ${e.from} → ${e.to} の端の点がありません`);
      continue;
    }
    if (!['walk', 'stairs', 'escalator', 'elevator'].includes(e.type)) errors.push(`${L('graph.json')}: 線 ${e.from} → ${e.to} の type「${e.type}」は使えません`);
    if (a.floor !== b.floor && e.type === 'walk') errors.push(`${L('graph.json')}: 階をまたぐ線 ${e.from} → ${e.to} は type を stairs / escalator / elevator にしてください`);
  }
  for (const id of roomIds) {
    if (![...nodeById.values()].some((n) => n.room === id)) errors.push(`${folder}: 部屋「${id}」につながる点（type: room）が graph.json にありません`);
  }
  packs.push({ folder, facility, floors, graph });
}

if (errors.length > 0) {
  console.error('\n施設データに問題があります。次の点を直してください：');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(packs) + '\n');
console.log(`施設データを読み込みました（${packs.map((p) => p.facility.name).join('、')}）`);
