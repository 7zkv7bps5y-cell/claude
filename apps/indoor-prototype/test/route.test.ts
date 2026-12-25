import { validateNavGraph } from '@facility-nav/core';
import { describe, expect, it } from 'vitest';
import packs from '../src/generated/facilities.json';
import { loadFacility, planRoute, searchDestinations, type PlannedRoute } from '../src/lib/facility';
import type { FacilityPack } from '../src/lib/format';

const fac = loadFacility((packs as unknown as FacilityPack[]).find((p) => p.folder === 'sample-station-mall')!);
const ok = (r: ReturnType<typeof planRoute>): PlannedRoute => {
  if (!r.ok) throw new Error(r.message);
  return r;
};
const dest = (name: string) => fac.destinations.find((d) => d.name === name)!.nodeId;
const STATION = 'B1-entrance-station';

describe('サンプル施設のデータ', () => {
  it('3階建てで、駅直結口がある', () => {
    expect(fac.pack.facility.floors.map((f) => f.id)).toEqual(['B1', '1F', '2F']);
    expect(fac.entrances.map((e) => e.name)).toContain('駅直結口（B1）');
  });

  it('通路の線が壁を突き抜けていない・どこにもつながらない点がない', () => {
    expect(validateNavGraph(fac.bundle)).toEqual([]);
  });

  it('すべての入口からすべての目的地へ経路がある（通常・段差なしの両方）', () => {
    for (const e of fac.entrances) {
      for (const d of fac.destinations) {
        expect(planRoute(fac, e.nodeId, d.nodeId).ok, `${e.name} → ${d.name}`).toBe(true);
        expect(planRoute(fac, e.nodeId, d.nodeId, { avoidStairs: true }).ok, `段差なし ${e.name} → ${d.name}`).toBe(true);
      }
    }
  });
});

describe('経路探索（複数階）', () => {
  it('別フロア間で正しく階が切り替わる：B1 駅直結口 → 2F の店舗は B1 → 1F → 2F の順', () => {
    const r = ok(planRoute(fac, STATION, dest('ラーメン・テスト')));
    expect(r.floors).toEqual(['B1', '1F', '2F']);
    // 経路の点の階が、途中で戻ったりせず順番に変わる
    const seq = r.path.map((p) => p.floorId).filter((f, i, a) => i === 0 || f !== a[i - 1]);
    expect(seq).toEqual(['B1', '1F', '2F']);
    // 階ごとの経路線がそれぞれの階に描ける
    expect(Object.keys(r.lines).sort()).toEqual(['1F', '2F', 'B1']);
    // 案内文に階の移動が入る
    const text = r.steps.map((s) => s.text).join(' / ');
    expect(text).toMatch(/B1F .*から出発/);
    expect(text).toMatch(/1Fへ/);
    expect(text).toMatch(/2Fへ/);
    expect(text).toMatch(/2F ラーメン・テストに到着/);
  });

  it('2F から B1 へ下るときは、上りエスカレーターを逆走しない', () => {
    const r = ok(planRoute(fac, '2F-N2-room', STATION));
    expect(r.floors).toEqual(['2F', '1F', 'B1']);
    const upIds = new Set(['B1-esc-up', '1F-esc-up', '2F-esc-up']);
    const pathIds = r.path.map((p) => p.nodeId);
    for (let i = 1; i < pathIds.length; i++) {
      const a = pathIds[i - 1];
      const b = pathIds[i];
      expect(a && b && upIds.has(a) && upIds.has(b), `${a} → ${b}`).toBeFalsy();
    }
  });

  it('通常はエスカレーターまたは階段を使う（エレベーターは待ち時間を考えて割高）', () => {
    const r = ok(planRoute(fac, STATION, dest('ラーメン・テスト')));
    expect(r.verticalTypes.every((t) => t === 'escalator' || t === 'stairs')).toBe(true);
  });

  it('階段を避ける（段差なし）を選ぶと、エレベーター経路になる', () => {
    const r = ok(planRoute(fac, STATION, dest('ラーメン・テスト'), { avoidStairs: true }));
    expect(r.verticalTypes.length).toBeGreaterThan(0);
    expect(r.verticalTypes.every((t) => t === 'elevator')).toBe(true);
    expect(r.floors).toEqual(['B1', '1F', '2F']);
    expect(r.steps.map((s) => s.text).join(' / ')).toMatch(/エレベーター/);
  });

  it('同じ階の中の経路は階を移動しない', () => {
    const r = ok(planRoute(fac, STATION, dest('カフェ・サンプル')));
    expect(r.floors).toEqual(['B1']);
    expect(r.verticalTypes).toEqual([]);
  });

  it('エレベーターが使えないときに段差なしを選ぶと「経路なし」と案内する', () => {
    const broken: FacilityPack = JSON.parse(JSON.stringify(fac.pack));
    broken.graph.edges = broken.graph.edges.filter((e) => e.type !== 'elevator');
    const f2 = loadFacility(broken);
    const r = planRoute(f2, STATION, f2.destinations.find((d) => d.name === 'ラーメン・テスト')!.nodeId, { avoidStairs: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/^段差なしで通れる経路が見つかりません。/);
  });
});

describe('通行規制（管理者指定）', () => {
  it('上りエスカレーターが一時封鎖されていると、階段またはエレベーターで迂回する', () => {
    const esc = fac.pack.graph.edges.filter((e) => e.type === 'escalator').map((e) => e.id!);
    expect(esc.length).toBeGreaterThan(0);
    const r = ok(
      planRoute(fac, STATION, dest('ラーメン・テスト'), {
        rules: [{ id: 'r1', kind: 'temporary_closure', severity: 'normal', edgeIds: esc, startsAt: null, endsAt: null }],
      }),
    );
    expect(r.verticalTypes).not.toContain('escalator');
    expect(r.floors).toEqual(['B1', '1F', '2F']);
  });

  it('駅直結口からの通路が通行止めだと「経路なし」と案内する', () => {
    const first = fac.pack.graph.edges.find((e) => e.from === 'B1-entrance-station')!.id!;
    const r = planRoute(fac, STATION, dest('ラーメン・テスト'), {
      rules: [{ id: 'r2', kind: 'closed', severity: 'high', edgeIds: [first], startsAt: null, endsAt: null }],
    });
    expect(r.ok).toBe(false);
  });

  it('線のIDは施設内で重複しない', () => {
    const ids = fac.pack.graph.edges.map((e) => e.id);
    expect(ids.every((x) => typeof x === 'string')).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('目的地の検索', () => {
  it('ひらがな・カタカナどちらでも見つかる', () => {
    expect(searchDestinations(fac, 'らーめん').map((d) => d.name)).toEqual(['ラーメン・テスト']);
    expect(searchDestinations(fac, 'カフェ').map((d) => d.name)).toEqual(['カフェ・サンプル']);
    expect(searchDestinations(fac, 'トイレ')).toHaveLength(3);
  });
});
