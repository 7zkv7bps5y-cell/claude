import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { BasemapSwitch, C, Chip, FloorSwitcher, Row } from '../components/Controls';
import IndoorMapView, { type Basemap, type MapMarker } from '../components/IndoorMapView';
import { StatusBanner } from '../components/StatusBanner';
import { useAppData } from '../data/AppDataContext';
import { boundsOf } from '../lib/data';
import { confirmAsync, notify } from '../lib/dialog';
import { edgeLines, planRoute, searchDestinations, type Destination } from '../lib/facility';

/** 地図・目的地検索・経路案内の画面 */
export default function MapScreen() {
  const d = useAppData();
  if (!d.ready) {
    return (
      <View style={[st.root, { alignItems: 'center', justifyContent: 'center', gap: 8 }]}>
        <ActivityIndicator />
        <Text style={st.sub}>施設データを読み込んでいます…</Text>
      </View>
    );
  }
  return <MapScreenInner key={d.facilityId} />;
}

function MapScreenInner() {
  const d = useAppData();
  const fac = d.facility;
  const meta = fac.pack.facility;
  const [floorId, setFloorId] = useState(meta.defaultFloor);
  const [basemap, setBasemap] = useState<Basemap>('gsi');
  const [query, setQuery] = useState('');
  const [startId, setStartId] = useState(fac.entrances[0]?.nodeId ?? '');
  const [dest, setDest] = useState<Destination | null>(null);
  const [avoidStairs, setAvoidStairs] = useState(false);
  /** 規制情報が古いときに、利用者が「参考案内」として表示することを確認したか */
  const [referenceOk, setReferenceOk] = useState(false);
  const tracked = useRef(false);

  useEffect(() => {
    if (tracked.current) return;
    tracked.current = true;
    d.track('app_open');
    d.track('map_view', { floorId });
  }, [d, floorId]);

  // 規制情報の古さに応じて経路案内を許可・確認・停止する（設計書 4-5）
  const routing = d.freshness.routing;
  const allowed = routing === 'allow' || (routing === 'confirm' && referenceOk);
  const route = useMemo(() => {
    if (!dest || !startId || !allowed) return null;
    return planRoute(fac, startId, dest.nodeId, { avoidStairs, destLabel: dest.name, rules: d.activeRules });
  }, [fac, startId, dest, avoidStairs, d.activeRules, allowed]);
  const blocked = useMemo(
    () => new Set(d.activeRules.filter((r) => r.kind === 'closed' || r.kind === 'temporary_closure' || r.kind === 'restricted').flatMap((r) => r.edgeIds)),
    [d.activeRules],
  );
  const routeOk = route?.ok ? route : null;
  const lines = routeOk?.lines[floorId] ?? [];

  const markers: MapMarker[] = [];
  if (routeOk) {
    const first = routeOk.path[0]!;
    const last = routeOk.path[routeOk.path.length - 1]!;
    if (first.floorId === floorId) markers.push({ id: 'start', kind: 'start', lngLat: fac.toLngLat(first) });
    if (last.floorId === floorId) markers.push({ id: 'end', kind: 'end', lngLat: fac.toLngLat(last) });
  }

  const hits = query.trim() ? searchDestinations(fac, query) : [];
  const chooseDest = async (x: Destination, via: 'search' | 'map') => {
    setQuery('');
    d.track(via === 'search' ? 'store_search' : 'store_click', { floorId: x.floorId, payload: { destination: x.id, keyword: via === 'search' ? query.trim() : undefined } });
    const f = d.freshness;
    if (f.routing === 'block') {
      setDest(x);
      notify('経路案内を停止しています', f.message);
      return;
    }
    if (f.routing === 'confirm' && !referenceOk) {
      const ok = await confirmAsync('参考案内になります', f.message, '参考案内を表示');
      if (!ok) return;
      setReferenceOk(true);
    }
    setDest(x);
    const start = fac.entrances.find((e) => e.nodeId === startId);
    setFloorId(start?.floorId ?? x.floorId);
    d.track('route_search', { floorId: start?.floorId, payload: { destination: x.id, avoidStairs } });
  };

  return (
    <View style={st.root}>
      <View style={st.panel}>
        {d.facilities.length > 1 && (
          <Row>
            {d.facilities.map((f) => (
              <Chip key={f.pack.folder} label={f.pack.facility.name} selected={f.pack.facility.id === d.facilityId} onPress={() => d.setFacilityId(f.pack.facility.id)} />
            ))}
          </Row>
        )}
        <View style={st.titleRow}>
          <Text style={st.title} numberOfLines={1}>
            {meta.name}
          </Text>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <Pressable onPress={() => router.push('/compare')} style={st.link} accessibilityRole="button" accessibilityLabel="現在地の補正を比較する">
              <Text style={st.linkText}>補正の比較 ›</Text>
            </Pressable>
            <Pressable onPress={() => router.push('/debug')} style={st.link} accessibilityRole="button" accessibilityLabel="検証画面を開く">
              <Text style={st.linkText}>検証</Text>
            </Pressable>
          </View>
        </View>
        <TextInput style={st.search} placeholder="目的地を検索（例：らーめん、トイレ）" value={query} onChangeText={setQuery} testID="search-input" />
        <Text style={st.label}>出発する入口</Text>
        <Row>
          {fac.entrances.map((e) => (
            <Chip
              key={e.nodeId}
              label={e.name}
              selected={e.nodeId === startId}
              onPress={() => {
                setStartId(e.nodeId);
                setFloorId(e.floorId);
              }}
            />
          ))}
        </Row>
        <View style={st.switchRow}>
          <Switch value={avoidStairs} onValueChange={setAvoidStairs} accessibilityLabel="階段を避ける（段差なし）" testID="avoid-stairs" />
          <Text style={st.switchText}>階段を避ける（段差なし：エレベーターを使う）</Text>
        </View>
      </View>

      <StatusBanner />
      <View style={st.mapWrap}>
        <IndoorMapView
          basemap={basemap}
          center={meta.center}
          zoom={meta.zoom ?? 18}
          floor={fac.pack.floors[floorId]!}
          routeLines={lines}
          blockedLines={edgeLines(fac, blocked, floorId)}
          markers={markers}
          fitKey={routeOk ? `${dest?.id}-${avoidStairs}-${startId}-${floorId}` : undefined}
          fitBounds={boundsOf(lines)}
          onRoomPress={(roomId: string) => {
            const x = fac.destinations.find((y) => y.id === roomId);
            if (x) void chooseDest(x, 'map');
          }}
          dom={{ style: { flex: 1 }, scrollEnabled: false }}
        />
        <View style={st.floorBox} pointerEvents="box-none">
          <FloorSwitcher floors={meta.floors} value={floorId} onChange={setFloorId} routeFloors={routeOk?.floors} />
        </View>
        <View style={st.bmBox} pointerEvents="box-none">
          <BasemapSwitch value={basemap} onChange={setBasemap} />
        </View>
        {hits.length > 0 && (
          <View style={st.results} testID="search-results">
            <ScrollView keyboardShouldPersistTaps="handled">
              {hits.map((x) => (
                <Pressable key={x.id} style={st.resultItem} onPress={() => void chooseDest(x, 'search')}>
                  <Text style={st.resultName}>{x.name}</Text>
                  <Text style={st.sub}>{fac.floorName(x.floorId)}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}
        {query.trim() !== '' && hits.length === 0 && (
          <View style={st.results}>
            <Text style={[st.sub, { padding: 12 }]}>見つかりません</Text>
          </View>
        )}
      </View>

      {dest && (
        <View style={st.card} testID="route-card">
          <View style={st.titleRow}>
            <Text style={st.cardTitle} numberOfLines={1}>
              {dest.name}（{fac.floorName(dest.floorId)}）への経路
            </Text>
            <Pressable onPress={() => setDest(null)} accessibilityRole="button" accessibilityLabel="経路を閉じる">
              <Text style={st.close}>×</Text>
            </Pressable>
          </View>
          {!allowed && <Text style={st.error}>{d.freshness.message}</Text>}
          {route && !route.ok && <Text style={st.error}>{route.message}</Text>}
          {routeOk && d.freshness.isReferenceOnly && (
            <Text style={st.ref}>保存済み情報に基づく参考案内です。現地の案内表示もご確認ください。</Text>
          )}
          {routeOk && (
            <>
              <Text style={st.summary}>
                約{Math.round(routeOk.distanceM)}m・徒歩約{Math.max(1, Math.round(routeOk.distanceM / 80))}分
                {routeOk.verticalTypes.length > 0 ? `（${[...new Set(routeOk.verticalTypes)].map((t) => VLABEL[t]).join('・')}を利用）` : ''}
              </Text>
              <ScrollView style={{ maxHeight: 130 }}>
                {routeOk.steps.map((s, i) => (
                  <Text key={i} style={st.step}>
                    {i + 1}. {s.text}
                  </Text>
                ))}
              </ScrollView>
              {routeOk.floors.length > 1 && (
                <Row>
                  {routeOk.floors.map((f) => (
                    <Chip key={f} label={`${fac.floorName(f)}の経路`} selected={f === floorId} onPress={() => setFloorId(f)} />
                  ))}
                </Row>
              )}
            </>
          )}
        </View>
      )}
    </View>
  );
}

const VLABEL = { stairs: '階段', escalator: 'エスカレーター', elevator: 'エレベーター', walk: '通路' } as const;

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  panel: { padding: 12, gap: 8, backgroundColor: '#fff', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.border },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { fontSize: 16, fontWeight: '700', color: C.text, flexShrink: 1 },
  link: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, backgroundColor: '#E8F0FE' },
  linkText: { fontSize: 12, color: C.primary, fontWeight: '700' },
  search: { height: 40, borderRadius: 20, backgroundColor: '#F1F3F4', paddingHorizontal: 14, fontSize: 15 },
  label: { fontSize: 12, color: C.sub },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  switchText: { fontSize: 13, color: C.text, flexShrink: 1 },
  mapWrap: { flex: 1, minHeight: 260 },
  floorBox: { position: 'absolute', right: 10, top: 10 },
  bmBox: { position: 'absolute', left: 10, top: 10 },
  results: { position: 'absolute', left: 10, right: 70, top: 48, maxHeight: 260, backgroundColor: '#fff', borderRadius: 10, paddingVertical: 4, elevation: 4, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 6 },
  resultItem: { paddingVertical: 10, paddingHorizontal: 12, flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  resultName: { fontSize: 15, color: C.text, flexShrink: 1 },
  sub: { fontSize: 12, color: C.sub },
  card: { padding: 12, gap: 6, backgroundColor: '#fff', borderTopWidth: StyleSheet.hairlineWidth, borderColor: C.border },
  cardTitle: { fontSize: 16, fontWeight: '700', color: C.text, flexShrink: 1 },
  close: { fontSize: 22, color: C.sub, paddingHorizontal: 6 },
  summary: { fontSize: 16, fontWeight: '700', color: '#188038' },
  step: { fontSize: 13, color: C.text, paddingVertical: 1 },
  error: { fontSize: 14, color: '#C5221F' },
  ref: { fontSize: 12, color: '#8A5300', backgroundColor: '#FEF7E0', padding: 6, borderRadius: 6 },
});
