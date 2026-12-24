/**
 * Plays the built game in a real browser, on desktop and phone sizes.
 *   npm run build && npm run e2e
 * Set CHROMIUM to a browser binary if Playwright's own is not installed.
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { preview } from 'vite';

const shots = new URL('./shots/', import.meta.url).pathname;
mkdirSync(shots, { recursive: true });
const server = await preview({ preview: { port: 4179 }, logLevel: 'error' });
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const problems = [];
let failed = 0;

const square = (name) => {
  const [, f, r, z, w] = /^([a-h])([1-8]) \[Z([1-3]) W([1-3])\]$/.exec(name);
  return 'abcdefgh'.indexOf(f) + 8 * (r - 1) + 64 * (z - 1) + 192 * (w - 1);
};

/** Wraps one page with moves in game terms. */
async function open(size, { save, motion = 'reduce', ...options } = {}) {
  const context = await browser.newContext({ viewport: size, reducedMotion: motion, deviceScaleFactor: 1, ...options });
  if (save) await context.addInitScript((data) => { if (!localStorage.length) for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v); }, save);
  const page = await context.newPage();
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/GPU stall|swiftshader|software/i.test(m.text()) && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(String(e)));
  await page.goto(url);
  await page.waitForFunction(() => window.fourthRank);
  await page.waitForTimeout(500);
  const at = (name) =>
    page.evaluate((s) => {
      const { view } = window.fourthRank;
      const p = view.project(view.layout.square(s));
      const r = document.getElementById('field').getBoundingClientRect();
      return { x: p.x + r.left, y: p.y + r.top };
    }, square(name));
  const text = (id) => page.locator(`#${id}`).innerText();
  return {
    page, at, text,
    async click(name) { const p = await at(name); await page.mouse.click(p.x, p.y); await page.waitForTimeout(120); },
    async tap(name) { const p = await at(name); await page.touchscreen.tap(p.x, p.y); await page.waitForTimeout(250); },
    async drag(a, b) {
      const p = await at(a), q = await at(b);
      await page.mouse.move(p.x, p.y); await page.mouse.down();
      await page.mouse.move((p.x + q.x) / 2, (p.y + q.y) / 2, { steps: 4 }); await page.mouse.move(q.x, q.y, { steps: 4 });
      await page.mouse.up(); await page.waitForTimeout(150);
    },
    press: async (...keys) => { for (const k of keys) await page.keyboard.press(k); await page.waitForTimeout(120); },
    do: async (name) => { await page.click(`[data-do="${name}"]`); await page.waitForTimeout(150); },
    plies: () => page.evaluate(() => window.fourthRank.match.plies.length),
    piece: (name) => page.evaluate((s) => window.fourthRank.shown.board[s] & 15, square(name)),
    shot: (name) => page.screenshot({ path: `${shots}${name}.png` }),
    done: () => context.close(),
  };
}

const DESKTOP = { width: 1366, height: 820 };
const SEEN = { 'fourth-rank.settings': JSON.stringify({ tutorialSeen: true, contrast: 35, reducedMotion: null }) };
const mv = (a, b, p = 0) => square(a) | (square(b) << 10) | (p << 20);
const saved = (moves, extra = {}) => ({
  ...SEEN,
  'fourth-rank.current': '"t"',
  'fourth-rank.matches': JSON.stringify([{ version: 1, id: 't', createdAt: 1, updatedAt: 2, mode: 'local', human: 0, level: 'easy', practice: true, moves, ...extra }]),
});

