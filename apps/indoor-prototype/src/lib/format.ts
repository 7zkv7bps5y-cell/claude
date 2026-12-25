/**
 * 施設データのファイル形式（README「施設データの形式」に説明あり）。
 *
 * facilities/
 *   index.json                 … 施設の一覧 { "facilities": ["フォルダ名", ...] }
 *   <施設フォルダ>/
 *     facility.json            … FacilityFile
 *     floors/<階ID>.geojson    … FloorFile（GeoJSON FeatureCollection、座標は [経度, 緯度]）
 *     graph.json               … GraphFile（通路の点と線。階をまたぐ線を含む）
 */

export type LngLat = [number, number];

export interface FacilityFile {
  id: string;
  name: string;
  /** サンプル（架空）データなら true */
  sample?: boolean;
  /** 施設の中心（経度, 緯度）。地図の初期表示位置 */
  center: LngLat;
  /** 地図の初期ズーム（省略時 18） */
  zoom?: number;
  /** 階の一覧（下の階から順に） */
  floors: { id: string; name: string; level: number }[];
  /** 最初に表示する階 */
  defaultFloor: string;
  /** 補足説明（任意） */
  note?: string;
  /** 公開版の番号と公開日時（サーバーから配信するときに付く。ファイルで作るときは省略可） */
  version?: { versionNo: number; publishedAt: string };
}

/** フロア図の地物の種類 */
export type FloorFeatureType =
  | 'outline' // 建物（その階の床）の外形
  | 'corridor' // 通路
  | 'room' // 部屋・店舗（目的地として検索できる）
  | 'wall' // 壁（LineString）
  | 'stairs'
  | 'elevator'
  | 'escalator'
  | 'toilet'
  | 'entrance' // 入口（Point）
  | 'area'; // その他の区画（連絡通路など）

export interface FloorFeatureProps {
  type: FloorFeatureType;
  /** 部屋・店舗のID（room のとき必須。graph.json の node.room と対応） */
  id?: string;
  name?: string;
  /** 読み仮名（検索用） */
  kana?: string;
  /** 部屋・店舗の分類（色分けに使う） */
  category?: string;
}

export interface FloorFile {
  type: 'FeatureCollection';
  features: {
    type: 'Feature';
    properties: FloorFeatureProps;
    geometry:
      | { type: 'Point'; coordinates: LngLat }
      | { type: 'LineString'; coordinates: LngLat[] }
      | { type: 'Polygon'; coordinates: LngLat[][] };
  }[];
}

export type GraphNodeType = 'corridor' | 'door' | 'room' | 'entrance' | 'stairs' | 'elevator' | 'escalator' | 'toilet';
export type GraphEdgeType = 'walk' | 'stairs' | 'escalator' | 'elevator';

export interface GraphNode {
  id: string;
  floor: string;
  coord: LngLat;
  type: GraphNodeType;
  name?: string;
  /** type=room のとき、対応する部屋・店舗のID */
  room?: string;
}

export interface GraphEdge {
  /** 線のID（通行止めなどの規制で使う。施設内で重複不可。省略時は自動で付く） */
  id?: string;
  from: string;
  to: string;
  /** 階をまたぐ線は stairs / escalator / elevator のいずれか */
  type: GraphEdgeType;
  /** true なら from → to の一方通行（エスカレーターなど） */
  oneway?: boolean;
  /** 段差なしで通れるか（省略時：walk・elevator は true、stairs・escalator は false） */
  stepFree?: boolean;
  /** 移動の長さ（m）。省略時は座標から計算（階をまたぐ線は種類ごとの既定値） */
  length?: number;
}

export interface GraphFile {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface FacilityPack {
  folder: string;
  facility: FacilityFile;
  floors: Record<string, FloorFile>;
  graph: GraphFile;
}
