import {
  activeRulesAt,
  assessRuleFreshness,
  DEFAULT_FRESHNESS,
  effectiveFreshnessSettings,
  FacilityDataSync,
  Outbox,
  rotateAnonSessionId,
  type AnalyticsEventType,
  type BundleSource,
  type FlushReport,
  type FreshnessAssessment,
  type KeyValueStore,
  type RefreshReport,
  type RouteRule,
  type RouteRulesSnapshot,
} from '@facility-nav/core';
import { randomUUID } from 'expo-crypto';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { config, hasServer } from '../config';
import { FACILITIES } from '../lib/data';
import { loadFacility, type Facility } from '../lib/facility';
import type { FacilityPack } from '../lib/format';
import { packCodec } from '../lib/validatePack';
import { facilityApi, sendEvents } from './api';
import { createKeyValueStore, createOutboxStore } from './storage';

/**
 * アプリ全体のデータを管理する。
 * - 施設データ：アプリに組み込んだもの（facilities/）を基本に、サーバーに新しい版があれば取得して端末に保存（オフラインでも使える）
 * - 経路規制情報：取得時刻つきで端末に保存し、古さ（鮮度）を判定
 * - 行動データ：分析データの送信に同意した場合のみ、端末に一時保存して送信（重複しない）
 */

const REFRESH_INTERVAL_MS = 15 * 60_000;
const TICK_MS = 30_000;
const K_CONSENT = 'settings:analytics_consent';
const K_SIM_OFFLINE = 'debug:simulate_offline';
const K_CLOCK_OFFSET = 'debug:clock_offset_minutes';
const K_ANON = 'settings:anon_session';
const K_FACILITY = 'settings:facility';

export interface AppData {
  ready: boolean;
  facilities: Facility[];
  facilityId: string;
  setFacilityId: (id: string) => void;
  facility: Facility;
  bundleSource: BundleSource | null;
  bundleSavedAt: string | null;
  rules: RouteRulesSnapshot | null;
  activeRules: RouteRule[];
  freshness: FreshnessAssessment;
  lastRefresh: RefreshReport | null;
  refreshing: boolean;
  refresh: () => Promise<void>;
  rollbackBundle: () => Promise<boolean>;
  analyticsConsent: boolean;
  setAnalyticsConsent: (v: boolean) => Promise<void>;
  track: (type: AnalyticsEventType, data?: { floorId?: string; payload?: Record<string, unknown> }) => void;
  outboxCount: number;
  flushOutbox: () => Promise<FlushReport | null>;
  lastFlush: FlushReport | null;
  simulateOffline: boolean;
  setSimulateOffline: (v: boolean) => Promise<void>;
  clockOffsetMinutes: number;
  setClockOffsetMinutes: (v: number) => Promise<void>;
  anonSessionId: string | null;
}

const Ctx = createContext<AppData | null>(null);

export function useAppData(): AppData {
  const v = useContext(Ctx);
  if (!v) throw new Error('AppDataProvider の内側で使用してください');
  return v;
}

