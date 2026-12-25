// 検証用：ブラウザ版を自動操作して画面を確認する（Claude Code の作業環境用。依頼者が実行する必要はありません）
// 使い方: node scripts/verify-web.cjs <URL> <スクリーンショット出力先>
const { chromium } = require('playwright');
const [APP_URL, OUT] = [process.argv[2] ?? 'http://localhost:8095/', process.argv[3] ?? '.'];
const results = [];
const check = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
(async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await (await browser.newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 1, locale: 'ja-JP' })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const dialogs = [];
  page.on('dialog', async (d) => {
    dialogs.push(d.message());
    await d.accept();
  });
  const tileFails = new Set();
  page.on('requestfailed', (r) => {
    const h = new URL(r.url()).host;
    if (/gsi\.go\.jp|openfreemap/.test(h)) tileFails.add(h);
  });

  await page.goto(APP_URL);
  await page.locator('canvas.maplibregl-canvas').first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/p01-map.png` });
  check('M1. MapLibre の地図（canvas）が表示される', (await page.locator('canvas.maplibregl-canvas').count()) === 1);
  const labels = await page.locator('.maplibregl-marker').allInnerTexts();
  check('M2. B1F の部屋名・設備・入口が地図上に表示される', labels.includes('スーパー・サンプル') && labels.includes('駅直結口') && labels.includes('EV'), labels.slice(0, 6).join(','));
  const attrib = await page.locator('.maplibregl-ctrl-attrib').innerText().catch(() => '');
  const banner = await page.getByTestId('status-banner').innerText();
  check('M0. 状態表示：規制情報は未取得のため「制限」、サーバー未設定', /規制情報：制限/.test(banner) && /サーバー未設定/.test(banner), banner.replace(/\n/g, ' | '));
  check('M3. 出典（地理院タイル）が表示される', /地理院タイル/.test(await page.locator('.maplibregl-ctrl-attrib').innerHTML()), attrib);

  // 階の切替
  await page.getByLabel('2Fを表示').click();
  await page.waitForTimeout(800);
  const labels2 = await page.locator('.maplibregl-marker').allInnerTexts();
  check('M4. 2F に切り替えると 2F の部屋が表示される', labels2.includes('ラーメン・テスト') && !labels2.includes('スーパー・サンプル'));
  await page.getByLabel('B1Fを表示').click();

  // 目的地検索 → 経路
  await page.getByTestId('search-input').fill('らーめん');
  await page.getByTestId('search-results').getByText('ラーメン・テスト').click();
  await page.getByTestId('route-card').waitFor();
  await page.waitForTimeout(1500);
  let card = (await page.getByTestId('route-card').innerText()).replace(/\n/g, ' | ');
  check('R0. 規制情報が未取得（サーバーなし）のため、経路の前に「参考案内」の確認が出る', dialogs.length === 1 && /参考案内/.test(dialogs[0] ?? ''), dialogs.join(' / '));
  check('R1. 駅直結口 → 2F の店舗：B1 → 1F → 2F の案内（エスカレーター等で移動）', /B1F .*から出発/.test(card) && /1Fへ/.test(card) && /2Fへ/.test(card) && /到着/.test(card), card);
  await page.screenshot({ path: `${OUT}/p02-route-b1.png` });
  await page.getByRole('button', { name: '2Fの経路' }).click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/p03-route-2f.png` });

  await page.getByTestId('avoid-stairs').click();
  await page.waitForTimeout(800);
  card = (await page.getByTestId('route-card').innerText()).replace(/\n/g, ' | ');
  check('R2. 「階段を避ける」でエレベーターだけの経路になる', /エレベーターを利用/.test(card) && !/エスカレーター/.test(card) && !/階段で/.test(card), card);
  await page.screenshot({ path: `${OUT}/p04-route-stepfree.png` });

  // 地図の部屋をクリックで目的地に（2F表示中の地図中央付近の北側の店舗）
  await page.getByLabel('経路を閉じる').click();

  // 背景地図の切替
  await page.getByLabel('背景地図：OpenFreeMap').click();
  await page.waitForTimeout(2000);
  const labels3 = await page.locator('.maplibregl-marker').count();
  check('M5. 背景を OpenFreeMap に切り替えても屋内図は表示され続ける', labels3 > 5, `ラベル${labels3}個`);
  await page.screenshot({ path: `${OUT}/p05-ofm.png` });

  // 比較画面
  await page.getByLabel('現在地の補正を比較する').click();
  await page.getByTestId('compare-screen').waitFor();
  await page.waitForTimeout(4000);
  check('S1. 比較画面に地図が2枚表示される', (await page.locator('canvas.maplibregl-canvas').count()) >= 2);
  const stats = (await page.getByTestId('stats').innerText()).replace(/\n/g, ' | ');
  check('S2. 集計表が表示される', /平均のずれ/.test(stats), stats.slice(0, 220));
  const p1 = await page.getByTestId('progress').innerText();
  await page.waitForTimeout(2000);
  const p2 = await page.getByTestId('progress').innerText();
  check('S3. 再生すると時間が進む', p1 !== p2, `${p1} → ${p2}`);
  await page.screenshot({ path: `${OUT}/p06-compare.png`, fullPage: true });

  check('ブラウザのエラーなし', errors.length === 0, errors.join(' / '));
  console.log(`背景地図の読み込み失敗（この作業環境では接続不可のため想定内）: ${[...tileFails].join(', ') || 'なし'}`);
  console.log(`RESULT ${results.filter((r) => r.ok).length}/${results.length} passed`);
  await browser.close();
})().catch((e) => {
  console.error('ERROR', e);
  process.exit(1);
});
