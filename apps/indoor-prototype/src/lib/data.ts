import packs from '../generated/facilities.json';
import { loadFacility, type Facility } from './facility';
import type { FacilityPack, LngLat } from './format';

/** facilities/ フォルダから読み込んだ全施設（起動時に1回だけ変換） */
export const FACILITIES: Facility[] = (packs as unknown as FacilityPack[]).map(loadFacility);

export function boundsOf(lines: LngLat[][]): [LngLat, LngLat] | null {
  const pts = lines.flat();
  if (pts.length === 0) return null;
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const [x, y] of pts) {
    w = Math.min(w, x);
    s = Math.min(s, y);
    e = Math.max(e, x);
    n = Math.max(n, y);
  }
  return [
    [w, s],
    [e, n],
  ];
}

export const BASEMAP_LABEL = { gsi: '地理院（淡色）', ofm: 'OpenFreeMap' } as const;
