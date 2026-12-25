'use dom';

/**
 * 地図の表示部品（MapLibre GL JS）。
 * 'use dom' により、ブラウザではそのまま、iPhone ではアプリ内のブラウザ部品（WebView）の中で同じコードが動く。
 *
 * - 屋外：背景地図（地理院タイル 淡色地図 / OpenFreeMap）
 * - 屋内：表示中の階の GeoJSON（部屋・通路・壁・設備）
 * - 経路・現在地（疑似）の表示
 */
import maplibregl, { type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'react';
import type { DOMProps } from 'expo/dom';

type LngLat = [number, number];
export type Basemap = 'gsi' | 'ofm';

export interface MapMarker {
  id: string;
  lngLat: LngLat;
  kind: 'start' | 'end' | 'truth' | 'raw' | 'corrected';
}

export interface IndoorMapViewProps {
  basemap: Basemap;
  center: LngLat;
  zoom: number;
  /** 表示中の階の GeoJSON（FeatureCollection） */
  floor: { type: 'FeatureCollection'; features: unknown[] };
  routeLines: LngLat[][];
  /** 通行止めなどで通れない通路（赤の破線） */
  blockedLines?: LngLat[][];
  markers: MapMarker[];
  trails?: { raw?: LngLat[]; corrected?: LngLat[] };
  /** 値が変わったときに fitBounds で表示範囲を合わせる */
  fitKey?: string;
  fitBounds?: [LngLat, LngLat] | null;
  /** 地図の左上に出す見出し（比較画面用） */
  title?: string;
  onRoomPress?: (roomId: string) => void;
  dom?: DOMProps;
}

const STYLE: Record<Basemap, StyleSpecification | string> = {
  // 地理院タイル（淡色地図）。出典の表示が必要（国土地理院コンテンツ利用規約）
  gsi: {
    version: 8,
    sources: {
      base: {
        type: 'raster',
        tiles: ['https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png'],
        tileSize: 256,
        minzoom: 2,
        maxzoom: 18,
        attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">地理院タイル</a>',
      },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#EEF0F2' } },
      { id: 'base', type: 'raster', source: 'base' },
    ],
  },
  // OpenFreeMap（OpenStreetMap のデータ）。出典は地図スタイルに含まれる
  ofm: 'https://tiles.openfreemap.org/styles/liberty',
};

const CATEGORY_COLOR: Record<string, string> = { food: '#F28C38', shop: '#8B6FD6', service: '#3D8BD9' };
const ICON: Record<string, string> = { stairs: '階段', elevator: 'EV', escalator: 'ES', toilet: 'WC', entrance: '入口' };

export default function IndoorMapView(props: IndoorMapViewProps) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const htmlMarkers = useRef<maplibregl.Marker[]>([]);
  const styleRef = useRef<Basemap | null>(null);

  // 地図の作成（1回だけ）
  useEffect(() => {
    ensureFullHeight();
    if (!el.current) return;
    const map = new maplibregl.Map({
      container: el.current,
      style: STYLE[props.basemap],
      center: props.center,
      zoom: props.zoom,
      maxZoom: 21,
      attributionControl: { compact: true },
    });
    styleRef.current = props.basemap;
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    map.on('style.load', () => {
      addIndoorLayers(map);
      updateData(map, latest.current);
    });
    map.on('click', 'indoor-fill', (e) => {
      const f = e.features?.[0];
      const p = f?.properties as { type?: string; id?: string } | undefined;
      if (p?.type === 'room' && p.id) void latest.current.onRoomPress?.(p.id);
    });
    map.on('mouseenter', 'indoor-fill', () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', 'indoor-fill', () => (map.getCanvas().style.cursor = ''));
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 背景地図の切替
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleRef.current === props.basemap) return;
    styleRef.current = props.basemap;
    map.setStyle(STYLE[props.basemap]);
  }, [props.basemap]);

  // データの更新
  useEffect(() => {
    const map = mapRef.current;
    if (map && map.getSource('indoor')) updateData(map, props);
  }, [props.floor, props.routeLines, props.blockedLines, props.markers, props.trails]);

  useEffect(() => {
    const map = mapRef.current;
    // 部屋名・設備のラベル（HTML の目印。文字の表示に地図サーバーのフォントを使わないため）
    htmlMarkers.current.forEach((m) => m.remove());
    htmlMarkers.current = [];
    if (!map) return;
    for (const f of props.floor.features as Feature[]) {
      const t = f.properties?.type;
      const at = labelPoint(f);
      if (!at) continue;
      if (t === 'room' && f.properties.name) htmlMarkers.current.push(new maplibregl.Marker({ element: labelEl(f.properties.name, 'room') }).setLngLat(at).addTo(map));
      else if (t && ICON[t]) htmlMarkers.current.push(new maplibregl.Marker({ element: labelEl(t === 'entrance' ? (f.properties.name ?? ICON[t]) : ICON[t], t) }).setLngLat(at).addTo(map));
    }
  }, [props.floor]);

  // 表示範囲を合わせる
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !props.fitBounds) return;
    map.fitBounds(props.fitBounds, { padding: 50, maxZoom: 19.5, duration: 600 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.fitKey]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', minHeight: 200 }}>
      <div ref={el} style={{ position: 'absolute', inset: 0 }} data-testid="maplibre" />
      {props.title && (
        <div
          style={{
            position: 'absolute',
            left: 8,
            top: 8,
            background: 'rgba(255,255,255,0.92)',
            borderRadius: 8,
            padding: '4px 8px',
            font: '600 13px system-ui, sans-serif',
            color: '#202124',
            boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
          }}
        >
          {props.title}
        </div>
      )}
    </div>
  );
}

