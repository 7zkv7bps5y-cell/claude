import {
  describeRoute,
  findRoute,
  lngLatToLocal,
  localToLngLat,
  normalizeForSearch,
  type FacilityBundle,
  type FeatureKind,
  type MapFeature,
  type NavEdge,
  type NavNode,
  type NavNodeKind,
  type RouteRule,
  type RouteStep,
  type Vec2,
} from '@facility-nav/core';
import type { FacilityPack, GraphEdge, GraphNodeType, LngLat } from './format';

/**
 * 施設データ（ファイル形式）を読み込み、経路探索に使える形に変換する。
 * 経路探索そのものは共通部品（packages/core の A*）を使う。
 */

/** 階をまたぐ線の既定の長さ（1階分あたり、m 相当） */
const VERTICAL_LENGTH: Record<Exclude<GraphEdge['type'], 'walk'>, number> = {
  stairs: 12,
  escalator: 15,
  elevator: 10,
};
/** コスト係数（エレベーターは待ち時間を考えて割高にする） */
const COST_FACTOR: Record<GraphEdge['type'], number> = { walk: 1, stairs: 1.4, escalator: 1, elevator: 3 };

const NODE_KIND: Record<GraphNodeType, NavNodeKind> = {
  corridor: 'normal',
  door: 'normal',
  room: 'store_entrance',
  entrance: 'entrance',
  stairs: 'stairs',
  elevator: 'elevator',
  escalator: 'escalator',
  toilet: 'toilet',
};

export interface Destination {
  id: string;
  /** 経路の目的地にする通路の点 */
  nodeId: string;
  name: string;
  kana: string;
  category: string;
  floorId: string;
}

export interface Facility {
  pack: FacilityPack;
  bundle: FacilityBundle;
  destinations: Destination[];
  entrances: { nodeId: string; name: string; floorId: string }[];
  floorName: (id: string) => string;
  toLngLat: (p: Vec2) => LngLat;
}

export function loadFacility(pack: FacilityPack): Facility {
  const f = pack.facility;
  const origin = { lat: f.center[1], lng: f.center[0] };
  const geo = { origin, rotationDeg: 0 };
  const toLocal = (c: LngLat): Vec2 => lngLatToLocal(c, geo);
  const level = new Map(f.floors.map((x) => [x.id, x.level]));

  const nodes: NavNode[] = pack.graph.nodes.map((n) => {
    const p = toLocal(n.coord);
    return { id: n.id, floorId: n.floor, x: p.x, y: p.y, kind: NODE_KIND[n.type], name: n.name, storeId: n.room };
  });
  const floorOf = new Map(pack.graph.nodes.map((n) => [n.id, n.floor]));
  const edges: NavEdge[] = pack.graph.edges.map((e, i) => {
    const fa = floorOf.get(e.from)!;
    const fb = floorOf.get(e.to)!;
    const vertical = fa !== fb;
    const levels = Math.max(1, Math.abs((level.get(fa) ?? 0) - (level.get(fb) ?? 0)) - (crossesZero(level.get(fa), level.get(fb)) ? 1 : 0));
    const stepFree = e.stepFree ?? (e.type === 'walk' || e.type === 'elevator');
    return {
      id: e.id ?? `e${i}`,
      from: e.from,
      to: e.to,
      direction: e.oneway ? 'forward' : 'both',
      isVertical: vertical,
      lengthM: e.length ?? (vertical && e.type !== 'walk' ? VERTICAL_LENGTH[e.type] * levels : undefined),
      costFactor: COST_FACTOR[e.type],
      hasSteps: !stepFree,
    };
  });

  // 地物（壁は「通り抜けできない線」として、部屋は出発地の判定に使う）
  const features: MapFeature[] = [];
  for (const [floorId, fc] of Object.entries(pack.floors)) {
    fc.features.forEach((ft, i) => {
      const kind = featureKind(ft.properties.type);
      if (!kind) return;
      const g = ft.geometry;
      const geometry =
        g.type === 'Point'
          ? { type: 'Point' as const, coordinates: xy(toLocal(g.coordinates)) }
          : g.type === 'LineString'
            ? { type: 'LineString' as const, coordinates: g.coordinates.map((c) => xy(toLocal(c))) }
            : { type: 'Polygon' as const, coordinates: g.coordinates.map((r) => r.map((c) => xy(toLocal(c)))) };
      features.push({ id: `${floorId}-${i}`, floorId, kind, geometry, name: ft.properties.name, storeId: ft.properties.type === 'room' ? ft.properties.id : undefined });
    });
  }

  const destinations: Destination[] = [];
  for (const [floorId, fc] of Object.entries(pack.floors)) {
    for (const ft of fc.features) {
      const p = ft.properties;
      if (p.type !== 'room' || !p.id) continue;
      const node = pack.graph.nodes.find((n) => n.type === 'room' && n.room === p.id);
      if (!node) continue;
      destinations.push({ id: p.id, nodeId: node.id, name: p.name ?? p.id, kana: p.kana ?? '', category: p.category ?? '', floorId });
    }
  }
  // トイレも目的地にできるようにする
  for (const n of pack.graph.nodes.filter((x) => x.type === 'toilet')) {
    destinations.push({ id: n.id, nodeId: n.id, name: `トイレ（${floorNameOf(pack, n.floor)}）`, kana: 'といれ', category: 'toilet', floorId: n.floor });
  }

  const bundle: FacilityBundle = {
    schemaVersion: 1,
    facility: {
      id: f.id,
      name: f.name,
      isSample: !!f.sample,
      origin,
      rotationDeg: 0,
      freshness: { freshMinutes: 15, restrictMinutes: 360, highSeverityRestrictMinutes: 60, restrictMode: 'confirm', eventMode: false },
    },
    version: { versionNo: 1, publishedAt: '' },
    floors: f.floors.map((x) => ({ id: x.id, level: x.level, name: x.name })),
    features,
    categories: [],
    stores: [],
    nav: { nodes, edges },
    beacons: [],
  };

  return {
    pack,
    bundle,
    destinations,
    entrances: pack.graph.nodes.filter((n) => n.type === 'entrance').map((n) => ({ nodeId: n.id, name: n.name ?? n.id, floorId: n.floor })),
    floorName: (id) => floorNameOf(pack, id),
    toLngLat: (p) => localToLngLat(p, geo) as LngLat,
  };
}

