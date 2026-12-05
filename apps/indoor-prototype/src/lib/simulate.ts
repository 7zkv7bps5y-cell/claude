/**
 * 疑似現在地の生成と補正（実機の位置情報は使わない）。
 *
 * 1. 正解の位置：経路に沿って一定の速さで歩く人の位置（1秒ごと）
 * 2. 生の測位：正解の位置にわざと誤差（ランダムなずれ＋ときどき大きく飛ぶ外れ値）を加えたもの
 * 3. 補正後：生の測位を「経路上の位置」に寄せ、急な移動を抑えながら滑らかにしたもの
 *
 * ここでの誤差の大きさや外れ値の頻度は仮定した値であり、実際の測位（GPS・BLE）の誤差を再現したものではない。
 */

export interface PathPoint {
  x: number;
  y: number;
  floorId: string;
}

export interface Sample {
  t: number;
  x: number;
  y: number;
  floorId: string;
}

export interface SimSettings {
  /** 歩く速さ（m/秒） */
  speed: number;
  /** 何秒ごとに位置を出すか */
  dt: number;
  /** ランダムなずれの大きさ（標準偏差, m） */
  noiseM: number;
  /** 大きく飛ぶ外れ値が出る割合（0〜1） */
  outlierRate: number;
  /** 外れ値の大きさ（m） */
  outlierM: number;
  /** 乱数の種（同じ値なら同じ結果になる） */
  seed: number;
}

export const DEFAULT_SIM: SimSettings = { speed: 1.2, dt: 1, noiseM: 4, outlierRate: 0.08, outlierM: 15, seed: 1 };

/** 経路を「階ごとの区間」と「累積距離」に分解したもの */
interface Seg {
  a: PathPoint;
  b: PathPoint;
  s0: number;
  len: number;
  vertical: boolean;
}

/** 階をまたぐ移動にかける時間を距離に換算した値（m）。同じ座標で階だけ変わる区間に使う */
const VERTICAL_SEG_M = 12;

export function buildTrack(path: PathPoint[]): { segs: Seg[]; total: number } {
  const segs: Seg[] = [];
  let s = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    const vertical = a.floorId !== b.floorId;
    const len = vertical ? VERTICAL_SEG_M : Math.hypot(b.x - a.x, b.y - a.y);
    if (len === 0) continue;
    segs.push({ a, b, s0: s, len, vertical });
    s += len;
  }
  return { segs, total: s };
}

/** 経路の始点から s メートル進んだ位置 */
export function pointAt(track: { segs: Seg[]; total: number }, s: number): PathPoint {
  const t = Math.max(0, Math.min(track.total, s));
  for (const g of track.segs) {
    if (t <= g.s0 + g.len) {
      const u = (t - g.s0) / g.len;
      if (g.vertical) return u < 0.5 ? { ...g.a } : { ...g.b };
      return { x: g.a.x + (g.b.x - g.a.x) * u, y: g.a.y + (g.b.y - g.a.y) * u, floorId: g.a.floorId };
    }
  }
  const last = track.segs[track.segs.length - 1];
  return last ? { ...last.b } : { x: 0, y: 0, floorId: '' };
}

/** 再現性のある乱数（mulberry32） */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SimResult {
  truth: (Sample & { s: number })[];
  raw: Sample[];
  corrected: Sample[];
}

