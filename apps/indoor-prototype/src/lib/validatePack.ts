import type { BundleCodec } from '@facility-nav/core';
import type { FacilityPack } from './format';

/**
 * サーバーから受け取った施設データ（ファイル形式をまとめたもの）の検査。
 * 壊れたデータで端末の保存データを上書きしないために使う。
 * （アプリに組み込む前の検査は scripts/pack-facilities.mjs が行う）
 */
export function validatePack(data: unknown): { ok: true; bundle: FacilityPack } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const lngLat = (c: unknown) => Array.isArray(c) && c.length === 2 && c.every((n) => typeof n === 'number');
  if (!obj(data)) return { ok: false, errors: ['施設データがオブジェクトではありません'] };
  const f = data.facility;
  const g = data.graph;
  const floors = data.floors;
  if (!obj(f) || typeof f.id !== 'string' || typeof f.name !== 'string' || !lngLat(f.center) || !Array.isArray(f.floors)) {
    errors.push('facility の形式が正しくありません');
  }
  if (!obj(floors)) errors.push('floors がありません');
  if (!obj(g) || !Array.isArray(g.nodes) || !Array.isArray(g.edges)) errors.push('graph の形式が正しくありません');
  if (errors.length) return { ok: false, errors };

  const pack = data as unknown as FacilityPack;
  const floorIds = new Set(pack.facility.floors.map((x) => x.id));
  if (!floorIds.has(pack.facility.defaultFloor)) errors.push('defaultFloor が floors にありません');
  for (const id of floorIds) {
    const fc = pack.floors[id];
    if (!fc || fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) errors.push(`階「${id}」のフロア図がありません`);
  }
  const nodes = new Map<string, string>();
  for (const n of pack.graph.nodes) {
    if (!floorIds.has(n.floor)) errors.push(`点「${n.id}」の階がありません`);
    if (!lngLat(n.coord)) errors.push(`点「${n.id}」の座標が正しくありません`);
    nodes.set(n.id, n.floor);
  }
  for (const e of pack.graph.edges) {
    const a = nodes.get(e.from);
    const b = nodes.get(e.to);
    if (!a || !b) errors.push(`線 ${e.from} → ${e.to} の端の点がありません`);
    else if (a !== b && e.type === 'walk') errors.push(`階をまたぐ線 ${e.from} → ${e.to} の種類が正しくありません`);
  }
  return errors.length ? { ok: false, errors: errors.slice(0, 20) } : { ok: true, bundle: pack };
}

/** 端末への保存・更新（packages/core の FacilityDataSync）で、この形式を扱うための設定 */
export const packCodec: BundleCodec<FacilityPack> = {
  validate: validatePack,
  facilityId: (p) => p.facility.id,
  versionNo: (p) => p.facility.version?.versionNo ?? 0,
};