type Feature = {
  properties: { type?: string; name?: string; id?: string; category?: string };
  geometry: { type: string; coordinates: unknown };
};

function addIndoorLayers(map: maplibregl.Map) {
  const empty = { type: 'FeatureCollection' as const, features: [] };
  for (const id of ['indoor', 'route', 'blocked', 'trail-raw', 'trail-corrected', 'points']) {
    if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: empty });
  }
  const polys: maplibregl.FilterSpecification = ['==', ['geometry-type'], 'Polygon'];
  map.addLayer({
    id: 'indoor-fill',
    type: 'fill',
    source: 'indoor',
    filter: polys,
    layout: {
      'fill-sort-key': ['match', ['get', 'type'], 'outline', 0, 'area', 1, 'corridor', 2, 'room', 3, 4],
    },
    paint: {
      'fill-color': [
        'match',
        ['get', 'type'],
        'outline',
        '#FFFFFF',
        'corridor',
        '#F3F4F6',
        'area',
        '#E9EEF4',
        'toilet',
        '#DCEAF7',
        'stairs',
        '#D9DCE1',
        'elevator',
        '#D9DCE1',
        'escalator',
        '#D9DCE1',
        'room',
        ['match', ['get', 'category'], 'food', '#FBD9B9', 'shop', '#DDD3F5', 'service', '#CFE3F7', '#E5E7EB'],
        '#E5E7EB',
      ],
      'fill-opacity': 0.96,
    },
  });
  map.addLayer({ id: 'indoor-edge', type: 'line', source: 'indoor', filter: polys, paint: { 'line-color': '#B8BDC4', 'line-width': 0.6 } });
  map.addLayer({
    id: 'indoor-walls',
    type: 'line',
    source: 'indoor',
    filter: ['==', ['get', 'type'], 'wall'],
    paint: { 'line-color': '#5F6368', 'line-width': ['interpolate', ['linear'], ['zoom'], 17, 1, 20, 3] },
  });
  map.addLayer({ id: 'blocked', type: 'line', source: 'blocked', paint: { 'line-color': '#C5221F', 'line-width': 4, 'line-dasharray': [1.5, 1] } });
  map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#FFFFFF', 'line-width': 9 } });
  map.addLayer({ id: 'route', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#1A73E8', 'line-width': 5 } });
  map.addLayer({ id: 'trail-raw', type: 'line', source: 'trail-raw', paint: { 'line-color': '#D93025', 'line-width': 2, 'line-dasharray': [2, 1] } });
  map.addLayer({ id: 'trail-corrected', type: 'line', source: 'trail-corrected', paint: { 'line-color': '#0B57D0', 'line-width': 3 } });
  map.addLayer({
    id: 'points',
    type: 'circle',
    source: 'points',
    paint: {
      'circle-radius': ['match', ['get', 'kind'], 'truth', 9, 7],
      'circle-color': ['match', ['get', 'kind'], 'start', '#188038', 'end', '#D93025', 'truth', 'rgba(0,0,0,0)', 'raw', '#D93025', 'corrected', '#0B57D0', '#555'],
      'circle-stroke-color': ['match', ['get', 'kind'], 'truth', '#3C4043', '#FFFFFF'],
      'circle-stroke-width': ['match', ['get', 'kind'], 'truth', 2.5, 2],
    },
  });
}

function updateData(map: maplibregl.Map, p: IndoorMapViewProps) {
  (map.getSource('indoor') as GeoJSONSource | undefined)?.setData(p.floor as never);
  (map.getSource('route') as GeoJSONSource | undefined)?.setData({
    type: 'FeatureCollection',
    features: p.routeLines.filter((l) => l.length > 1).map((coordinates) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } })),
  });
  (map.getSource('blocked') as GeoJSONSource | undefined)?.setData({
    type: 'FeatureCollection',
    features: (p.blockedLines ?? []).map((coordinates) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } })),
  });
  const line = (c?: LngLat[]) => ({
    type: 'FeatureCollection' as const,
    features: c && c.length > 1 ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: c } }] : [],
  });
  (map.getSource('trail-raw') as GeoJSONSource | undefined)?.setData(line(p.trails?.raw));
  (map.getSource('trail-corrected') as GeoJSONSource | undefined)?.setData(line(p.trails?.corrected));
  (map.getSource('points') as GeoJSONSource | undefined)?.setData({
    type: 'FeatureCollection',
    features: p.markers.map((m) => ({ type: 'Feature', properties: { kind: m.kind }, geometry: { type: 'Point', coordinates: m.lngLat } })),
  });
}

