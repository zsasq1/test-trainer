// Подсказки новичку, в настоящем WebKit: после языка, факультета, курса и обучения пульсирует кнопка меню,
// в меню — файл с вопросами; выбрал файл — подсказки больше не появляются. На компьютере меню и так на экране —
// сразу пульсирует файл. Тем, кто заходил раньше, подсказки не показываются; «Обучение» включает их снова.
// Запуск (сначала python3 собрать.py): NODE_PATH=<playwright-core> npm run test:coach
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
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const DESK = { viewport: { width: 1280, height: 820 } };

const srv = await serveStatic(ROOT, 8871);
const browser = await pw.webkit.launch(fs.existsSync(WEBKIT) ? { executablePath: WEBKIT } : {});
async function visit(opt, stored, extra = {}) {
  const ctx = await browser.newContext({ ...opt, ...extra });
  await ctx.route(u => !u.href.startsWith(srv.url), r => r.fulfill({ status: 404, body: '' }));
  await ctx.addInitScript(st => { window.__trMiss = new Set(); if (st && !sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('TestTrainer.web.v1', st); } }, stored ? JSON.stringify(stored) : null);
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  await p.goto(srv.url + 'index.html');
  p.ctx = ctx;
  return p;
}
// a newcomer: language, faculty, year — then the tour offers itself
const openFile = p => p.evaluate(() => JSON.parse(localStorage.getItem('TestTrainer.web.v1') || '{}').setId || '');
async function newcomer(p, c = 3, check) {
  await p.locator('.sheet .fac-list > *').first().click();
  await p.locator('.sheet .fac-list > *').first().click();
  await p.waitForSelector('.sheet .yr-opt'); await p.waitForTimeout(400);
  if (check) await check();
  await p.locator(`.sheet .yr-opt[data-c="${c}"]`).click();
  await p.waitForSelector('.tour.on', { timeout: 8000 });
}
const ring = (p, sel) => p.$eval(sel, el => getComputedStyle(el, '::before').animationName).catch(() => '');
const coachCount = p => p.evaluate(() => document.querySelectorAll('.coach').length);

