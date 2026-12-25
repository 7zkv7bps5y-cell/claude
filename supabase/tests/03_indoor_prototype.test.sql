-- 屋内マップ試作の施設データ（ファイル形式）がサーバーから配信できること
begin;
\i supabase/tests/00_helpers.sql
select plan(3);
select pg_temp.as_anon();
select is(public.get_facility_version('00000000-0000-4000-8000-000000000002') ->> 'versionNo', '1', '公開版番号を取得できる');
select is(public.get_published_facility('00000000-0000-4000-8000-000000000002') -> 'facility' ->> 'id', '00000000-0000-4000-8000-000000000002',
  '施設データ（facility.json・フロア図・通路の点と線）を取得できる');
select ok(jsonb_array_length(public.get_published_facility('00000000-0000-4000-8000-000000000002') -> 'graph' -> 'edges') > 0, '通路の線が含まれる');
select * from finish();
rollback;