const only = process.argv[2];
const queue = [];
const test = (name, run) => { if (!only || name.includes(only)) queue.push([name, run]); };
async function runNext() {
  const next = queue.shift();
  if (!next) return;
  const [name, run] = next;
  const t = Date.now();
  try {
    await run();
    console.log(`ok    ${name} (${Date.now() - t} ms)`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}\n${e.stack}`);
  }
  await runNext();
}

test('tutorial: all three puzzles, wrong answers and both blocks', async () => {
  const g = await open(DESKTOP);
  await g.shot('welcome');
  await g.page.getByRole('button', { name: 'Start the puzzles' }).click();
  await g.click('e4 [Z2 W2]');
  const p = await g.at('e4 [Z3 W2]');
  await g.page.mouse.move(p.x, p.y);
  assert.match(await g.text('tip'), /e4 \[Z3 W2\]\s+Z \+1/);
  await g.shot('puzzle1');
  await g.click('e5 [Z2 W2]');
  assert.match(await g.text('note'), /look one board to the right/);
  await g.click('e4 [Z2 W2]'); await g.click('e4 [Z3 W2]');
  assert.match(await g.text('note'), /Solved/);
  await g.page.getByRole('button', { name: 'Next puzzle' }).click();
  await g.page.waitForTimeout(300); await g.shot('puzzle2');
  await g.click('c3 [Z1 W2]'); await g.click('d3 [Z2 W2]');
  assert.match(await g.text('note'), /exactly halfway/);
  await g.drag('c3 [Z1 W2]', 'e3 [Z3 W2]');
  assert.match(await g.text('note'), /Solved/);
  await g.page.getByRole('button', { name: 'Next puzzle' }).click();
  for (const from of ['d2 [Z3 W2]', 'b7 [Z2 W2]']) {
    assert.match(await g.text('status'), /White is in check/);
    if (from[0] === 'd') { await g.page.waitForTimeout(300); await g.shot('puzzle3'); }
    await g.click(from); await g.click('b2 [Z2 W2]');
    assert.match(await g.text('note'), /Solved/);
    if (from[0] === 'd') await g.do('undo');
  }
  await g.page.getByRole('button', { name: 'Back to game' }).click();
  assert.match(await g.text('status'), /White to move/);
  await g.done();
});

test('play: select, badges, preview, illegal reasons, drag, undo, computer replies', async () => {
  const g = await open(DESKTOP, { save: SEEN });
  await g.click('d1 [Z2 W2]');
  const badges = await g.page.locator('.tag b').allInnerTexts();
  const total = badges.reduce((n, t) => n + Number(t), 0);
  assert.equal(total, await g.page.evaluate(() => new Set(window.fourthRank.moves.map((m) => m >> 10)).size));
  assert.ok(badges.length > 4);
  const p = await g.at('e2 [Z3 W3]');
  await g.page.mouse.move(p.x, p.y);
  assert.match(await g.text('tip'), /file \+1, rank \+1, Z \+1, W \+1/);
  await g.shot('queen');
  await g.click('d5 [Z2 W2]');
  assert.match(await g.text('toast'), /pawn on d2 \[Z2 W2\] blocks this queen/);
  await g.press('Escape');
  await g.drag('g1 [Z2 W2]', 'g3 [Z3 W2]');
  assert.equal(await g.piece('g3 [Z3 W2]'), 2);
  assert.match(await g.text('status'), /thinking/i);
  await g.page.waitForFunction(() => window.fourthRank.match.plies.length === 2, null, { timeout: 8000 });
  // The reply came from the Web Worker: the main-thread fallback would have discarded it.
  assert.ok(await g.page.evaluate(() => window.fourthRank.engine.worker instanceof Worker));
  await g.do('undo');
  assert.equal(await g.plies(), 0);
  // Undo while the computer is thinking cancels its search.
  await g.drag('g1 [Z2 W2]', 'g3 [Z3 W2]');
  await g.do('undo');
  await g.page.waitForTimeout(1500);
  assert.equal(await g.plies(), 0);
  await g.done();
});

test('hint, refresh, replay, saved matches', async () => {
  const g = await open(DESKTOP, { save: SEEN });
  await g.do('hint');
  await g.page.waitForSelector('#note.hint', { timeout: 9000 });
  console.log('      hint:', (await g.text('note')).replace(/\s+/g, ' '));
  await g.shot('hint');
  await g.drag('g1 [Z2 W2]', 'g3 [Z3 W2]');
  await g.page.waitForFunction(() => window.fourthRank.match.plies.length === 2, null, { timeout: 8000 });
  const key = await g.page.evaluate(() => window.fourthRank.shown.key());
  await g.page.reload();
  await g.page.waitForFunction(() => window.fourthRank);
  assert.equal(await g.page.evaluate(() => window.fourthRank.shown.key()), key);
  await g.do('first');
  assert.equal(await g.piece('g1 [Z2 W2]'), 2);
  await g.click('e2 [Z2 W2]');
  assert.match(await g.text('toast'), /earlier position/);
  await g.do('forward');
  assert.equal(await g.piece('g3 [Z3 W2]'), 2);
  await g.do('last');
  await g.do('new');
  await g.page.locator('#dlg-new .pick', { hasText: 'Friend' }).click();
  await g.shot('newgame');
  await g.page.getByRole('button', { name: 'Start game' }).click();
  await g.page.waitForTimeout(200);
  assert.match(await g.text('status'), /Two players/);
  await g.do('matches');
  await g.page.getByRole('button', { name: 'Open' }).first().click();
  assert.equal(await g.page.evaluate(() => window.fourthRank.shown.key()), key);
  await g.done();
});

test('playing Black: tables turn, grid stays, computer opens', async () => {
  const g = await open(DESKTOP, { save: SEEN });
  await g.do('new');
  await g.page.locator('#dlg-new .pick', { hasText: 'Hard' }).click();
  await g.page.locator('#dlg-new .pick', { hasText: 'Black' }).click();
  await g.page.getByRole('button', { name: 'Start game' }).click();
  await g.page.waitForTimeout(700);
  await g.shot('thinking');
  // Restarting mid-search must not let the old search play into the new game.
  await g.do('new');
  await g.page.locator('#dlg-new .pick', { hasText: 'Friend' }).click();
  await g.page.getByRole('button', { name: 'Start game' }).click();
  await g.page.waitForTimeout(6000);
  assert.equal(await g.plies(), 0);
  await g.do('new');
  await g.page.locator('#dlg-new .pick', { hasText: 'Computer' }).click();
  await g.page.getByRole('button', { name: 'Start game' }).click();
  await g.page.waitForFunction(() => window.fourthRank.match.plies.length === 1, null, { timeout: 9000 });
  const [e8, e1, right] = [await g.at('e8 [Z2 W2]'), await g.at('e1 [Z2 W2]'), await g.at('e4 [Z3 W2]')];
  assert.ok(e8.y > e1.y && right.x > e8.x);
  await g.shot('black');
  await g.done();
});

test('close view, keyboard play, resignation', async () => {
  const g = await open(DESKTOP, { save: saved([mv('e2 [Z2 W2]', 'e4 [Z2 W2]'), mv('d8 [Z2 W2]', 'e7 [Z3 W2]'), mv('a2 [Z2 W2]', 'a3 [Z2 W2]')]) });
  await g.click('e7 [Z3 W2]');
  await g.shot('selected');
  await g.press('Escape');
  await g.press('5');
  await g.page.waitForSelector('#mini:not([hidden])');
  await g.press('o');
  // Keyboard only: N cycles movable pieces, Enter selects.
  await g.press('n', 'Enter', 'n');
  assert.ok(await g.page.evaluate(() => window.fourthRank.selected >= 0 && window.fourthRank.cursor >= 0));
  await g.press('n', 'Enter');
  assert.equal(await g.plies(), 4);
  await g.do('resign'); await g.do('resign');
  assert.match(await g.text('status'), /Black wins/);
  await g.shot('over');
  await g.done();
});

test('attack path on demand, promotion choice', async () => {
  const go = [mv('g1 [Z2 W2]', 'g3 [Z3 W2]'), mv('e7 [Z2 W2]', 'e5 [Z2 W2]'), mv('d1 [Z2 W2]', 'd2 [Z3 W2]'), mv('e8 [Z2 W2]', 'e7 [Z2 W2]')];
  const g = await open(DESKTOP, { save: saved(go) });
  const check = await g.page.evaluate(() => {
    const pos = window.fourthRank.shown;
    const m = pos.legalMoves().find((x) => { pos.make(x); const c = pos.inCheck(); pos.unmake(); return c && (pos.board[x & 1023] & 7) === 5; });
    return m;
  });
  assert.ok(check, 'a queen check exists');
  await g.page.evaluate((m) => window.fourthRank.commit(m), check);
  assert.match(await g.text('status'), /Black is in check/);
  await g.do('attack');
  assert.ok(await g.page.evaluate(() => [...window.fourthRank.view.routes.keys()].some((k) => k.startsWith('attack'))));
  await g.page.waitForTimeout(200);
  await g.shot('attack');
  await g.press('5'); await g.page.waitForTimeout(200);
  assert.ok((await g.page.locator('#mini button.check').count()) >= 1);
  await g.done();

  // Promotion: edit the starting position so that a white pawn stands on b7.
  const h = await open(DESKTOP, { save: SEEN });
  await h.page.evaluate(([from, to]) => {
    const app = window.fourthRank;
    app.match.setup.mode = 'local';
    const pos = app.match.current;
    pos.take(to); // an open last rank for a white pawn on b7
    pos.take(from);
    pos.put(from, 1);
    app.view.setPosition(pos);
    app.refresh();
  }, [square('b7 [Z2 W2]'), square('b8 [Z2 W2]')]);
  await h.click('b7 [Z2 W2]'); await h.click('b8 [Z2 W2]');
  await h.shot('promotion');
  await h.page.getByRole('button', { name: 'Knight' }).click();
  await h.page.waitForTimeout(300);
  assert.equal(await h.piece('b8 [Z2 W2]'), 2);
  await h.done();
});

test('phone: badge enlarges a board and keeps the selection', async () => {
  const g = await open({ width: 390, height: 780 }, { save: SEEN, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await g.tap('d1 [Z2 W2]');
  assert.ok((await g.page.locator('.tag b').count()) > 4);
  await g.shot('phone-selected');
  await g.page.locator('.tag', { hasText: 'Z3 W2' }).tap();
  await g.page.waitForTimeout(400);
  assert.ok(await g.page.evaluate(() => window.fourthRank.selected >= 0 && window.fourthRank.focus === 5));
  await g.shot('phone-board');
  await g.tap('d2 [Z3 W2]');
  assert.equal(await g.plies(), 1);
  await g.page.waitForFunction(() => window.fourthRank.match.plies.length === 2, null, { timeout: 8000 });
  await g.page.getByRole('button', { name: 'All boards', exact: true }).tap();
  await g.do('moves');
  await g.shot('phone-moves');
  assert.ok(await g.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await g.done();
});

test('full motion: animated move between boards ends in the right place', async () => {
  const g = await open({ width: 900, height: 620 }, { save: SEEN, motion: 'no-preference' });
  await g.page.waitForTimeout(900);
  await g.click('d1 [Z2 W2]'); await g.click('e2 [Z3 W3]');
  await g.page.waitForTimeout(250);
  await g.shot('moving');
  await g.page.waitForFunction(() => window.fourthRank.match.plies.length === 2, null, { timeout: 15000 });
  await g.page.waitForFunction(() => window.fourthRank.view.tweens.size === 0, null, { timeout: 15000 });
  assert.equal(await g.piece('e2 [Z3 W3]'), 5);
  await g.done();
});

// Three at a time keeps software rendering from starving the timers.
await Promise.all([runNext(), runNext(), runNext()]);

await browser.close();
await server.close();
if (problems.length) console.log('Browser messages:\n' + [...new Set(problems)].join('\n'));
console.log(failed || problems.length ? `${failed} failed` : 'All browser checks passed');
process.exit(failed || problems.length ? 1 : 0);
