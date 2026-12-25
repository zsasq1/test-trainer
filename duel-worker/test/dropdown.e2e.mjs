// Задания на выпадающий список, в настоящем WebKit: ответы раскрываются прямо под ячейкой (или над ней, если снизу
// нет места), а не отдельным окном. Список целиком на экране, прокручивается вместе с вопросом, закрывается нажатием
// мимо; выбор не двигает страницу; с клавиатуры — стрелки, Enter, Esc. Дуэль с тем же списком — в e2e.test.mjs.
// Запуск (сначала python3 собрать.py): NODE_PATH=<playwright-core> npm run test:dropdown
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from './gh-mock.mjs';
import { WEBKIT } from './webkit.mjs';
const require = createRequire(import.meta.url);
const pw = require('playwright-core');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOTS = process.env.SHOTS || '';
let passed = 0, failed = 0;
const ok = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.log('  ✗ ' + m); } return c; };
const shot = async (p, n) => { if (SHOTS) { await p.waitForTimeout(250); await p.screenshot({ path: path.join(SHOTS, n + '.png') }); } };
const errors = [];
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const SMALL = { viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const DESK = { viewport: { width: 1280, height: 820 } };
const user = (setId, course, o = {}) => ({ lang: 'ru', fac: 'lech', setId, course, category: 'dropdown', coach: 'done', tour: { intro: 1, main: 1 }, checks: 3, starred: {}, ...o });
const TOPKA = user('bundle.3/topka', 3), PSY = user('bundle.5/psihiatriya-medicinskaya-psihologiya', 5), HYG = user('bundle.3/gigiena', 3);

const srv = await serveStatic(ROOT, 8877);
const browser = await pw.webkit.launch(WEBKIT ? { executablePath: WEBKIT } : {});
async function visit(opt, stored) {
  const ctx = await browser.newContext(opt);
  await ctx.route(u => !u.href.startsWith(srv.url), r => r.fulfill({ status: 404, body: '' }));
  await ctx.addInitScript(st => {
    window.__trMiss = new Set();
    localStorage.setItem('TestTrainer.install', '{"done":true}'); // без плашки установки
    if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('TestTrainer.web.v1', st); }
  }, JSON.stringify(stored));
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  await p.goto(srv.url + 'index.html');
  await p.waitForSelector('#content .dd-btn', { timeout: 10000 });
  await p.waitForTimeout(400);
  p.ctx = ctx;
  return p;
}
const cell = r => `#content .dd-btn[data-row="${r}"]`;
const cellText = (p, r) => p.$eval(cell(r) + '>span', e => e.textContent);
const opened = p => p.$$eval('.dd-list', l => l.length);
// где список: у края своей ячейки (а если он шире неё — у края всей строки, чтобы текст слева был виден) и на экране
const place = p => p.evaluate(() => {
  const el = document.querySelector('.dd-list'), c = el.parentElement.querySelector('.dd-btn').getBoundingClientRect(), r = el.getBoundingClientRect();
  const row = el.closest('tr').getBoundingClientRect(), b = r.width > c.width + 4 ? row : c;
  const s = document.getElementById('scroller').getBoundingClientRect(), up = el.classList.contains('up'), over = !!el.style.top;
  return {
    up, over, gap: Math.round(up ? b.top - r.bottom : r.top - b.bottom), wide: r.width >= c.width - 1, column: r.left >= el.closest('td').getBoundingClientRect().left - 2, left: r.width <= c.width + 4 || r.top >= row.bottom || r.bottom <= row.top,
    inside: r.top >= s.top - 1 && r.bottom <= s.bottom + 1 && r.left >= s.left - 1 && r.right <= s.right + 1,
    cut: el.scrollWidth > el.clientWidth + 1, scrolls: el.scrollHeight > el.clientHeight + 1, h: Math.round(r.height), n: el.querySelectorAll('.dd-opt:not(.none)').length
  };
});

