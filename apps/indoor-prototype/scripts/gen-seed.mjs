// 施設データ（facilities/）から、Supabase に入れる「公開版」の SQL を作る。
// サーバーから配信すると、アプリは新しい版を取得して端末に保存する（オフラインでも使える）。
//
// 実行: npm run gen:seed（apps/indoor-prototype フォルダで）
// 出力: supabase/seed-indoor-prototype.sql（Supabase の SQL Editor に貼り付けて実行）
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const packs = JSON.parse(readFileSync(join(here, '..', 'src', 'generated', 'facilities.json'), 'utf8'));
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DELIM = '$pack$';

const lines = [
  '-- =====================================================================',
  '-- 屋内マップ試作の施設データ（公開版）。自動生成ファイル：直接編集しないでください',
  '-- 生成元: apps/indoor-prototype/facilities/  生成方法: npm run gen:seed（apps/indoor-prototype で）',
  '-- =====================================================================',
  '',
];
for (const p of packs) {
  const f = p.facility;
  if (!UUID.test(f.id)) {
    console.log(`スキップ：${f.name}（facility.json の id が UUID ではないため、サーバーには登録しません）`);
    continue;
  }
  const versionNo = f.version?.versionNo ?? 1;
  const json = JSON.stringify(p);
  if (json.includes(DELIM)) throw new Error('unexpected delimiter');
  lines.push(
    `insert into public.facilities (id, name, slug, status, is_sample) values (${q(f.id)}, ${q(f.name)}, ${q(p.folder)}, 'published', ${f.sample ? 'true' : 'false'})`,
    `on conflict (id) do update set name = excluded.name, status = 'published';`,
    `update public.map_versions set status = 'archived' where facility_id = ${q(f.id)} and status = 'published' and version_no <> ${versionNo};`,
    `insert into public.map_versions (facility_id, version_no, status, snapshot, note, published_at)`,
    `values (${q(f.id)}, ${versionNo}, 'published', ${DELIM}${json}${DELIM}::jsonb, '屋内マップ試作の施設データ', ${q(f.version?.publishedAt ?? new Date().toISOString())})`,
    `on conflict (facility_id, version_no) do update set snapshot = excluded.snapshot, status = 'published';`,
    '',
  );
}
writeFileSync(join(here, '..', '..', '..', 'supabase', 'seed-indoor-prototype.sql'), lines.join('\n'));
console.log('supabase/seed-indoor-prototype.sql を出力しました');
