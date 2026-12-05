import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Basemap } from './IndoorMapView';
import { BASEMAP_LABEL } from '../lib/data';

export const C = {
  primary: '#1A73E8',
  text: '#202124',
  sub: '#5F6368',
  border: '#DADCE0',
  bg: '#F8F9FA',
};

export function Chip({ label, selected, onPress, testID }: { label: string; selected?: boolean; onPress: () => void; testID?: string }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!selected }}
      style={[s.chip, selected && s.chipOn]}
      testID={testID}
    >
      <Text style={[s.chipText, selected && s.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return <View style={s.row}>{children}</View>;
}

/** 階の切替（地図の右側） */
export function FloorSwitcher({ floors, value, onChange, routeFloors = [] }: { floors: { id: string; name: string }[]; value: string; onChange: (id: string) => void; routeFloors?: string[] }) {
  return (
    <View style={s.floors} testID="floor-switcher">
      {[...floors].reverse().map((f) => (
        <Pressable key={f.id} onPress={() => onChange(f.id)} style={[s.floorBtn, f.id === value && s.floorOn]} accessibilityRole="button" accessibilityLabel={`${f.name}を表示`}>
          <Text style={[s.floorText, f.id === value && { color: '#fff' }]}>{f.name}</Text>
          {routeFloors.includes(f.id) && <View style={[s.dot, f.id === value && { backgroundColor: '#fff' }]} />}
        </Pressable>
      ))}
    </View>
  );
}

/** 背景地図の切替 */
export function BasemapSwitch({ value, onChange }: { value: Basemap; onChange: (b: Basemap) => void }) {
  return (
    <View style={s.basemap}>
      {(['gsi', 'ofm'] as const).map((b) => (
        <Pressable key={b} onPress={() => onChange(b)} style={[s.bmBtn, value === b && s.bmOn]} accessibilityRole="button" accessibilityLabel={`背景地図：${BASEMAP_LABEL[b]}`}>
          <Text style={[s.bmText, value === b && { color: '#fff' }]}>{BASEMAP_LABEL[b]}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const shadow = { shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 3 };
const s = StyleSheet.create({
  chip: { paddingHorizontal: 12, height: 32, borderRadius: 16, borderWidth: 1, borderColor: C.border, backgroundColor: '#fff', justifyContent: 'center' },
  chipOn: { backgroundColor: C.primary, borderColor: C.primary },
  chipText: { fontSize: 13, color: C.text },
  chipTextOn: { color: '#fff', fontWeight: '700' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  floors: { backgroundColor: '#fff', borderRadius: 10, overflow: 'hidden', ...shadow },
  floorBtn: { width: 48, height: 42, alignItems: 'center', justifyContent: 'center' },
  floorOn: { backgroundColor: C.primary },
  floorText: { fontSize: 14, fontWeight: '700', color: C.sub },
  dot: { position: 'absolute', right: 6, top: 6, width: 6, height: 6, borderRadius: 3, backgroundColor: C.primary },
  basemap: { flexDirection: 'row', backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden', ...shadow },
  bmBtn: { paddingHorizontal: 10, height: 30, justifyContent: 'center' },
  bmOn: { backgroundColor: '#3C4043' },
  bmText: { fontSize: 12, color: C.text },
});
