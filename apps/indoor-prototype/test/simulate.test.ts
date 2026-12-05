import { describe, expect, it } from 'vitest';
import packs from '../src/generated/facilities.json';
import { loadFacility, planRoute, type PlannedRoute } from '../src/lib/facility';
import type { FacilityPack } from '../src/lib/format';
import { buildTrack, DEFAULT_SIM, errorStats, pointAt, simulate } from '../src/lib/simulate';

const fac = loadFacility((packs as unknown as FacilityPack[])[0]!);
const route = planRoute(fac, 'B1-entrance-station', fac.destinations.find((d) => d.name === 'ラーメン・テスト')!.nodeId) as PlannedRoute;

describe('疑似現在地', () => {
  it('同じ乱数の種なら同じ結果になる（比較を再現できる）', () => {
    const a = simulate(route.path, { ...DEFAULT_SIM, seed: 7 });
    const b = simulate(route.path, { ...DEFAULT_SIM, seed: 7 });
    expect(a.raw).toEqual(b.raw);
    expect(a.corrected).toEqual(b.corrected);
  });

  it('正解の位置は経路の始点から終点まで進み、階は B1 → 1F → 2F の順に変わる', () => {
    const r = simulate(route.path);
    expect(r.truth[0]!.floorId).toBe('B1');
    expect(r.truth[r.truth.length - 1]!.floorId).toBe('2F');
    const seq = r.truth.map((p) => p.floorId).filter((f, i, a) => i === 0 || f !== a[i - 1]);
    expect(seq).toEqual(['B1', '1F', '2F']);
  });

  it('補正後の位置は常に経路上にある', () => {
    const r = simulate(route.path);
    const track = buildTrack(route.path);
    for (const c of r.corrected) {
      // 経路上の最も近い点までの距離がほぼ 0
      let best = Infinity;
      for (let s = 0; s <= track.total; s += 0.25) {
        const p = pointAt(track, s);
        if (p.floorId === c.floorId) best = Math.min(best, Math.hypot(p.x - c.x, p.y - c.y));
      }
      expect(best).toBeLessThan(0.3);
    }
  });

  it('（この試作の仮定した誤差の範囲で）補正後は正解からのずれ・フラつきが小さくなる', () => {
    // 乱数の種を変えて20回試し、すべてで補正後の平均誤差とフラつきが小さいことを確認
    for (let seed = 1; seed <= 20; seed++) {
      const r = simulate(route.path, { ...DEFAULT_SIM, seed });
      const raw = errorStats(r.truth, r.raw);
      const cor = errorStats(r.truth, r.corrected);
      expect(cor.mean, `seed=${seed}`).toBeLessThan(raw.mean);
      expect(cor.jitter, `seed=${seed}`).toBeLessThan(raw.jitter);
    }
  });
});
