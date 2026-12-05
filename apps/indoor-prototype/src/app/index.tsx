import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { BasemapSwitch, C, Chip, FloorSwitcher, Row } from '../components/Controls';
import IndoorMapView, { type Basemap, type MapMarker } from '../components/IndoorMapView';
import { boundsOf, FACILITIES } from '../lib/data';
import { planRoute, searchDestinations, type Destination } from '../lib/facility';

/** 地図・目的地検索・経路案内の画面 */
export default function MapScreen() {
  const [facIdx, setFacIdx] = useState(0);
  const fac = FACILITIES[facIdx]!;
  const meta = fac.pack.facility;
  const [floorId, setFloorId] = useState(meta.defaultFloor);
  const [basemap, setBasemap] = useState<Basemap>('gsi');
  const [query, setQuery] = useState('');
  const [startId, setStartId] = useState(fac.entrances[0]?.nodeId ?? '');
  const [dest, setDest] = useState<Destination | null>(null);
  const [avoidStairs, setAvoidStairs] = useState(false);

  const route = useMemo(() => {
    if (!dest || !startId) return null;
    return planRoute(fac, startId, dest.nodeId, { avoidStairs, destLabel: dest.name });
  }, [fac, startId, dest, avoidStairs]);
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
  const chooseDest = (d: Destination) => {
    setDest(d);
    setQuery('');
    const start = fac.entrances.find((e) => e.nodeId === startId);
    setFloorId(start?.floorId ?? d.floorId);
  };
  const changeFacility = (i: number) => {
    const f = FACILITIES[i]!;
    setFacIdx(i);
    setFloorId(f.pack.facility.defaultFloor);
    setStartId(f.entrances[0]?.nodeId ?? '');
    setDest(null);
  };

  return (
    <View style={st.root}>
      <View style={st.panel}>
        {FACILITIES.length > 1 && (
          <Row>
            {FACILITIES.map((f, i) => (
              <Chip key={f.pack.folder} label={f.pack.facility.name} selected={i === facIdx} onPress={() => changeFacility(i)} />
            ))}
          </Row>
        )}
        <View style={st.titleRow}>
          <Text style={st.title} numberOfLines={1}>
            {meta.name}
          </Text>
          <Pressable onPress={() => router.push('/compare')} style={st.link} accessibilityRole="button" accessibilityLabel="現在地の補正を比較する">
            <Text style={st.linkText}>現在地の補正を比較 ›</Text>
          </Pressable>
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

      <View style={st.mapWrap}>
        <IndoorMapView
          basemap={basemap}
          center={meta.center}
          zoom={meta.zoom ?? 18}
          floor={fac.pack.floors[floorId]!}
          routeLines={lines}
          markers={markers}
          fitKey={routeOk ? `${dest?.id}-${avoidStairs}-${startId}-${floorId}` : undefined}
          fitBounds={boundsOf(lines)}
          onRoomPress={(roomId: string) => {
            const d = fac.destinations.find((x) => x.id === roomId);
            if (d) chooseDest(d);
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
              {hits.map((d) => (
                <Pressable key={d.id} style={st.resultItem} onPress={() => chooseDest(d)}>
                  <Text style={st.resultName}>{d.name}</Text>
                  <Text style={st.sub}>{fac.floorName(d.floorId)}</Text>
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
          {route && !route.ok && <Text style={st.error}>{route.message}</Text>}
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
});
