// 検証：屋内マップ試作（apps/indoor-prototype）のサーバー接続ありの動作
// オフライン保存・通行規制の反映・規制情報の鮮度による案内の制限・行動データの送信と重複防止
const { chromium } = require('playwright');
const pg = require('pg');
const OUT = process.argv[2];
const APP = 'http://localhost:8096/';
const API = 'http://localhost:8098';
const FAC = '00000000-0000-4000-8000-000000000002';
const db = new pg.Client({ host: '127.0.0.1', port: Number(process.env.VERIFY_PGPORT ?? 55433), user: 'postgres', database: 'postgres' });
const results = [];
const check = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + String(detail).slice(0, 220) : ''}`);
};
const setMode = (m) => fetch(`${API}/__mode?m=${m}`);
const events = async () => Number((await db.query('select count(*) from analytics_events where facility_id = $1', [FAC])).rows[0].count);

(async () => {
  await db.connect();
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await (await browser.newContext({ viewport: { width: 1000, height: 900 }, locale: 'ja-JP' })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const dialogs = [];
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    void d.accept();
  });
  const banner = async () => {
    const b = page.getByTestId('status-banner');
    await b.click();
    const t = (await b.innerText()).replace(/\n/g, ' | ');
    await b.click();
    return t;
  };
  const gotoDebug = async () => {
    await page.getByLabel('検証画面を開く').click();
    await page.getByTestId('debug-screen').waitFor();
  };
  const back = async () => {
    await page.goBack();
    await page.getByTestId('search-input').waitFor();
    await page.waitForTimeout(400);
  };
  const refreshNow = async () => {
    await gotoDebug();
    await page.getByText('今すぐ更新を確認').click();
    await page.waitForTimeout(1200);
    await back();
  };
  const routeTo = async (name) => {
    await page.getByTestId('search-input').fill(name);
    await page.getByTestId('search-results').getByText(name).first().click();
    await page.getByTestId('route-card').waitFor();
    await page.waitForTimeout(400);
    const t = (await page.getByTestId('route-card').innerText()).replace(/\n/g, ' | ');
    await page.getByLabel('経路を閉じる').click();
    return t;
  };

  // 1) 起動：サーバーから施設データと規制情報を取得
  await page.goto(APP);
  await page.getByTestId('search-input').waitFor({ timeout: 30000 });
  await page.waitForTimeout(2500);
  let b = await banner();
  check('P1. 起動時にサーバーから取得し「規制情報：最新」、施設データを端末に保存', /規制情報：最新/.test(b) && /端末に保存した第1版/.test(b), b);
  let card = await routeTo('ラーメン・テスト');
  check('P2. 規制なしでは確認なしで経路が出る（エスカレーター利用）', dialogs.length === 0 && /エスカレーターを利用/.test(card), card);

  // 2) 上りエスカレーターを一時封鎖 → 迂回
  await db.query(
    `insert into route_rules (facility_id, kind, severity, edge_ids, note)
     values ($1, 'temporary_closure', 'normal', array['B1-esc-up~1F-esc-up','1F-esc-up~2F-esc-up'], '【テスト】エスカレーター点検')`,
    [FAC],
  );
  await refreshNow();
  card = await routeTo('ラーメン・テスト');
  check('P3. 上りエスカレーターの一時封鎖が反映され、階段で迂回', !/エスカレーター/.test(card) && /階段/.test(card), card);
  await page.screenshot({ path: `${OUT}/q01-detour.png` });

  // 3) 駅直結口からの通路を通行止め → 経路なし
  await db.query(
    `insert into route_rules (facility_id, kind, severity, edge_ids, note) values ($1, 'closed', 'high', array['B1-entrance-station~B1-c1'], '【テスト】通行止め')`,
    [FAC],
  );
  await refreshNow();
  card = await routeTo('ラーメン・テスト');
  check('P4. 駅直結口からの通路の通行止めで「経路なし」', /経路が見つかりません/.test(card), card);
  await page.screenshot({ path: `${OUT}/q02-closed.png` });
  await db.query(`delete from route_rules where facility_id = $1`, [FAC]);
  await refreshNow();

  // 4) 通信不可で再起動 → 保存データで動作
  await setMode('down');
  await page.reload();
  await page.getByTestId('search-input').waitFor();
  await page.waitForTimeout(2500);
  b = await banner();
  card = await routeTo('カフェ・サンプル');
  check('P5. 通信不可で再起動しても保存データで地図・検索・経路（オフライン表示）', /オフライン/.test(b) && /端末に保存/.test(b) && /到着/.test(card), `${b} || ${card}`);

  // 5) 鮮度：+30分で注意（参考案内の表示）、+7時間で制限（確認ダイアログ）
  await gotoDebug();
  await page.getByText('+30分').click();
  await back();
  b = await banner();
  card = await routeTo('カフェ・サンプル');
  check('P6. 最終取得から30分：「注意」と参考案内の表示（確認なし）', /規制情報：注意/.test(b) && /参考案内/.test(card) && dialogs.length === 0, `${b} || ${card}`);
  await gotoDebug();
  await page.getByText('+7時間').click();
  await back();
  card = await routeTo('カフェ・サンプル');
  check('P7. 7時間後：「制限」で、経路の前に参考案内の確認が出る', dialogs.length === 1 && /参考案内/.test(card), dialogs.join(' / '));
  await page.screenshot({ path: `${OUT}/q03-restricted.png` });

  // 6) 施設設定を「案内停止」に → 古いと経路を出さない
  await setMode('up');
  await gotoDebug();
  await page.getByText('現在', { exact: true }).click();
  await page.getByText('今すぐ更新を確認').click();
  await page.waitForTimeout(1000);
  await db.query(`update facilities set rule_restrict_mode = 'block' where id = $1`, [FAC]);
  await page.getByText('今すぐ更新を確認').click();
  await page.waitForTimeout(1000);
  await page.getByText('+7時間').click();
  await back();
  await page.reload(); // 「参考案内の確認」をやり直すため
  await page.getByTestId('search-input').waitFor();
  await setMode('down');
  await page.waitForTimeout(2000);
  await page.getByTestId('search-input').fill('カフェ・サンプル');
  await page.getByTestId('search-results').getByText('カフェ・サンプル').first().click();
  await page.getByTestId('route-card').waitFor();
  await page.waitForTimeout(400);
  card = (await page.getByTestId('route-card').innerText()).replace(/\n/g, ' | ');
  check('P8. 施設の設定が「案内停止」なら、古いときは経路を表示しない', /経路案内を停止/.test(card) && !/到着/.test(card), card);
  await page.getByLabel('経路を閉じる').click();
  await setMode('up');
  await db.query(`update facilities set rule_restrict_mode = 'confirm' where id = $1`, [FAC]);
  await gotoDebug();
  await page.getByText('現在', { exact: true }).click();
  await page.getByText('今すぐ更新を確認').click();
  await page.waitForTimeout(1000);

  // 7) 行動データ：同意なし→送らない／同意→送る／通信断→保持→復旧後に送る／重複しない
  const e0 = await events();
  await page.getByText('今すぐ送信').click();
  await page.waitForTimeout(600);
  check('P9. 同意しない（初期値）間は送信しない', (await events()) === e0, `DB=${await events()}`);
  await page.getByRole('switch').nth(1).click();
  await page.getByText('テスト用イベントを10件追加').click();
  await page.waitForTimeout(300);
  await page.getByText('今すぐ送信').click();
  await page.waitForTimeout(1200);
  check('P10. 同意後は送信されサーバーに10件', (await events()) === e0 + 10, `DB=${await events()}`);
  await setMode('drop');
  await page.getByText('テスト用イベントを10件追加').click();
  await page.waitForTimeout(300);
  await page.getByText('今すぐ送信').click();
  await page.waitForTimeout(1500);
  const afterDrop = await events();
  await page.reload();
  await page.getByTestId('debug-screen').waitFor();
  await page.waitForTimeout(1500);
  await page.getByText('今すぐ送信').click();
  await page.waitForTimeout(1200);
  check('P11. 保存後に応答が切れて再送しても重複しない', afterDrop === e0 + 20 && (await events()) === e0 + 20, `切断時=${afterDrop} 再送後=${await events()}`);

  check('ブラウザのエラーなし', errors.length === 0, errors.join(' / '));
  console.log(`\nRESULT ${results.filter((r) => r.ok).length}/${results.length} passed`);
  require('fs').writeFileSync(`${OUT}/e2e-prototype-online-results.json`, JSON.stringify(results, null, 2));
  await browser.close();
  await db.end();
})().catch((e) => {
  console.error('ERROR', e);
  process.exit(1);
});
