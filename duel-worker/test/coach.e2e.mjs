// Подсказки новичку, в настоящем WebKit. Обучения «Как заниматься» больше нет — вместо него пульсирующие подсказки:
// после языка, факультета и курса пульсирует кнопка меню, в меню — файл; выбрал файл — меню закрылось, посмотрел
// вопрос — снова кнопка меню, а в меню категория: «Кейсы», потом «Правильный порядок» и так далее, пока он не откроет
// все типы вопросов. На компьютере меню и так на экране — пульсируют сразу строки в нём. Тем, кто заходил раньше,
// подсказки не показываются; «Подсказки» в настройках включают их снова.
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
const ORDER = ['caseStudy', 'sortable', 'text', 'dropdown', 'single', 'multiple']; // снизу списка вверх: сначала «Кейсы»
const LOOK = 2000; // столько даём посмотреть на вопрос, если человек ничего не нажал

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
const saved = p => p.evaluate(() => JSON.parse(localStorage.getItem('TestTrainer.web.v1') || '{}'));
// state is saved with a short delay: wait until it says what we expect (or give up after 3 s)
const savedSoon = (p, fn) => p.waitForFunction(f => { try { return new Function('s', 'return ' + f)(JSON.parse(localStorage.getItem('TestTrainer.web.v1') || '{}')); } catch (e) { return false; } }, fn, { timeout: 3000 }).then(() => true, () => false);
// a newcomer: language, faculty, year
async function newcomer(p, c = 3, check) {
  await p.locator('.sheet .fac-list > *').first().click();
  await p.locator('.sheet .fac-list > *').first().click();
  await p.waitForSelector('.sheet .yr-opt'); await p.waitForTimeout(400);
  if (check) await check();
  await p.locator(`.sheet .yr-opt[data-c="${c}"]`).click();
  await p.waitForSelector('#content .q', { timeout: 8000 });
}
const ring = (p, sel) => p.$eval(sel, el => getComputedStyle(el, '::before').animationName).catch(() => '');
const coachCount = p => p.evaluate(() => document.querySelectorAll('.coach').length);
const menuBtnPulses = p => p.$('#menuBtn.coach').then(Boolean);
const pulsingCat = p => p.evaluate(() => { const r = document.querySelector('#menuBody .mrow.coach[data-act="m-cat"]'); return r ? r.dataset.cat : ''; });
const inView = p => p.evaluate(() => {
  const r = document.querySelector('#menuBody .mrow.coach'), b = document.getElementById('menuBody').getBoundingClientRect(), x = r.getBoundingClientRect();
  return x.top >= b.top - 1 && x.bottom <= b.bottom + 1;
});
const drawerOpen = p => p.$eval('#drawer', d => d.classList.contains('open'));

