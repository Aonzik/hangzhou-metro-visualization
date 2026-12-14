import { test, expect, type Page } from '@playwright/test';
import { gcj02ToWgs84, mercator } from '../../src/math';
import type { Station } from '../../src/types';

test.use({ viewport: { width: 1440, height: 900 } });
const map = (page: Page) => page.getByTestId('map');
const control = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function pose(page: Page) {
  return map(page).evaluate((n) => ({
    cx: Number(n.getAttribute('data-center-x')),
    cy: Number(n.getAttribute('data-center-y')),
    z: Number(n.getAttribute('data-zoom')),
  }));
}
async function settled(page: Page) {
  await expect(map(page)).toHaveAttribute('data-ready', 'true');
  await expect(map(page)).toHaveAttribute('data-animating', 'false');
}
async function index(page: Page, node: number) {
  await page.getByRole('searchbox', { name: '搜索站名或编号' }).fill(String(node));
  return page.locator(`.station-row[data-node="${node}"]`);
}
async function atStation(page: Page, node: number) {
  await expect(control(page, '空间工作台')).toHaveAttribute('aria-current', 'page');
  await settled(page);
  await expect(page.locator('.detail-title .micro')).toHaveText(`#${node}`);
  const { nodes: stations }: { nodes: Station[] } = await (
    await page.request.get('/data/stations.json')
  ).json();
  const station = stations[node];
  const [cx, cy] = mercator(...gcj02ToWgs84(station.longitude_gcj02, station.latitude_gcj02));
  const end = await pose(page);
  expect(end.cx).toBeCloseTo(cx, 10);
  expect(end.cy).toBeCloseTo(cy, 10);
  expect(end.z).toBe(13);
}

test('workspace quadrant uses a tall plot with notes and vertical group switches beside it', async ({
  page,
}) => {
  await page.goto('/');
  await settled(page);
  const svg = await page.locator('.quadrant-panel svg').boundingBox();
  const sidebar = await page.locator('.quadrant-sidebar').boundingBox();
  expect(svg!.width).toBeGreaterThanOrEqual(250);
  expect(svg!.width).toBeLessThanOrEqual(270);
  expect(svg!.height).toBeGreaterThanOrEqual(180);
  expect(sidebar!.width).toBe(100);
  expect(svg!.x + svg!.width).toBeLessThanOrEqual(sidebar!.x);
  await expect(page.locator('.quadrant-stage .quadrant > .micro')).toHaveCount(0);
  await expect(page.locator('.quadrant-sidebar')).toContainText('零值与缺测不入象限');
  const buttons = page.locator('.quadrant-sidebar button');
  for (let i = 0; i < 3; i++) {
    const b = await buttons.nth(i).boundingBox();
    expect(b!.x).toBe(sidebar!.x);
    if (i) {
      const previous = await buttons.nth(i - 1).boundingBox();
      expect(b!.y).toBeGreaterThan(previous!.y + previous!.height);
    }
    await buttons.nth(i).click();
    await expect(page.locator('.plate-label')).toHaveText((await buttons.nth(i).textContent())!);
  }
  await buttons.nth(1).click();
  await page.waitForTimeout(750); // Let the curve's entrance finish before the review capture.
  await page.screenshot({ path: 'test-results/desktop-1440.png' });
  await control(page, '并列对比 10 / 51').click();
  await control(page, '相似节律').click();
  expect((await page.locator('.quadrant-panel svg').boundingBox())!.height).toBeGreaterThan(170);
  expect(
    await page.locator('.analysis-panel').evaluate((n) => n.scrollHeight <= n.clientHeight),
  ).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(900);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const mobilePlot = await page.locator('.quadrant-panel svg').boundingBox();
  const mobileNotes = await page.locator('.quadrant-sidebar').boundingBox();
  expect(mobileNotes!.y).toBeGreaterThanOrEqual(mobilePlot!.y + mobilePlot!.height);
});

test('camera flights have intermediate frames, exact endpoints and a long-distance zoom arc', async ({
  page,
}) => {
  await page.goto('/');
  await settled(page);
  const overview = await pose(page);
  const captureFrames = () =>
    page.evaluate(
      () =>
        new Promise<{ started: boolean; frames: number[] }>((resolve) => {
          const frames: number[] = [];
          let started = false;
          const start = performance.now();
          const tick = () => {
            const el = document.querySelector('[data-testid="map"]')!;
            const animating = el.getAttribute('data-animating') === 'true';
            if (animating) {
              started = true;
              frames.push(Number(el.getAttribute('data-zoom')));
            }
            if ((started && !animating) || performance.now() - start > 1500) {
              resolve({ started, frames });
            } else {
              requestAnimationFrame(tick);
            }
          };
          requestAnimationFrame(tick);
        }),
    );
  const focusRun = captureFrames();
  await control(page, '聚焦主城').click();
  const focusResult = await focusRun;
  expect(focusResult.started).toBe(true);
  expect(focusResult.frames.some((z) => z > overview.z && z < 13)).toBe(true);
  await settled(page);
  const [cx, cy] = mercator(120.175, 30.258);
  expect(await pose(page)).toEqual({ cx, cy, z: 13 });
  const returnRun = captureFrames();
  await control(page, '全域').click();
  const returnResult = await returnRun;
  expect(returnResult.started).toBe(true);
  expect(returnResult.frames.some((z) => z > overview.z && z < 13)).toBe(true);
  await settled(page);
  expect(await pose(page)).toEqual(overview);
  await (await index(page, 0)).click();
  await atStation(page, 0);
  const destination = await index(page, 33);
  // Record every browser frame across the actual user action, including React's rendered attributes.
  const recording = page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const frames: number[] = [],
          start = performance.now();
        const tick = () => {
          const map = document.querySelector('[data-testid="map"]')!;
          if (map.getAttribute('data-animating') === 'true')
            frames.push(Number(map.getAttribute('data-zoom')));
          if (performance.now() - start < 1000) requestAnimationFrame(tick);
          else resolve(frames);
        };
        requestAnimationFrame(tick);
      }),
  );
  await destination.click();
  const frames = await recording;
  expect(frames.length).toBeGreaterThan(3);
  expect(Math.min(...frames)).toBeLessThan(12.8);
  await atStation(page, 33);
  await (await index(page, 10)).click();
  await atStation(page, 10);
  await page.getByRole('button', { name: /切换.*51/ }).click();
  await atStation(page, 51);
  await page.locator('.quadrant-panel circle[data-node="63"]').click();
  await atStation(page, 63);
  await control(page, '相似节律').click();
  const similar = page.locator('.similar-list button').first();
  const similarNode = Number(await similar.getAttribute('data-node'));
  await similar.click();
  await atStation(page, similarNode);
});

