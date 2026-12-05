import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { BasemapSwitch, C, Chip, Row } from '../components/Controls';
import IndoorMapView, { type Basemap, type MapMarker } from '../components/IndoorMapView';
import { boundsOf, FACILITIES } from '../lib/data';
import { planRoute, type PlannedRoute } from '../lib/facility';
import type { LngLat } from '../lib/format';
import { DEFAULT_SIM, errorStats, simulate, type Sample } from '../lib/simulate';

/**
 * 現在地の補正の比較画面（疑似データ）。
 * 経路に沿って歩く「正解の位置」にわざと誤差を加え、
 * (a) そのまま表示した場合と (b) 経路へ補正＋平滑化した場合を並べて表示する。
 */
const fac = FACILITIES[0]!;
const TARGETS = ['ラーメン・テスト', '書店・テスト', 'カフェ・サンプル'];
const START = fac.entrances[0]!;
const TRAIL = 12;

export default function CompareScreen() {
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const [targetName, setTargetName] = useState(TARGETS[0]!);
  const [noiseM, setNoiseM] = useState(4);
  const [seed, setSeed] = useState(1);
  const [speed, setSpeed] = useState(2);
  const [playing, setPlaying] = useState(true);
  const [i, setI] = useState(0);
  const [basemap, setBasemap] = useState<Basemap>('gsi');

  const target = fac.destinations.find((d) => d.name === targetName) ?? fac.destinations[0]!;
  const route = useMemo(() => planRoute(fac, START.nodeId, target.nodeId) as PlannedRoute, [target.nodeId]);
  const sim = useMemo(() => simulate(route.path, { ...DEFAULT_SIM, noiseM, seed }), [route, noiseM, seed]);
  const statsRaw = useMemo(() => errorStats(sim.truth, sim.raw), [sim]);
  const statsCor = useMemo(() => errorStats(sim.truth, sim.corrected), [sim]);
  const last = sim.truth.length - 1;

  useEffect(() => setI(0), [sim]);
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setI((v) => (v >= last ? 0 : v + 1)), 1000 / speed);
    return () => clearInterval(id);
  }, [playing, speed, last]);

  const idx = Math.min(i, last);
  const truth = sim.truth[idx]!;
  const floorId = truth.floorId;
  const lines = route.lines[floorId] ?? [];
  const bounds = boundsOf(Object.values(route.lines).flat());
  const ll = (p: Sample): LngLat => fac.toLngLat(p);
  const trail = (arr: Sample[]) => arr.slice(Math.max(0, idx - TRAIL), idx + 1).filter((p) => p.floorId === floorId).map(ll);
  const mk = (kind: MapMarker['kind'], p: Sample): MapMarker => ({ id: kind, kind, lngLat: ll(p) });
  const err = (p: Sample) => Math.hypot(p.x - truth.x, p.y - truth.y);

  const mapCommon = {
    basemap,
    center: fac.pack.facility.center,
    zoom: fac.pack.facility.zoom ?? 18,
    floor: fac.pack.floors[floorId]!,
    routeLines: lines,
    fitKey: `${target.id}`,
    fitBounds: bounds,
  };

  return (
    <ScrollView contentContainerStyle={st.page} testID="compare-screen">
      <View style={st.box}>
        <Text style={st.note}>
          実機の位置情報は使っていません。経路に沿って歩く「正解の位置」に、わざと誤差（標準偏差 {noiseM}m のずれ＋約{Math.round(DEFAULT_SIM.outlierRate * 100)}%の確率で{DEFAULT_SIM.outlierM}m の飛び）を加えた疑似データです。実際の測位で同じ効果が出るかは未確認です。
        </Text>
        <Text style={st.label}>経路：{START.name} → {target.name}（{fac.floorName(target.floorId)}）</Text>
        <Row>
          {TARGETS.map((t) => (
            <Chip key={t} label={t} selected={t === targetName} onPress={() => setTargetName(t)} />
          ))}
        </Row>
        <Text style={st.label}>誤差の大きさ</Text>
        <Row>
          {[2, 4, 8].map((n) => (
            <Chip key={n} label={`${n}m`} selected={n === noiseM} onPress={() => setNoiseM(n)} />
          ))}
          <Chip label="別の乱数で試す" onPress={() => setSeed((s) => s + 1)} />
        </Row>
        <Row>
          <Chip label={playing ? '一時停止' : '再生'} onPress={() => setPlaying((p) => !p)} testID="play" />
          <Chip label="最初から" onPress={() => setI(0)} />
          {[1, 2, 5].map((n) => (
            <Chip key={n} label={`${n}倍速`} selected={n === speed} onPress={() => setSpeed(n)} />
          ))}
          <BasemapSwitch value={basemap} onChange={setBasemap} />
        </Row>
        <Text style={st.label} testID="progress">
          {truth.t}秒 / {sim.truth[last]!.t}秒　表示中の階：{fac.floorName(floorId)}（正解の階を使用）
        </Text>
      </View>

      <View style={[st.maps, { flexDirection: wide ? 'row' : 'column' }]}>
        <View style={st.mapCell}>
          <IndoorMapView
            {...mapCommon}
            title={`(a) そのまま　ずれ ${err(sim.raw[idx]!).toFixed(1)}m`}
            markers={[mk('truth', truth), mk('raw', sim.raw[idx]!)]}
            trails={{ raw: trail(sim.raw) }}
            dom={{ style: { flex: 1 }, scrollEnabled: false }}
          />
        </View>
        <View style={st.mapCell}>
          <IndoorMapView
            {...mapCommon}
            title={`(b) 経路へ補正＋平滑化　ずれ ${err(sim.corrected[idx]!).toFixed(1)}m`}
            markers={[mk('truth', truth), mk('corrected', sim.corrected[idx]!)]}
            trails={{ corrected: trail(sim.corrected) }}
            dom={{ style: { flex: 1 }, scrollEnabled: false }}
          />
        </View>
      </View>
      <Text style={st.legend}>○ 黒い輪：正解の位置　● 赤：そのままの位置（点線は直近の軌跡）　● 青：補正後の位置</Text>

      <View style={st.box} testID="stats">
        <Text style={st.h}>この経路・この乱数での集計（全{sim.truth.length}点）</Text>
        <View style={st.table}>
          {[
            ['', '(a) そのまま', '(b) 補正後'],
            ['平均のずれ', m(statsRaw.mean), m(statsCor.mean)],
            ['中央値', m(statsRaw.median), m(statsCor.median)],
            ['95%の点が収まるずれ', m(statsRaw.p95), m(statsCor.p95)],
            ['最大のずれ', m(statsRaw.max), m(statsCor.max)],
            ['フラつき（1秒ごとの移動量と正解との差の平均）', m(statsRaw.jitter), m(statsCor.jitter)],
          ].map((r, k) => (
            <View key={k} style={st.tr}>
              {r.map((c, j) => (
                <Text key={j} style={[st.td, j === 0 && st.tdHead, k === 0 && st.th]}>
                  {c}
                </Text>
              ))}
            </View>
          ))}
        </View>
        <Text style={st.note}>
          補正の方法：生の位置を経路上のいちばん近い点（直前の推定位置の近く）に寄せ、経路に沿った距離を「α-βフィルター」で滑らかにします。経路から {20}m 以上離れた位置や、予測から大きく外れた位置は外れ値として無視します。
          補正は「利用者が経路どおりに歩いている」ことを前提にしており、経路から外れた場合（寄り道・迷子）の扱いは未検討です。
        </Text>
      </View>
    </ScrollView>
  );
}

const m = (v: number) => `${v.toFixed(1)}m`;

const st = StyleSheet.create({
  page: { padding: 12, gap: 12, backgroundColor: C.bg },
  box: { backgroundColor: '#fff', borderRadius: 12, padding: 12, gap: 8 },
  note: { fontSize: 12, color: C.sub, lineHeight: 18 },
  label: { fontSize: 13, color: C.text, fontWeight: '600' },
  maps: { gap: 12 },
  mapCell: { flex: 1, height: 360, borderRadius: 12, overflow: 'hidden', backgroundColor: '#fff' },
  legend: { fontSize: 12, color: C.sub },
  h: { fontSize: 15, fontWeight: '700', color: C.text },
  table: { borderWidth: StyleSheet.hairlineWidth, borderColor: C.border, borderRadius: 8, overflow: 'hidden' },
  tr: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.border },
  td: { flex: 1, padding: 6, fontSize: 13, color: C.text, textAlign: 'right' },
  tdHead: { flex: 2, textAlign: 'left', color: C.sub },
  th: { fontWeight: '700', color: C.text },
});