try {
  console.log('1. Телефон: список под ячейкой');
  const p = await visit(PHONE, TOPKA);
  const rows = await p.$$eval('#content .dd-btn', b => b.length);
  ok(await cellText(p, 0) === 'выберите ответ' && await opened(p) === 0, 'вначале — «выберите ответ», списка нет');
  await p.tap(cell(0));
  await p.waitForSelector('.dd-list'); await p.waitForTimeout(250);
  let w = await place(p);
  console.log('     ' + JSON.stringify(w));
  ok(!(await p.$('.sheet-wrap')), 'отдельное окно на весь экран не открывается');
  ok(!w.up && w.gap >= 0 && w.gap <= 5 && w.wide, 'список — сразу под ячейкой, не уже неё');
  ok(w.left, 'текст слева в этой строке не закрыт');
  ok(w.inside && !w.cut && w.n >= 2, 'весь список на экране, варианты не обрезаны (' + w.n + ')');
  ok(await p.$eval(cell(0), b => b.getAttribute('aria-expanded')) === 'true', 'ячейка отмечена раскрытой');
  await shot(p, 'dd-1-open');
  // выбор: только меняется текст ячейки, вопрос не перерисовывается
  await p.evaluate(() => { document.querySelector('#content .prompt').__mark = 1; });
  const want = await p.$eval('.dd-list .dd-opt:nth-child(2)>span', e => e.textContent);
  await p.tap('.dd-list .dd-opt:nth-child(2)');
  await p.waitForTimeout(150);
  ok(await cellText(p, 0) === want && await opened(p) === 0, 'выбрал — ответ в ячейке, список закрылся');
  ok(await p.evaluate(() => document.querySelector('#content .prompt').__mark === 1), 'вопрос не перерисован — на iPhone ничего не прыгает');
  await p.tap(cell(0)); await p.waitForSelector('.dd-list');
  ok(await p.$eval('.dd-list [aria-selected="true"]>span', e => e.textContent) === want, 'открыл снова — выбранный отмечен');
  await shot(p, 'dd-2-chosen');
  await p.tap('.dd-list .dd-opt.none'); await p.waitForTimeout(150);
  ok(await cellText(p, 0) === 'выберите ответ', '«Не выбрано» — ячейка снова пустая');

  console.log('\n2. Закрытие');
  await p.tap(cell(0)); await p.waitForSelector('.dd-list'); await p.tap(cell(0)); await p.waitForTimeout(150);
  ok(await opened(p) === 0, 'второе нажатие на ячейку закрывает');
  await p.tap(cell(0)); await p.waitForSelector('.dd-list'); await p.touchscreen.tap(195, 70); await p.waitForTimeout(150);
  ok(await opened(p) === 0, 'нажатие мимо закрывает');
  await p.tap(cell(0)); await p.waitForSelector('.dd-list');
  await p.$eval(cell(rows - 1), b => b.click()); await p.waitForTimeout(150);
  ok(await opened(p) === 1 && await p.$eval(cell(rows - 1), b => b.getAttribute('aria-expanded')) === 'true', 'другая ячейка — открыт только её список');
  await p.tap('#nextBtn'); await p.waitForTimeout(300);
  ok(await opened(p) === 0, '«Далее» — список не остаётся на новом вопросе');
  await p.tap('#prevBtn'); await p.waitForTimeout(300);

  console.log('\n3. Проверить и ответить заново');
  for (let r = 0; r < rows; r++) { await p.tap(cell(r)); await p.waitForSelector('.dd-list'); await p.tap('.dd-list .dd-opt:nth-child(1)'); await p.waitForTimeout(80); }
  await p.tap('[data-act="check"]'); await p.waitForSelector('#content .verdict');
  ok(true, 'все ячейки заполнены — «Проверить» показывает итог');
  await p.tap(cell(0)); await p.waitForSelector('.dd-list'); await p.tap('.dd-list .dd-opt:nth-child(2)'); await p.waitForTimeout(200);
  ok(!(await p.$('#content .verdict')) && await opened(p) === 0, 'поменял ответ — итог убран, можно проверить снова');
  await p.ctx.close();

  // все вопросы файла, каждая ячейка: список целиком на видимой части вопроса
  async function sweep(q, name, column) { // column — левый столбец не закрыт ни в одной строке
    const total = await q.$eval('#counter', e => +(e.textContent.match(/из (\d+)/) || [])[1]);
    const bad = []; let ups = 0, inner = 0, lists = 0, tall = 0, overs = 0;
    for (let i = 0; i < total; i++) {
      const n = await q.$$eval('#content .dd-btn', b => b.length);
      // первый проход — пустые ячейки (в каждую ставим самый длинный ответ), второй — заполненные
      for (const pass of [1, 2]) for (let r = 0; r < n; r++) {
        await q.$eval(cell(r), b => { b.scrollIntoView({ block: 'nearest' }); b.click(); });
        await q.waitForTimeout(5);
        const x = await place(q); lists++;
        if (x.up) ups++; if (x.over) overs++; if (x.scrolls) inner++; tall = Math.max(tall, x.h);
        if (x.cut || !x.inside || (!x.over && (x.gap < 0 || x.gap > 5 || !x.left)) || (column && !x.column)) bad.push({ i: i + 1, r, pass, ...x });
        if (pass === 1) await q.$$eval('.dd-opt', o => o.reduce((a, b) => (b.textContent.length > a.textContent.length ? b : a)).click());
        else await q.$eval(cell(r), b => b.click());
      }
      await q.$eval('#nextBtn', b => { if (!b.disabled) b.click(); });
      await q.waitForTimeout(5);
    }
    console.log(`     ${name}: вопросов ${total}, списков ${lists}, вверх ${ups}, поверх ячейки ${overs}, с прокруткой внутри ${inner}, самый высокий ${tall} px`);
    if (bad.length) console.log('     ' + bad.slice(0, 5).map(b => JSON.stringify(b)).join('\n     '));
    ok(lists > 0 && !bad.length, `${name}: все списки целиком на экране, у своей ячейки, текст не обрезан${column ? ', левый столбец виден' : ''}` + (bad.length ? ` — кроме ${bad.length}` : ''));
    return { ups, overs };
  }
  console.log('\n4. Все вопросы на выпадающий список: место и размер');
  const run = async (opt, st, name, column) => { const q = await visit(opt, st), r = await sweep(q, name, column); await q.ctx.close(); return r; };
  const [u1, u2, u3] = await Promise.all([ // каждый — в своём окне, одновременно
    run(PHONE, TOPKA, '«Топка», телефон'),
    run(PHONE, PSY, '«Психиатрия» (ответы до 500 букв), телефон'),
    run(SMALL, TOPKA, '«Топка», маленький телефон 320×568'),
    run(DESK, PSY, '«Психиатрия», компьютер', true),
    run(DESK, HYG, '«Гигиена», компьютер', true)
  ]);
  ok(u1.ups + u2.ups + u3.ups > 0, 'снизу нет места — открывается вверх');
  ok(u2.overs > 0, 'ответ длиннее экрана — список поверх ячейки, а не за краем');

  console.log('\n5. Длинные ответы и прокрутка');
  const l = await visit(SMALL, PSY);
  for (let i = 0; i < 300; i++) { // вопрос с самыми длинными ответами
    if (await l.$eval('#content .prompt', e => /клиническую картину и тип энцефалита/.test(e.textContent))) break;
    await l.$eval('#nextBtn', b => b.click()); await l.waitForTimeout(5);
  }
  for (const r of [0, 1]) { await l.tap(cell(r)); await l.waitForSelector('.dd-list'); await l.tap('.dd-list .dd-opt:nth-child(1)'); await l.waitForTimeout(80); } // длинные ответы — вопрос выше экрана
  await l.$eval('#scroller', s => { s.scrollTop = 0; });
  await l.tap(cell(0)); await l.waitForSelector('.dd-list'); await shot(l, 'dd-3-long');
  const moved = await l.evaluate(() => {
    const s = document.getElementById('scroller'), el = document.querySelector('.dd-list'), b = el.parentElement.querySelector('.dd-btn');
    const d = () => Math.round(el.getBoundingClientRect().top - b.getBoundingClientRect().top), x = d(), t = s.scrollTop;
    s.scrollTop = t + 60;
    return { same: x === d(), by: s.scrollTop - t, open: el.isConnected };
  });
  ok(moved.by > 20 && moved.same && moved.open, 'вопрос прокручивается вместе со списком (сдвиг ' + moved.by + ' px)');
  await l.ctx.close();

  console.log('\n6. Компьютер: клавиатура');
  const d = await visit(DESK, TOPKA);
  const num = () => d.$eval('#counter', e => e.textContent);
  const n0 = await num();
  await d.focus(cell(0)); await d.keyboard.press('Enter'); await d.waitForSelector('.dd-list'); await d.waitForTimeout(250);
  w = await place(d);
  ok(w.inside && w.gap <= 5, 'Enter на ячейке — список под ней');
  await d.keyboard.press('ArrowDown'); await shot(d, 'dd-4-desktop');
  const f = await d.evaluate(() => [...document.querySelectorAll('.dd-opt')].indexOf(document.activeElement));
  ok(f === 1, '↓ — следующий вариант');
  await d.keyboard.press('ArrowRight'); await d.keyboard.press('ArrowLeft');
  ok(await num() === n0 && await opened(d) === 1, '← → не листают вопросы, пока список открыт');
  const v = await d.evaluate(() => document.activeElement.textContent);
  await d.keyboard.press('Enter'); await d.waitForTimeout(100);
  ok(await cellText(d, 0) === v && await opened(d) === 0, 'Enter — вариант выбран');
  ok(await d.evaluate(() => document.activeElement.matches('.dd-btn[data-row="0"]')), 'фокус вернулся на ячейку');
  await d.keyboard.press('Enter'); await d.waitForSelector('.dd-list'); await d.keyboard.press('Escape'); await d.waitForTimeout(100);
  ok(await opened(d) === 0 && await cellText(d, 0) === v, 'Esc — закрыт, ответ прежний');
  await d.click(cell(1)); await d.waitForSelector('.dd-list');
  ok(await d.evaluate(() => document.activeElement.matches('.dd-list') && !document.querySelector('.dd-opt:focus-visible')), 'открыл мышью — ни один вариант не обведён рамкой');
  await d.keyboard.press('ArrowDown');
  ok(await d.evaluate(() => [...document.querySelectorAll('.dd-opt')].indexOf(document.activeElement)) === 0, '…а ↓ сразу встаёт на первый');
  await d.mouse.click(700, 700); await d.waitForTimeout(100);
  ok(await opened(d) === 0, 'щелчок мимо закрывает');
  await d.ctx.close();
  const g = await visit(DESK, HYG);
  for (let i = 0; i < 300; i++) { // вопрос с длинными ответами: список — по ширине ячейки
    if (await g.$eval('#content .prompt', e => /расфасованной воды/.test(e.textContent))) break;
    await g.$eval('#nextBtn', b => b.click()); await g.waitForTimeout(5);
  }
  await g.click(cell(0)); await g.waitForSelector('.dd-list'); await shot(g, 'dd-6-desktop-long');
  await g.ctx.close();

  console.log('\n7. По-арабски, тёмная тема');
  const ar = await visit({ ...PHONE, colorScheme: 'dark' }, { ...TOPKA, lang: 'ar' });
  await ar.tap(cell(0)); await ar.waitForSelector('.dd-list'); await ar.waitForTimeout(250);
  w = await place(ar);
  ok(w.inside && w.gap <= 5 && !w.cut, 'список на месте');
  await ar.tap('.dd-list .dd-opt:nth-child(1)'); await ar.tap(cell(0)); await ar.waitForSelector('.dd-list'); await shot(ar, 'dd-5-ar-dark');
  ok(!(await ar.evaluate(() => [...window.__trMiss].length)), 'все строки переведены');
  await ar.ctx.close();
  ok(!errors.length, 'ошибок JavaScript нет' + (errors.length ? ': ' + JSON.stringify(errors.slice(0, 5)) : ''));
} catch (e) {
  failed++;
  console.log('  ✗ ' + (e && e.stack || e));
} finally {
  await browser.close();
  await srv.close();
}
console.log(`\n${passed} прошло, ${failed} не прошло`);
process.exit(failed ? 1 : 0);
