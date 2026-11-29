// Плашка «Установите тренажёр», в настоящем WebKit: на iPhone — шаги «Поделиться → На экран „Домой“» (из Telegram —
// сначала «Открыть в Safari»), на Android и компьютере — окно установки самого браузера (beforeinstallprompt).
// Не появляется в установленном приложении, поверх подсказок новичку, в меню; «Не сейчас» — вернётся через 3 дня.
// Запуск (сначала python3 собрать.py): NODE_PATH=<playwright-core> npm run test:install
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from './gh-mock.mjs';
const require = createRequire(import.meta.url);
const pw = require('playwright-core');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const WEBKIT = process.env.PW_WEBKIT || path.join(process.env.HOME, 'Library/Caches/ms-playwright/webkit-2391/pw_run.sh');
const SHOTS = process.env.SHOTS || '';
let passed = 0, failed = 0;
const ok = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.log('  ✗ ' + m); } return c; };
const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, n + '.png') }); };
const errors = [];
const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/138.0.7204.156 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36'
};
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const DESK = { viewport: { width: 1280, height: 820 } };
const OLD = { lang: 'ru', fac: 'lech', setId: 'bundle.3/topka', course: 3, tour: { intro: 1, main: 1 }, checks: 3, starred: {} }; // заходил раньше
const WAIT = 5000 + 1500; // плашка ждёт 5 секунд спокойного экрана

const srv = await serveStatic(ROOT, 8875);
const browser = await pw.webkit.launch(fs.existsSync(WEBKIT) ? { executablePath: WEBKIT } : {});
// pre — что подложить до загрузки страницы: { standalone, telegram, android }
async function visit(opt, ua, stored, pre = {}) {
  const ctx = await browser.newContext({ ...opt, userAgent: ua });
  await ctx.route(u => !u.href.startsWith(srv.url), r => r.fulfill({ status: 404, body: '' }));
  await ctx.addInitScript(([st, pre]) => {
    window.__trMiss = new Set();
    if (st && !sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('TestTrainer.web.v1', st); }
    if (pre.standalone) Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true });
    if (pre.telegram) window.TelegramWebviewProxy = { postEvent() {} };
    if (pre.android) Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'Linux armv8l' });
  }, [stored ? JSON.stringify(stored) : null, pre]);
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  await p.goto(srv.url + 'index.html');
  await p.waitForSelector('#content .q', { timeout: 10000 }).catch(() => {});
  p.ctx = ctx;
  return p;
}
const card = p => p.$('.inst.show');
const store = p => p.evaluate(() => { try { return JSON.parse(localStorage.getItem('TestTrainer.install')) || {}; } catch (e) { return {}; } });
// Chrome предлагает установку событием beforeinstallprompt: подменяем его, как это сделал бы браузер
const offer = (p, outcome = 'accepted') => p.evaluate(o => {
  const e = new Event('beforeinstallprompt', { cancelable: true });
  e.prompt = () => { window.__prompted = (window.__prompted || 0) + 1; return Promise.resolve(); };
  e.userChoice = Promise.resolve({ outcome: o });
  window.dispatchEvent(e);
}, outcome);
const DAY = 864e5;