try {
  console.log('1. Телефон: новичок');
  const p = await visit(PHONE);
  await newcomer(p, 1, async () => {
    const st = await p.evaluate(() => ({ q: !!document.querySelector('#content .q'), bar: document.querySelector('.topbar').textContent.replace(/\s+/g, ' ').trim() }));
    ok(!st.q && !/Топка|Вопрос №/.test(st.bar), 'пока выбирают курс, никакой файл не открыт (раньше под окном была «Топка»)');
  });
  ok(await openFile(p) === 'bundle.1/biologiya', 'выбрал 1 курс — открылся первый файл его списка, «Биология»');
  ok(await coachCount(p) === 0, 'пока идёт обучение — ничего не пульсирует');
  await p.click('.tour [data-tour="back"]');
  await p.waitForSelector('#menuBtn.coach', { timeout: 4000 });
  ok(await ring(p, '#menuBtn') === 'coach-grow, coach-out', 'после обучения пульсирует кнопка меню — кольцо расходится от неё');
  ok(await coachCount(p) === 1, 'пульсирует только она');
  await p.waitForTimeout(500); await shot(p, 'coach-1-menu');
  await p.click('#menuBtn');
  await p.waitForSelector('#menuBody .mrow.coach[data-act="m-set"]', { timeout: 4000 });
  await p.waitForTimeout(500);
  const row = await p.evaluate(() => {
    const r = document.querySelector('#menuBody .mrow.coach'), b = document.getElementById('menuBody').getBoundingClientRect(), x = r.getBoundingClientRect();
    const first = document.querySelector('#m-files [data-act="m-set"]');
    return { name: r.textContent.trim(), on: r.classList.contains('on'), first: first === r, off: Math.round((x.top + x.height / 2) - (b.top + b.height / 2)), menu: document.getElementById('menuBtn').classList.contains('coach') };
  });
  console.log('    ', JSON.stringify(row));
  ok(row.on && row.first && row.name === 'Биология', 'в меню пульсирует файл — первый в списке курса и открытый сейчас, «Биология»');
  ok(Math.abs(row.off) <= 3, 'меню само прокрутилось так, что этот файл ровно посередине (смещение ' + row.off + ' px)');
  ok(!row.menu, 'кнопка меню больше не пульсирует');
  ok(await ring(p, '#menuBody .mrow.coach') === 'coach-grow, coach-out', 'у файла то же расходящееся кольцо');
  await shot(p, 'coach-2-file');
  await p.click('#closeBtn');
  await p.waitForTimeout(400);
  ok(await coachCount(p) === 0, 'закрыл меню, не выбрав файл, — кнопка меню уже не пульсирует (её нашли)');
  await p.click('#menuBtn');
  await p.waitForSelector('#menuBody .mrow.coach', { timeout: 4000 });
  ok(true, 'открыл меню снова — файл всё ещё зовёт');
  await p.waitForTimeout(400);
  ok(await p.evaluate(() => { const b = document.getElementById('menuBody').getBoundingClientRect(), x = document.querySelector('#menuBody .mrow.coach').getBoundingClientRect(); return Math.abs((x.top + x.height / 2) - (b.top + b.height / 2)) <= 3; }), 'и снова посередине');
  await p.click('#menuBody .mrow.coach');
  await p.waitForTimeout(600);
  ok(await coachCount(p) === 0, 'нажал на файл — подсказки закончились');
  await p.reload(); await p.waitForSelector('#content .q'); await p.waitForTimeout(1200);
  ok(await coachCount(p) === 0, 'после перезагрузки их тоже нет');

  console.log('\n2. «Обучение» в настройках включает подсказки снова');
  await p.click('#menuBtn'); await p.waitForTimeout(400);
  await p.click('[data-act="m-settings"]'); await p.waitForTimeout(300);
  await p.click('[data-act="m-tour"]');
  await p.waitForSelector('.tour.on', { timeout: 4000 });
  await p.click('.tour [data-tour="back"]');
  await p.waitForSelector('#menuBtn.coach', { timeout: 4000 });
  ok(true, 'после обучения снова пульсирует кнопка меню');
  await p.ctx.close();

  console.log('\n3. Кто уже заходил на сайт — без подсказок');
  const old = await visit(PHONE, { lang: 'ru', fac: 'lech', setId: 'bundle.3/topka', course: 3, tour: { intro: 1, main: 1 }, checks: 3, starred: {} });
  await old.waitForSelector('#content .q'); await old.waitForTimeout(1200);
  ok(await coachCount(old) === 0, 'кнопка меню не пульсирует');
  await old.click('#menuBtn'); await old.waitForTimeout(500);
  ok(await coachCount(old) === 0, 'и в меню ничего не пульсирует');
  await old.ctx.close();

  console.log('\n4. Компьютер: меню слева уже открыто — сразу пульсирует файл');
  const d = await visit(DESK);
  await newcomer(d);
  await d.click('.tour [data-tour="back"]');
  await d.waitForSelector('#menuBody .mrow.coach[data-act="m-set"]', { timeout: 4000 });
  ok(!(await d.$('#menuBtn.coach')), 'кнопка меню спрятана и не пульсирует — меню и так на экране');
  await d.waitForTimeout(500); await shot(d, 'coach-3-desktop');
  await d.click('#menuBody .mrow.coach');
  await d.waitForTimeout(500);
  ok(await coachCount(d) === 0, 'нажал на файл — подсказки закончились');
  await d.ctx.close();

  console.log('\n5. «Уменьшить движение»: кольцо не расходится, а мягко мигает на месте');
  const r = await visit(PHONE, null, { reducedMotion: 'reduce' });
  await newcomer(r);
  await r.click('.tour [data-tour="back"]');
  await r.waitForSelector('#menuBtn.coach', { timeout: 4000 });
  ok(await ring(r, '#menuBtn') === 'coach-fade', 'анимация — только прозрачность (coach-fade)');
  ok(!(await r.evaluate(() => [...window.__trMiss].length)), 'все строки переведены');
  await r.ctx.close();
  ok(!errors.length, 'ошибок JavaScript нет' + (errors.length ? ': ' + JSON.stringify(errors) : ''));
} catch (e) {
  failed++; console.log('  ✗ ' + (e && e.stack || e));
} finally {
  await browser.close(); await srv.close();
}
console.log(`\n${passed} прошло, ${failed} не прошло`);
process.exit(failed ? 1 : 0);