export function AppDataProvider({ children }: { children: ReactNode }) {
  const kvRef = useRef<KeyValueStore | null>(null);
  const syncRef = useRef<FacilityDataSync<FacilityPack> | null>(null);
  const outboxRef = useRef<Outbox | null>(null);
  const consentRef = useRef(false);
  const simOfflineRef = useRef(false);
  const offsetRef = useRef(0);
  const anonRef = useRef<{ id: string; day: string } | null>(null);

  const [ready, setReady] = useState(false);
  const [facilityId, setFacilityIdState] = useState(FACILITIES[0]!.pack.facility.id);
  const [pack, setPack] = useState<FacilityPack | null>(null);
  const [bundleSource, setBundleSource] = useState<BundleSource | null>(null);
  const [bundleSavedAt, setBundleSavedAt] = useState<string | null>(null);
  const [rules, setRules] = useState<RouteRulesSnapshot | null>(null);
  const [lastRefresh, setLastRefresh] = useState<RefreshReport | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [analyticsConsent, setConsentState] = useState(false);
  const [outboxCount, setOutboxCount] = useState(0);
  const [lastFlush, setLastFlush] = useState<FlushReport | null>(null);
  const [simulateOffline, setSimOfflineState] = useState(false);
  const [clockOffsetMinutes, setOffsetState] = useState(0);
  const [anonSessionId, setAnonSessionId] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const embeddedPack = (id: string) => FACILITIES.find((f) => f.pack.facility.id === id)?.pack ?? FACILITIES[0]!.pack;

  const reloadFromStorage = useCallback(async () => {
    const sync = syncRef.current;
    if (!sync) return;
    const b = await sync.loadBundle();
    setPack(b?.bundle ?? embeddedPack(sync.facilityId));
    setBundleSource(b?.source ?? 'embedded');
    setBundleSavedAt(b?.savedAt ?? null);
    setRules(await sync.loadRules());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateOutboxCount = useCallback(async () => {
    if (outboxRef.current) setOutboxCount(await outboxRef.current.count());
  }, []);

  const flushOutbox = useCallback(async () => {
    const box = outboxRef.current;
    if (!box) return null;
    if (!hasServer || simOfflineRef.current) {
      await updateOutboxCount();
      return null;
    }
    const r = await box.flush(new Date());
    setLastFlush(r);
    await updateOutboxCount();
    return r;
  }, [updateOutboxCount]);

  const refresh = useCallback(async () => {
    const sync = syncRef.current;
    if (!sync) return;
    setRefreshing(true);
    try {
      setLastRefresh(await sync.refresh({ simulateOffline: simOfflineRef.current }));
      await reloadFromStorage();
      await flushOutbox();
    } finally {
      setRefreshing(false);
    }
  }, [reloadFromStorage, flushOutbox]);

  const openFacility = useCallback(
    async (id: string) => {
      const kv = kvRef.current;
      if (!kv) return;
      syncRef.current = new FacilityDataSync<FacilityPack>(kv, hasServer ? facilityApi : null, id, embeddedPack(id), () => new Date(), packCodec);
      setFacilityIdState(id);
      setLastRefresh(null);
      await reloadFromStorage();
      void refresh();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reloadFromStorage, refresh],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const kv = createKeyValueStore();
      kvRef.current = kv;
      consentRef.current = (await kv.getItem(K_CONSENT)) === 'true';
      simOfflineRef.current = (await kv.getItem(K_SIM_OFFLINE)) === 'true';
      offsetRef.current = Number((await kv.getItem(K_CLOCK_OFFSET)) ?? '0') || 0;
      try {
        anonRef.current = JSON.parse((await kv.getItem(K_ANON)) ?? 'null');
      } catch {
        anonRef.current = null;
      }
      outboxRef.current = new Outbox(await createOutboxStore(), sendEvents, () => consentRef.current);
      const saved = await kv.getItem(K_FACILITY);
      const first = FACILITIES.some((f) => f.pack.facility.id === saved) ? saved! : FACILITIES[0]!.pack.facility.id;
      if (cancelled) return;
      setConsentState(consentRef.current);
      setSimOfflineState(simOfflineRef.current);
      setOffsetState(offsetRef.current);
      await updateOutboxCount();
      await openFacility(first);
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [openFacility, updateOutboxCount]);

  useEffect(() => {
    if (!ready) return;
    let lastAt = Date.now();
    const id = setInterval(() => {
      setTick((t) => t + 1);
      if (Date.now() - lastAt > REFRESH_INTERVAL_MS) {
        lastAt = Date.now();
        void refresh();
      } else void flushOutbox();
    }, TICK_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        lastAt = Date.now();
        void refresh();
      }
    });
    return () => {
      clearInterval(id);
      sub.remove();
    };
  }, [ready, refresh, flushOutbox]);

  const track = useCallback<AppData['track']>(
    (type, data = {}) => {
      const box = outboxRef.current;
      const kv = kvRef.current;
      if (!box || !kv || !consentRef.current) return; // 同意がなければ記録しない
      const t = new Date();
      const anon = rotateAnonSessionId(anonRef.current, t, randomUUID);
      if (anon !== anonRef.current) {
        anonRef.current = anon;
        void kv.setItem(K_ANON, JSON.stringify(anon));
      }
      setAnonSessionId(anon.id);
      void box
        .enqueue({
          eventId: randomUUID(),
          facilityId: syncRef.current?.facilityId ?? '',
          anonSessionId: anon.id,
          type,
          occurredAt: t.toISOString(),
          floorId: null, // 階のIDは施設データ内の名前（UUIDではない）ため、payload に入れる
          x: null,
          y: null,
          payload: { ...(data.payload ?? {}), ...(data.floorId ? { floor: data.floorId } : {}) },
          platform: Platform.OS,
          appVersion: config.appVersion,
        })
        .then(updateOutboxCount);
    },
    [updateOutboxCount],
  );

  const setAnalyticsConsent = useCallback(
    async (v: boolean) => {
      consentRef.current = v;
      setConsentState(v);
      await kvRef.current?.setItem(K_CONSENT, String(v));
      if (!v) await outboxRef.current?.onConsentRevoked();
      await updateOutboxCount();
    },
    [updateOutboxCount],
  );

  const setSimulateOffline = useCallback(async (v: boolean) => {
    simOfflineRef.current = v;
    setSimOfflineState(v);
    await kvRef.current?.setItem(K_SIM_OFFLINE, String(v));
  }, []);

  const setClockOffsetMinutes = useCallback(async (v: number) => {
    offsetRef.current = v;
    setOffsetState(v);
    await kvRef.current?.setItem(K_CLOCK_OFFSET, String(v));
  }, []);

  const rollbackBundle = useCallback(async () => {
    const ok = (await syncRef.current?.rollbackToPrevious()) ?? false;
    await reloadFromStorage();
    return ok;
  }, [reloadFromStorage]);

  const setFacilityId = useCallback(
    (id: string) => {
      void kvRef.current?.setItem(K_FACILITY, id);
      void openFacility(id);
    },
    [openFacility],
  );

  // 施設データ（ファイル形式）→ 経路探索に使える形への変換は、データが変わったときだけ行う
  const facility = useMemo(() => {
    const p = pack ?? embeddedPack(facilityId);
    return FACILITIES.find((f) => f.pack === p) ?? loadFacility(p);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pack, facilityId]);

  const value = useMemo<AppData>(() => {
    const now = new Date(Date.now() + offsetRef.current * 60_000);
    return {
      ready,
      facilities: FACILITIES,
      facilityId,
      setFacilityId,
      facility,
      bundleSource,
      bundleSavedAt,
      rules,
      activeRules: rules ? activeRulesAt(rules.rules, now) : [],
      freshness: assessRuleFreshness(rules, effectiveFreshnessSettings(rules, DEFAULT_FRESHNESS), now),
      lastRefresh,
      refreshing,
      refresh,
      rollbackBundle,
      analyticsConsent,
      setAnalyticsConsent,
      track,
      outboxCount,
      flushOutbox,
      lastFlush,
      simulateOffline,
      setSimulateOffline,
      clockOffsetMinutes,
      setClockOffsetMinutes,
      anonSessionId,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    ready,
    facilityId,
    setFacilityId,
    facility,
    bundleSource,
    bundleSavedAt,
    rules,
    lastRefresh,
    refreshing,
    refresh,
    rollbackBundle,
    analyticsConsent,
    setAnalyticsConsent,
    track,
    outboxCount,
    flushOutbox,
    lastFlush,
    simulateOffline,
    setSimulateOffline,
    clockOffsetMinutes,
    setClockOffsetMinutes,
    anonSessionId,
    tick,
  ]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