try {
  console.log('1. iPhone, Safari');
  const p = await visit(PHONE, UA.iphone, OLD);
  await p.waitForTimeout(3000);
  ok(!(await card(p)), 'сразу не выскакивает — ждёт, пока экран успокоится');
  await p.waitForSelector('.inst.show', { timeout: WAIT });
  const c = await p.evaluate(() => {
    const el = document.querySelector('.inst'), r = el.getBoundingClientRect(), bar = document.getElementById('bottombar').getBoundingClientRect();
    return { h: Math.round(r.height), text: el.textContent, above: r.bottom <= bar.top + 1, inside: r.left >= 0 && r.right <= innerWidth, lift: getComputedStyle(document.documentElement).getPropertyValue('--inst-lift') };
  });
  ok(/Установите тренажёр/.test(c.text) && /На весь экран и без интернета/.test(c.text) && /Установить/.test(c.text), 'плашка: «Установите тренажёр», «На весь экран и без интернета», кнопка «Установить»');
  ok(c.above && c.inside, 'над кнопками внизу, в пределах экрана');
  ok(c.h <= 120, 'невысокая: ' + c.h + ' px');
  ok(parseInt(c.lift) > 40, 'всплывающие сообщения поднимаются над ней (--inst-lift ' + c.lift.trim() + ')');
  await p.waitForTimeout(400); await shot(p, 'install-1-iphone');
  await p.click('.inst [data-inst="go"]');
  await p.waitForSelector('.sheet .inst-steps');
  const steps = await p.$$eval('.sheet .inst-steps li', ls => ls.map(l => ({ t: l.textContent.trim(), icon: !!l.querySelector('.inst-k svg') })));
  console.log('     ' + steps.map(s => s.t.slice(0, 60)).join(' | '));
  ok(steps.length === 3 && /Поделиться/.test(steps[0].t) && /внизу экрана/.test(steps[0].t) && steps[0].icon, '«Установить» → шаг 1: «Поделиться» внизу экрана, с её значком');
  ok(/На экран „Домой“/.test(steps[1].t) && steps[1].icon && /Добавить/.test(steps[2].t), 'шаг 2: «На экран „Домой“», шаг 3: «Добавить»');
  ok(!(await card(p)), 'плашка ушла');
  await p.waitForTimeout(300); await shot(p, 'install-2-steps');
  await p.click('.sheet [data-s="close"]');
  const st = await store(p);
  ok(st.until > Date.now() + 2.5 * DAY && st.until < Date.now() + 3.5 * DAY, 'открыл шаги — плашка отдыхает 3 дня');
  await p.reload(); await p.waitForSelector('#content .q'); await p.waitForTimeout(WAIT);
  ok(!(await card(p)), 'после перезагрузки не появляется');
  await p.click('#menuBtn'); await p.waitForTimeout(400);
  await p.click('[data-act="m-settings"]'); await p.waitForTimeout(300);
  ok(await p.$('[data-act="m-install"]').then(Boolean), 'в настройках есть «Установить приложение»');
  await p.click('[data-act="m-install"]');
  await p.waitForSelector('.sheet .inst-steps', { timeout: 3000 });
  ok(true, '…и открывает те же шаги');
  await p.ctx.close();

  console.log('\n2. «Не сейчас» и меню');
  const n = await visit(PHONE, UA.iphone, OLD);
  await n.waitForSelector('.inst.show', { timeout: WAIT });
  await n.click('#menuBtn'); await n.waitForTimeout(500);
  ok(!(await card(n)), 'открыл меню — плашка уступила место');
  await n.click('#closeBtn');
  await n.waitForSelector('.inst.show', { timeout: WAIT });
  ok(true, 'закрыл меню — вернулась');
  await n.click('.inst [data-inst="x"]'); await n.waitForTimeout(400);
  const s2 = await store(n);
  ok(!(await card(n)) && s2.n === 1 && s2.until > Date.now() + 2.5 * DAY, '× «Не сейчас» — скрыта на 3 дня');
  await n.evaluate(() => { const v = JSON.parse(localStorage.getItem('TestTrainer.install')); v.until = Date.now() - 1; localStorage.setItem('TestTrainer.install', JSON.stringify(v)); });
  await n.reload(); await n.waitForSelector('.inst.show', { timeout: WAIT + 3000 });
  await n.click('.inst [data-inst="x"]'); await n.waitForTimeout(300);
  const s3 = await store(n);
  ok(s3.n === 2 && s3.until > Date.now() + 6.5 * DAY, 'через 3 дня снова; закрыл второй раз — на неделю');
  await n.ctx.close();

  console.log('\n3. iPhone: уже установлено, из Telegram, Chrome');
  const inst = await visit(PHONE, UA.iphone, OLD, { standalone: true });
  await inst.waitForTimeout(WAIT);
  ok(!(await card(inst)), 'в установленном приложении плашки нет');
  await inst.click('#menuBtn'); await inst.waitForTimeout(400); await inst.click('[data-act="m-settings"]'); await inst.waitForTimeout(300);
  ok(!(await inst.$('[data-act="m-install"]')), 'и в настройках нет «Установить приложение»');
  await inst.ctx.close();
  const tg = await visit(PHONE, UA.iphone, OLD, { telegram: true });
  await tg.waitForSelector('.inst.show', { timeout: WAIT });
  await tg.click('.inst [data-inst="go"]'); await tg.waitForSelector('.sheet .inst-steps');
  const tgs = await tg.$$eval('.sheet .inst-steps li', ls => ls.map(l => l.textContent.trim()));
  ok(tgs.length === 4 && /откройте сайт в Safari/.test(tgs[0]), 'из Telegram: сначала «Открыть в Safari», потом те же три шага');
  await tg.ctx.close();
  const cr = await visit(PHONE, UA.iphoneChrome, OLD);
  await cr.waitForSelector('.inst.show', { timeout: WAIT });
  await cr.click('.inst [data-inst="go"]'); await cr.waitForSelector('.sheet .inst-steps');
  ok(/в адресной строке/.test(await cr.$eval('.sheet .inst-steps li', l => l.textContent)), 'Chrome на iPhone: «Поделиться» в адресной строке');
  await cr.ctx.close();

  console.log('\n4. Новичок: пока идут подсказки — плашки нет');
  const nw = await visit(PHONE, UA.iphone, null);
  await nw.locator('.sheet .fac-list > *').first().click();
  await nw.locator('.sheet .fac-list > *').first().click();
  await nw.locator('.sheet .yr-opt[data-c="1"]').click();
  await nw.waitForSelector('#menuBtn.coach', { timeout: 6000 });
  await nw.waitForTimeout(WAIT);
  ok(!(await card(nw)), 'мигает кнопка меню — плашка не мешает');
  await nw.ctx.close();

  console.log('\n5. Android, Chrome: окно установки самого браузера');
  const a = await visit(PHONE, UA.android, OLD, { android: true });
  await offer(a, 'accepted');
  await a.waitForSelector('.inst.show', { timeout: WAIT });
  ok(/На весь экран/.test(await a.$eval('.inst', e => e.textContent)), 'плашка появилась');
  await a.waitForTimeout(400); await shot(a, 'install-3-android');
  await a.click('.inst [data-inst="go"]'); await a.waitForTimeout(500);
  ok(await a.evaluate(() => window.__prompted) === 1 && !(await a.$('.sheet')), '«Установить» — сразу окно Chrome, без инструкций');
  ok((await store(a)).done === true && !(await card(a)), 'установил — плашка больше не нужна');
  await a.reload(); await a.waitForSelector('#content .q'); await offer(a); await a.waitForTimeout(WAIT);
  ok(!(await card(a)), 'после перезагрузки её нет');
  await a.ctx.close();
  const a2 = await visit(PHONE, UA.android, OLD, { android: true });
  await offer(a2, 'dismissed');
  await a2.waitForSelector('.inst.show', { timeout: WAIT });
  await a2.click('.inst [data-inst="go"]'); await a2.waitForTimeout(500);
  const s4 = await store(a2);
  ok(!s4.done && s4.n === 1, 'отказался в окне Chrome — как «Не сейчас»');
  await a2.ctx.close();

  console.log('\n6. Компьютер');
  const d = await visit(DESK, UA.macChrome, OLD);
  await d.waitForTimeout(WAIT);
  ok(!(await card(d)), 'Chrome ещё не предложил установку — плашки нет');
  await offer(d);
  await d.waitForSelector('.inst.show', { timeout: WAIT });
  ok(/Своё окно/.test(await d.$eval('.inst', e => e.textContent)), 'предложил — плашка «Своё окно, работает без интернета»');
  await d.waitForTimeout(400); await shot(d, 'install-4-desktop');
  await d.ctx.close();

  console.log('\n7. По-арабски');
  const ar = await visit(PHONE, UA.iphone, { ...OLD, lang: 'ar' });
  await ar.waitForSelector('.inst.show', { timeout: WAIT });
  await ar.click('.inst [data-inst="go"]'); await ar.waitForSelector('.sheet .inst-steps');
  ok(!(await ar.evaluate(() => [...window.__trMiss].length)), 'все строки переведены' + (await ar.evaluate(() => [...window.__trMiss].join(' | '))));
  await ar.waitForTimeout(300); await shot(ar, 'install-5-ar');
  await ar.ctx.close();
  ok(!errors.length, 'ошибок JavaScript нет' + (errors.length ? ': ' + JSON.stringify(errors) : ''));
} catch (e) {
  failed++;
  console.log('  ✗ ' + (e && e.stack || e));
} finally {
  await browser.close();
  await srv.close();
}
console.log(`\n${passed} прошло, ${failed} не прошло`);
process.exit(failed ? 1 : 0);