export function simulate(path: PathPoint[], settings: SimSettings = DEFAULT_SIM): SimResult {
  const track = buildTrack(path);
  const rand = rng(settings.seed);
  const gauss = () => {
    const u = Math.max(rand(), 1e-12);
    const v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const truth: SimResult['truth'] = [];
  const raw: Sample[] = [];
  const n = Math.ceil(track.total / (settings.speed * settings.dt));
  for (let i = 0; i <= n; i++) {
    const t = i * settings.dt;
    const s = Math.min(track.total, t * settings.speed);
    const p = pointAt(track, s);
    truth.push({ t, s, ...p });
    let dx = gauss() * settings.noiseM;
    let dy = gauss() * settings.noiseM;
    if (rand() < settings.outlierRate) {
      const ang = rand() * 2 * Math.PI;
      dx += Math.cos(ang) * settings.outlierM;
      dy += Math.sin(ang) * settings.outlierM;
    }
    // 階は正解の階を使う（階の判定はこの試作の対象外）
    raw.push({ t, x: p.x + dx, y: p.y + dy, floorId: p.floorId });
  }
  return { truth, raw, corrected: correct(path, raw, settings) };
}

export interface CorrectionSettings {
  /** 新しい測位をどれだけ信じるか（0〜1。小さいほど滑らか・反応は遅い） */
  alpha: number;
  /** 速さの推定をどれだけ更新するか */
  beta: number;
  /** 想定する最大の歩く速さ（m/秒） */
  maxSpeed: number;
  /** 経路からこれ以上離れた測位は外れ値として捨てる（m） */
  gateDistM: number;
  /** 予測からこれ以上前後にずれた測位は外れ値として捨てる（m） */
  gateAlongM: number;
}

export const DEFAULT_CORRECTION: CorrectionSettings = { alpha: 0.35, beta: 0.05, maxSpeed: 2.0, gateDistM: 20, gateAlongM: 12 };

/**
 * 補正：(1) 生の測位を経路上へ投影して「経路の始点からの距離 s」に変換
 *       (2) s を α-β フィルターで平滑化（急な前後移動・外れ値を抑える）
 *       (3) s を経路上の位置に戻す
 * 投影するのは、同じ階の区間のうち、ひとつ前の推定位置の近く（前後の探索範囲内）に限る。
 */
export function correct(path: PathPoint[], raw: Sample[], settings: SimSettings = DEFAULT_SIM, c: CorrectionSettings = DEFAULT_CORRECTION): Sample[] {
  const track = buildTrack(path);
  const out: Sample[] = [];
  let s = 0;
  let v = settings.speed;
  let prevT = raw[0]?.t ?? 0;
  for (const m of raw) {
    const dt = Math.max(1e-6, m.t - prevT);
    prevT = m.t;
    const sPred = Math.min(track.total, s + v * dt);
    const proj = projectNear(track, m, sPred - 8, sPred + c.maxSpeed * dt + 8);
    if (out.length === 0) {
      s = proj && proj.dist <= c.gateDistM ? proj.s : 0;
    } else if (proj && proj.dist <= c.gateDistM && Math.abs(proj.s - sPred) <= c.gateAlongM) {
      const r = proj.s - sPred;
      s = sPred + c.alpha * r;
      v = Math.max(0, Math.min(c.maxSpeed, v + (c.beta * r) / dt));
    } else {
      s = sPred; // 外れ値：予測だけで進める
    }
    s = Math.max(0, Math.min(track.total, s));
    const p = pointAt(track, s);
    out.push({ t: m.t, x: p.x, y: p.y, floorId: p.floorId });
  }
  return out;
}

function projectNear(track: { segs: Seg[] }, m: Sample, sMin: number, sMax: number): { s: number; dist: number } | null {
  let best: { s: number; dist: number } | null = null;
  for (const g of track.segs) {
    if (g.vertical || g.a.floorId !== m.floorId) continue;
    if (g.s0 + g.len < sMin || g.s0 > sMax) continue;
    const dx = g.b.x - g.a.x;
    const dy = g.b.y - g.a.y;
    let u = ((m.x - g.a.x) * dx + (m.y - g.a.y) * dy) / (dx * dx + dy * dy);
    u = Math.max(0, Math.min(1, u));
    let s = g.s0 + u * g.len;
    s = Math.max(sMin, Math.min(sMax, s));
    const q = { x: g.a.x + ((s - g.s0) / g.len) * dx, y: g.a.y + ((s - g.s0) / g.len) * dy };
    const dist = Math.hypot(m.x - q.x, m.y - q.y);
    if (!best || dist < best.dist) best = { s, dist };
  }
  return best;
}

export interface ErrorStats {
  /** 正解の位置からのずれ（m） */
  mean: number;
  median: number;
  p95: number;
  max: number;
  /** 1秒ごとの表示位置の移動量と、正解の移動量との差の平均（m）。大きいほど「フラフラ」する */
  jitter: number;
}

export function errorStats(truth: Sample[], est: Sample[]): ErrorStats {
  const errs = est.map((e, i) => Math.hypot(e.x - truth[i]!.x, e.y - truth[i]!.y)).sort((a, b) => a - b);
  const q = (p: number) => errs[Math.min(errs.length - 1, Math.floor(p * (errs.length - 1)))] ?? 0;
  let jit = 0;
  for (let i = 1; i < est.length; i++) {
    const de = Math.hypot(est[i]!.x - est[i - 1]!.x, est[i]!.y - est[i - 1]!.y);
    const dt = Math.hypot(truth[i]!.x - truth[i - 1]!.x, truth[i]!.y - truth[i - 1]!.y);
    jit += Math.abs(de - dt);
  }
  return {
    mean: errs.reduce((a, b) => a + b, 0) / Math.max(1, errs.length),
    median: q(0.5),
    p95: q(0.95),
    max: errs[errs.length - 1] ?? 0,
    jitter: jit / Math.max(1, est.length - 1),
  };
}