test('manual wheel, drag and zoom controls cancel flights; motion off jumps immediately', async ({
  page,
}) => {
  await page.goto('/');
  await settled(page);
  for (const gesture of ['wheel', 'drag', 'button']) {
    await control(page, '全域').click();
    await settled(page);
    await control(page, '聚焦主城').click();
    await expect(map(page)).toHaveAttribute('data-animating', 'true');
    const b = (await map(page).boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    if (gesture === 'wheel') await page.mouse.wheel(0, 100);
    else if (gesture === 'drag') {
      await page.mouse.down();
      await page.mouse.move(b.x + b.width / 2 + 30, b.y + b.height / 2 + 30);
      await page.mouse.up();
    } else await control(page, '缩小').click();
    await settled(page);
    const stopped = await pose(page);
    expect(stopped.z).not.toBe(13);
    await page.waitForTimeout(600); // A cancelled animation must never resume or run its completion callback.
    expect(await pose(page)).toEqual(stopped);
  }
  await page.getByRole('button', { name: /^动效：/ }).click();
  await control(page, '聚焦主城').click();
  expect(await map(page).getAttribute('data-animating')).toBe('false');
  expect((await pose(page)).z).toBe(13);
  await control(page, '全域').click();
  expect(await map(page).getAttribute('data-animating')).toBe('false');
  expect((await pose(page)).z).toBeLessThan(12);
  await page.getByRole('button', { name: /^动效：/ }).click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.getByRole('button', { name: /^动效：/ })).toContainText('动效：关');
  await control(page, '聚焦主城').click();
  expect(await map(page).getAttribute('data-animating')).toBe('false');
  expect((await pose(page)).z).toBe(13);
});

test('heatmap single clicks stay in place; cells, row labels and index double clicks fly to the station', async ({
  page,
}) => {
  await page.goto('/');
  for (const target of ['cell', 'label', 'index']) {
    await control(page, '80×73 热力图').click();
    const row = await index(page, 51);
    await row.click();
    await expect(control(page, '80×73 热力图')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('.heat-scroll canvas')).toHaveAttribute('data-selected', '51');
    // Wait for the real smooth scroll to center the selected row.
    await expect
      .poll(() =>
        page
          .locator('.heat-scroll')
          .evaluate((n) => Math.abs(n.scrollTop - (40 + 51 * 20 + 10 - n.clientHeight / 2))),
      )
      .toBeLessThan(2);
    if (target === 'index') await row.dblclick();
    else {
      const canvas = page.locator('.heat-scroll canvas');
      const b = (await canvas.boundingBox())!;
      const cell = Number(await canvas.getAttribute('data-cell-width'));
      await page.mouse.dblclick(
        b.x + (target === 'cell' ? 130 + cell * 11 + 2 : 50),
        b.y + 40 + 50 * 20 + 10,
      );
    }
    await expect(map(page)).toHaveAttribute('data-animating', 'true');
    expect((await pose(page)).z).toBeLessThan(13);
    await atStation(page, target === 'index' ? 51 : 50);
    if (target === 'cell')
      await expect(page.locator('.timeline')).toContainText('实测 08:00–08:15');
  }
});

test('tide single clicks stay in place; ranking, point and index double clicks open the station', async ({
  page,
}) => {
  await page.goto('/');
  for (const target of ['row', 'point', 'index']) {
    await control(page, '早晚潮汐对比').click();
    const row = await index(page, 0);
    await row.click();
    await expect(control(page, '早晚潮汐对比')).toHaveAttribute('aria-current', 'page');
    const tideRow = page.locator('.tide-row[data-node="0"]');
    await tideRow.click();
    await expect(control(page, '早晚潮汐对比')).toHaveAttribute('aria-current', 'page');
    if (target === 'row') await tideRow.dblclick();
    else if (target === 'point') await page.locator('.tide-chart circle[data-node="0"]').dblclick();
    else await row.dblclick();
    await expect(map(page)).toHaveAttribute('data-animating', 'true');
    await atStation(page, 0);
  }
});

test('switching views cancels the old camera and changing motion mid-flight lands safely', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await settled(page);
  await control(page, '聚焦主城').click();
  await expect(map(page)).toHaveAttribute('data-animating', 'true');
  await control(page, '80×73 热力图').click();
  await expect(map(page)).toHaveCount(0);
  await (await index(page, 74)).dblclick();
  await expect(map(page)).toHaveAttribute('data-animating', 'true');
  await page.getByRole('button', { name: /^动效：/ }).click();
  await atStation(page, 74);
  const stopped = await pose(page);
  await page.waitForTimeout(600);
  expect(await pose(page)).toEqual(stopped);
  expect(errors).toEqual([]);
});
