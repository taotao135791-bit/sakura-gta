/* 冒烟测试:打开游戏 → 等加载完 → 点开始按钮 → 抓报错 */
const puppeteer = require('puppeteer-core');

const URL_ = process.argv[2] || 'https://sakura-gta.pages.dev/';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--mute-audio'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  const fails = [];
  page.on('requestfailed', r => fails.push(['REQFAIL', r.url().slice(-80), r.failure()?.errorText]));
  page.on('response', r => { if (r.status() >= 400) fails.push([r.status(), r.url().slice(-80)]); });
  page.on('console', m => { if (m.type() === 'error') fails.push(['console', m.text().slice(0, 250)]); });
  page.on('pageerror', e => fails.push(['pageerror', (e.stack || String(e)).slice(0, 1500)]));

  console.log('打开', URL_);
  await page.goto(URL_, { waitUntil: 'domcontentloaded', timeout: 60000 });

  // 等加载进度条走完(loading-wrap 隐藏或 start-button 可用),最多 10 分钟
  let loaded = false;
  for (let i = 0; i < 120; i++) {
    await new Promise(r => setTimeout(r, 5000));
    const st = await page.evaluate(() => ({
      title: document.title,
      loadingShown: !!document.getElementById('loading-wrap')?.offsetParent,
      loadText: document.getElementById('loading-text')?.textContent,
      btnDisabled: document.getElementById('start-button')?.disabled,
      btnShown: !!document.getElementById('start-button')?.offsetParent,
    })).catch(e => ({ err: String(e) }));
    console.log(`[${i * 5}s]`, JSON.stringify(st));
    if (st.err || /^(ERR|REJ)/.test(st.title || '')) break;
    if (st.btnShown && !st.loadingShown) { loaded = true; break; }
  }

  if (loaded) {
    console.log('>>> 点击开始按钮');
    await page.click('#start-button').catch(e => fails.push(['click', String(e)]));
    // 点开始后再观察 40 秒;出现开场漫画就点掉
    for (let i = 0; i < 8; i++) {
      await new Promise(r => setTimeout(r, 5000));
      const st = await page.evaluate(() => ({
        title: document.title,
        titleShown: !!document.getElementById('title-screen')?.offsetParent,
        cutsceneShown: !!document.getElementById('cutscene')?.offsetParent,
        hudShown: !!document.getElementById('hud')?.offsetParent,
      })).catch(e => ({ err: String(e) }));
      console.log(`点击后 [+${(i + 1) * 5}s]`, JSON.stringify(st));
      if (st.err) break;
      if (st.cutsceneShown) { console.log('>>> 点掉过场漫画'); await page.click('#cutscene').catch(() => {}); }
      if (st.hudShown) { console.log('>>> HUD 已显示,游戏成功开始'); break; }
    }
  }

  console.log('\n=== 捕获的问题 ===');
  if (fails.length === 0) console.log('(无)');
  for (const f of fails.slice(0, 40)) console.log(f.join(' | '));
  await browser.close();
})().catch(e => { console.error('脚本错误:', e); process.exit(1); });