/** B1 と 1F のように 0 階をまたぐ場合は、階数の差から1を引く（0階は存在しない） */
function crossesZero(a = 0, b = 0) {
  return (a < 0 && b > 0) || (a > 0 && b < 0);
}

function floorNameOf(pack: FacilityPack, id: string) {
  return pack.facility.floors.find((x) => x.id === id)?.name ?? id;
}

function xy(p: Vec2): [number, number] {
  return [p.x, p.y];
}

function featureKind(t: string): FeatureKind | null {
  switch (t) {
    case 'wall':
      return 'wall';
    case 'room':
      return 'unit';
    case 'outline':
      return 'building';
    case 'corridor':
      return 'corridor';
    case 'stairs':
    case 'elevator':
    case 'escalator':
    case 'toilet':
      return t;
    default:
      return null;
  }
}

/** 指定した線（規制で通れないもの）の、階ごとの線分（経度・緯度） */
export function edgeLines(fac: Facility, edgeIds: Set<string>, floorId: string): LngLat[][] {
  const node = new Map(fac.pack.graph.nodes.map((n) => [n.id, n]));
  const out: LngLat[][] = [];
  fac.bundle.nav.edges.forEach((e) => {
    if (!edgeIds.has(e.id)) return;
    const a = node.get(e.from);
    const b = node.get(e.to);
    if (a && b && a.floor === floorId && b.floor === floorId) out.push([a.coord, b.coord]);
  });
  return out;
}

export function searchDestinations(fac: Facility, query: string): Destination[] {
  const q = normalizeForSearch(query);
  if (!q) return fac.destinations;
  return fac.destinations.filter((d) => normalizeForSearch(d.name).includes(q) || normalizeForSearch(d.kana).includes(q));
}

export interface PlannedRoute {
  ok: true;
  distanceM: number;
  /** 経路上の点（ローカル座標 m・階つき） */
  path: { x: number; y: number; floorId: string; nodeId: string | null }[];
  /** 階ごとの経路線（経度・緯度） */
  lines: Record<string, LngLat[][]>;
  floors: string[];
  steps: RouteStep[];
  /** 使った階の移動手段 */
  verticalTypes: GraphEdge['type'][];
}

export function planRoute(
  fac: Facility,
  fromNodeId: string,
  toNodeId: string,
  opts: { avoidStairs?: boolean; startLabel?: string; destLabel?: string; rules?: RouteRule[] } = {},
): PlannedRoute | { ok: false; message: string } {
  const r = findRoute(fac.bundle, { nodeId: fromNodeId }, toNodeId, opts.rules ?? [], { avoidSteps: !!opts.avoidStairs });
  if (!r.ok) {
    return {
      ok: false,
      message:
        opts.avoidStairs && r.reason === 'no_route'
          ? '段差なしで通れる経路が見つかりません。通行止めや立入制限の可能性もあります。'
          : r.message,
    };
  }
  const lines: Record<string, LngLat[][]> = {};
  let cur: LngLat[] = [];
  let curFloor = r.path[0]!.floorId;
  for (const p of r.path) {
    if (p.floorId !== curFloor) {
      (lines[curFloor] ??= []).push(cur);
      cur = [];
      curFloor = p.floorId;
    }
    cur.push(fac.toLngLat(p));
  }
  (lines[curFloor] ??= []).push(cur);

  const floors: string[] = [];
  for (const p of r.path) if (floors[floors.length - 1] !== p.floorId) floors.push(p.floorId);

  const edgeById = new Map(fac.bundle.nav.edges.map((e, i) => [e.id, fac.pack.graph.edges[i]!]));
  // （fac.bundle.nav.edges と pack.graph.edges は同じ順番）
  const verticalTypes = r.edgeIds
    .map((id) => ({ ce: fac.bundle.nav.edges.find((e) => e.id === id)!, fe: edgeById.get(id)! }))
    .filter((x) => x.ce.isVertical)
    .map((x) => x.fe.type);

  const name = (id: string) => fac.pack.graph.nodes.find((n) => n.id === id)?.name ?? id;
  return {
    ok: true,
    distanceM: r.distanceM,
    path: r.path,
    lines,
    floors,
    steps: describeRoute(fac.bundle, r, { start: opts.startLabel ?? name(fromNodeId), destination: opts.destLabel ?? name(toNodeId) }),
    verticalTypes,
  };
}