try {
  console.log('1. Телефон: новичок');
  const p = await visit(PHONE);
  await newcomer(p, 1, async () => {
    const st = await p.evaluate(() => ({ q: !!document.querySelector('#content .q'), bar: document.querySelector('.topbar').textContent.replace(/\s+/g, ' ').trim() }));
    ok(!st.q && !/Топка|Вопрос №/.test(st.bar), 'пока выбирают курс, никакой файл не открыт');
  });
  ok(await savedSoon(p, "s.setId === 'bundle.1/biologiya'"), 'выбрал 1 курс — открылся первый файл его списка, «Биология»');
  await p.waitForSelector('#menuBtn.coach', { timeout: 4000 });
  await p.waitForTimeout(1200);
  ok(!(await p.$('.tour')), 'обучения «Как заниматься» больше нет — сразу пульсирует кнопка меню');
  ok(await ring(p, '#menuBtn') === 'coach-grow, coach-out', 'кольцо расходится от кнопки меню');
  ok(await coachCount(p) === 1, 'пульсирует только она');
  await p.waitForTimeout(400);
  const dim = await p.evaluate(() => {
    const v = document.querySelector('.coach-veil.on'), b = document.getElementById('menuBtn').getBoundingClientRect();
    if (!v) return null;
    const cs = getComputedStyle(v), vr = v.getBoundingClientRect();
    const q = document.querySelector('#content .q .choice, #content .q'), qr = q.getBoundingClientRect();
    return {
      opacity: +cs.opacity, full: vr.width >= innerWidth && vr.height >= innerHeight, events: cs.pointerEvents,
      center: [parseFloat(cs.getPropertyValue('--cx')), parseFloat(cs.getPropertyValue('--cy'))], btn: [b.left + b.width / 2, b.top + b.height / 2],
      hit: document.elementFromPoint(qr.left + 20, qr.top + qr.height / 2)?.closest('#content') != null
    };
  });
  ok(dim && dim.opacity === 1 && dim.full, 'пока мигает кнопка меню, экран затемнён');
  ok(dim && Math.abs(dim.center[0] - dim.btn[0]) <= 1 && Math.abs(dim.center[1] - dim.btn[1]) <= 1, 'у кнопки затемнение прозрачное, дальше от неё — темнее (центр круга на кнопке)');
  ok(dim && dim.events === 'none' && dim.hit, 'затемнение не мешает нажимать на вопрос');
  await shot(p, 'coach-1-menu');
  await p.click('#menuBtn');
  await p.waitForSelector('#menuBody .mrow.coach[data-act="m-set"]', { timeout: 4000 });
  await p.waitForTimeout(500);
  const row = await p.evaluate(() => {
    const r = document.querySelector('#menuBody .mrow.coach'), b = document.getElementById('menuBody').getBoundingClientRect(), x = r.getBoundingClientRect();
    return { name: r.textContent.trim(), on: r.classList.contains('on'), first: document.querySelector('#m-files [data-act="m-set"]') === r, off: Math.round((x.top + x.height / 2) - (b.top + b.height / 2)) };
  });
  ok(row.on && row.first && row.name === 'Биология', 'в меню пульсирует файл — первый в списке курса, «Биология»');
  ok(Math.abs(row.off) <= 3, 'меню само прокрутилось: файл посередине (смещение ' + row.off + ' px)');
  ok(!(await menuBtnPulses(p)), 'кнопка меню больше не пульсирует');
  ok(!(await p.$('.coach-veil.on')), 'меню открылось — его затемнение вместо нашего');
  await shot(p, 'coach-2-file');
  // какие категории есть в файле — в таком порядке они и должны звать
  const have = await p.$$eval('#menuBody [data-act="m-cat"]', rs => rs.map(r => r.dataset.cat));
  const start = (await saved(p)).category || 'multiple';
  const expect = ORDER.filter(c => have.includes(c) && c !== start);
  console.log('     категории в файле:', have.join(', '), '| открыта:', start, '| ждём по очереди:', expect.join(' → '));
  ok(expect[0] === 'caseStudy' && expect[1] === 'sortable', 'по очереди: сначала «Кейсы», потом «Правильный порядок»');

  await p.click('#menuBody .mrow.coach');
  await p.waitForTimeout(500);
  ok(!(await drawerOpen(p)), 'нажал на файл — меню закрылось, видно вопрос');
  ok(await coachCount(p) === 0, 'пока он смотрит на вопрос, ничего не пульсирует');
  await p.waitForTimeout(LOOK);
  ok(await menuBtnPulses(p), 'посмотрел — снова пульсирует кнопка меню');

  const order = [];
  for (let k = 0; k < expect.length; k++) {
    await p.click('#menuBtn');
    await p.waitForTimeout(500);
    const c = await pulsingCat(p);
    order.push(c);
    if (k === 0) {
      ok(c === 'caseStudy', 'в меню пульсирует категория «Кейсы»');
      ok(await inView(p), 'и она на экране');
      ok(!(await menuBtnPulses(p)) && await coachCount(p) === 1, 'пульсирует только она');
      await shot(p, 'coach-3-cases');
    }
    if (!c) break;
    await p.click(`#menuBody .mrow.coach[data-cat="${c}"]`);
    await p.waitForTimeout(500);
    if (k === 0) {
      ok(!(await drawerOpen(p)) && await savedSoon(p, "s.category === 'caseStudy'"), 'нажал — открылись кейсы, меню закрылось');
      ok(await coachCount(p) === 0, 'пока он смотрит кейс, ничего не пульсирует');
      await p.click('[data-act="reveal"]');
      await p.waitForTimeout(300);
      ok(await menuBtnPulses(p), '«Подглядеть» — посмотрел, кнопка меню снова пульсирует, не дожидаясь');
    } else if (k < expect.length - 1) {
      await p.click('[data-act="reveal"]');
      await p.waitForTimeout(300);
    }
  }
  console.log('     звали по очереди:', order.join(' → '));
  ok(JSON.stringify(order) === JSON.stringify(expect), 'категории звали по одной, в нужном порядке, все до одной');
  await p.waitForTimeout(LOOK + 300);
  ok(await coachCount(p) === 0 && await savedSoon(p, "s.coach === 'done'"), 'открыл последнюю — подсказки закончились');
  await p.reload(); await p.waitForSelector('#content .q'); await p.waitForTimeout(1200);
  ok(await coachCount(p) === 0, 'после перезагрузки их тоже нет');

  console.log('\n2. «Подсказки» в настройках включают их снова');
  await p.click('#menuBtn'); await p.waitForTimeout(400);
  await p.click('[data-act="m-settings"]'); await p.waitForTimeout(300);
  ok(await p.$eval('[data-act="m-tour"]', b => b.textContent.includes('Подсказки')), 'пункт называется «Подсказки»');
  await p.click('[data-act="m-tour"]');
  await p.waitForSelector('#menuBtn.coach', { timeout: 4000 });
  ok(!(await p.$('.tour')) && !(await drawerOpen(p)), 'меню закрылось, обучения нет, пульсирует кнопка меню');
  ok(await savedSoon(p, "s.coach === 'menu' && !s.coachSeen.length"), 'всё с начала: кнопка, файл, категории');
  await p.ctx.close();

  console.log('\n3. Кто уже заходил на сайт — без подсказок');
  const old = await visit(PHONE, { lang: 'ru', fac: 'lech', setId: 'bundle.3/topka', course: 3, tour: { intro: 1, main: 1 }, checks: 3, starred: {} });
  await old.waitForSelector('#content .q'); await old.waitForTimeout(1200);
  ok(await coachCount(old) === 0, 'кнопка меню не пульсирует');
  await old.click('#menuBtn'); await old.waitForTimeout(500);
  ok(await coachCount(old) === 0, 'и в меню ничего не пульсирует');
  await old.ctx.close();

  console.log('\n4. Компьютер: меню слева уже открыто — пульсируют строки в нём');
  const d = await visit(DESK);
  await newcomer(d);
  await d.waitForSelector('#menuBody .mrow.coach[data-act="m-set"]', { timeout: 4000 });
  ok(!(await d.$('#menuBtn.coach')), 'сразу пульсирует файл, кнопка меню — нет');
  await d.waitForTimeout(500); await shot(d, 'coach-4-desktop');
  await d.click('#menuBody .mrow.coach');
  await d.waitForTimeout(500);
  ok(await coachCount(d) === 0, 'нажал на файл — пока смотрит вопрос, ничего не пульсирует');
  await d.click('[data-act="reveal"]');
  await d.waitForSelector('#menuBody .mrow.coach[data-act="m-cat"]', { timeout: 3000 });
  ok(await pulsingCat(d) === 'caseStudy' && !(await d.$('#menuBtn.coach')), 'посмотрел — в меню слева пульсирует «Кейсы»');
  await d.click('#menuBody .mrow.coach');
  await d.waitForTimeout(400);
  ok(await coachCount(d) === 0, 'открыл кейсы — снова даём посмотреть');
  await d.click('[data-act="reveal"]');
  await d.waitForSelector('#menuBody .mrow.coach[data-act="m-cat"]', { timeout: 3000 });
  ok(await pulsingCat(d) === 'sortable', 'потом — «Правильный порядок»');
  await d.ctx.close();

  console.log('\n5. «Уменьшить движение»: кольцо не расходится, а мягко мигает на месте');
  const r = await visit(PHONE, null, { reducedMotion: 'reduce' });
  await newcomer(r);
  await r.waitForSelector('#menuBtn.coach', { timeout: 4000 });
  ok(await ring(r, '#menuBtn') === 'coach-fade', 'анимация — только прозрачность (coach-fade)');
  ok(!(await r.evaluate(() => [...window.__trMiss].length)), 'все строки переведены');
  await r.ctx.close();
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
