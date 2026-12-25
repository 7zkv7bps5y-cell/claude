import { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { hasServer } from '../config';
import { useAppData } from '../data/AppDataContext';
import { formatDateTime } from '../lib/text';

/**
 * 通行規制情報の古さ（鮮度）と通信状態の表示。タップで詳細。
 * 「注意」「制限」のときは説明文を常に表示する（保存済み情報に基づく参考案内であることを明示）。
 */
export function StatusBanner() {
  const d = useAppData();
  const [open, setOpen] = useState(false);
  const f = d.freshness;
  const tone = {
    fresh: { bg: '#E6F4EA', fg: '#137333', label: '規制情報：最新' },
    stale: { bg: '#FEF7E0', fg: '#8A5300', label: '規制情報：注意' },
    restricted: { bg: '#FCE8E6', fg: '#B3261E', label: '規制情報：制限' },
  }[f.level];
  const connection = !hasServer
    ? '・サーバー未設定（組み込みデータで動作）'
    : d.simulateOffline || (d.lastRefresh !== null && !d.lastRefresh.online)
      ? '・オフライン'
      : '';
  const v = d.facility.pack.facility.version;
  return (
    <Pressable onPress={() => setOpen((x) => !x)} style={[s.box, { backgroundColor: tone.bg }]} testID="status-banner" accessibilityRole="button" accessibilityLabel="データの状態の詳細を表示">
      <Text style={[s.title, { color: tone.fg }]} numberOfLines={1}>
        {tone.label}
        {connection}
      </Text>
      {f.level !== 'fresh' && <Text style={[s.msg, { color: tone.fg }]}>{f.message}</Text>}
      {open && (
        <Text style={s.sub}>
          {d.bundleSource === 'cache' ? `施設データ：端末に保存した第${v?.versionNo ?? '?'}版（${formatDateTime(d.bundleSavedAt)} 保存）` : '施設データ：アプリに組み込んだデータ'}
          {'\n'}
          {d.rules ? `規制情報の最終取得：${formatDateTime(d.rules.fetchedAt)}（${d.rules.rules.length}件）` : '規制情報：未取得'}
        </Text>
      )}
    </Pressable>
  );
}

const s = StyleSheet.create({
  box: { paddingHorizontal: 12, paddingVertical: 6 },
  title: { fontSize: 12, fontWeight: '700' },
  msg: { fontSize: 12, marginTop: 2 },
  sub: { fontSize: 11, color: '#5F6368', marginTop: 4 },
});