function labelPoint(f: Feature): LngLat | null {
  if (f.geometry.type === 'Point') return f.geometry.coordinates as LngLat;
  if (f.geometry.type === 'Polygon') {
    const ring = (f.geometry.coordinates as LngLat[][])[0] ?? [];
    const pts = ring.slice(0, -1);
    if (pts.length === 0) return null;
    return [pts.reduce((s, c) => s + c[0], 0) / pts.length, pts.reduce((s, c) => s + c[1], 0) / pts.length];
  }
  return null;
}

function labelEl(text: string, kind: string): HTMLElement {
  const d = document.createElement('div');
  d.textContent = text;
  const icon = kind !== 'room';
  Object.assign(d.style, {
    font: icon ? '700 10px system-ui, sans-serif' : '600 11px system-ui, sans-serif',
    color: icon ? '#FFFFFF' : '#202124',
    background: icon ? (kind === 'entrance' ? '#188038' : kind === 'toilet' ? '#3D8BD9' : '#5F6B7A') : 'transparent',
    padding: icon ? '2px 5px' : '0',
    borderRadius: icon ? '8px' : '0',
    textShadow: icon ? 'none' : '0 0 3px #fff, 0 0 3px #fff',
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
  });
  return d;
}

/** アプリ内ブラウザ（iPhone）で、地図が画面いっぱいの高さを持つようにする */
function ensureFullHeight() {
  for (const n of [document.documentElement, document.body, document.getElementById('root')]) {
    if (n && !n.style.height) n.style.height = '100%';
  }
  if (document.body) document.body.style.margin = '0';
}
