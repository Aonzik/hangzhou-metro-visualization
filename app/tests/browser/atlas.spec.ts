import { test, expect, type Page } from '@playwright/test';

async function tilesPainted(page: Page) {
  await page
    .getByTestId('tiles')
    .locator('image')
    .evaluateAll(async (nodes) => {
      await Promise.all(
        nodes.map(async (node) => {
          const image = new Image();
          image.src = node.getAttribute('href')!;
          await image.decode();
        }),
      );
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
    });
}

test('offline atlas: map, curves, playback, themes and alternate views', async ({
  page,
}, testInfo) => {
  const errors: string[] = [],
    requests: string[] = [],
    failed: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('response', (r) => {
    if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`);
  });
  page.on('request', (r) => {
    if (!r.url().startsWith('http://127.0.0.1:4173')) requests.push(r.url());
  });
  await page.route('**/*', (route) =>
    route.request().url().startsWith('http://127.0.0.1:4173') ? route.continue() : route.abort(),
  );
  await page.goto('/');
  await expect(page).toHaveTitle('HZ 杭州地铁客流时空可视分析');
  await expect(page.locator('.station-row')).toHaveCount(80);
  await expect(page.locator('.flow-dot')).toHaveCount(80);
  await expect(page.getByTestId('tiles').locator('image').first()).toBeVisible();
  await expect(page.getByTestId('net-fill')).toBeVisible();
  await page.waitForTimeout(750); // Capture completed curve strokes.
  await tilesPainted(page);
  await page.screenshot({ path: 'test-results/atlas-light.png', fullPage: true });

  // Fonts remain screen-sized and labels never collide through all tile levels.
  for (let i = 0; i < 7; i++) {
    const boxes = await page.locator('.station-labels text').evaluateAll((nodes) =>
      nodes.map((n) => {
        const r = n.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      }),
    );
    expect(boxes.length).toBeGreaterThan(0);
    for (let a = 0; a < boxes.length; a++)
      for (let b = a + 1; b < boxes.length; b++) {
        const x = boxes[a],
          y = boxes[b];
        expect(x.x < y.x + y.w && x.x + x.w > y.x && x.y < y.y + y.h && x.y + x.h > y.y).toBe(
          false,
        );
      }
    expect(
      await page
        .locator('.station-labels text')
        .first()
        .evaluate((n) => getComputedStyle(n).fontSize),
    ).toBe('12px');
    await page.getByRole('button', { name: '放大', exact: true }).click();
  }
  await page.getByRole('button', { name: '全域', exact: true }).click();
  await expect(page.getByTestId('map')).toHaveAttribute('data-animating', 'false');
  const bounds = await page.getByTestId('map').boundingBox();
  if (!bounds) throw new Error('Map bounds missing');
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.wheel(0, -400);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2 + 60, bounds.y + bounds.height / 2 + 40, {
    steps: 8,
  });
  await page.mouse.up();
  await page.getByRole('button', { name: '极简矢量图纸', exact: true }).click();
  await expect(page.getByTestId('tiles')).toHaveCount(0);
  await expect(page.locator('.water').first()).toBeVisible();
  await page.getByRole('button', { name: '真实离线街道', exact: true }).click();
  await page.getByRole('button', { name: '切换深浅色' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByTestId('tiles').locator('image').first()).toHaveAttribute('href', /dark/);
  await tilesPainted(page);
  await page.screenshot({ path: 'test-results/atlas-dark.png', fullPage: true });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.getByRole('searchbox', { name: '搜索站名或编号' }).fill('凤起路');
  await expect(page.locator('.station-row')).toHaveCount(2);
  await page.locator('.station-row').first().click();
  await expect(page.getByRole('heading', { name: '凤起路', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '并列对比 10 / 51', exact: true }).click();
  await expect(page.locator('.compare-legend')).toContainText('#51');
  await page.getByRole('checkbox', { name: '日占比 %' }).check();
  await expect(page.locator('.chart-legend')).toContainText('占该站当日进出总量');
  await page.getByRole('checkbox', { name: '净差填充' }).uncheck();
  await expect(page.getByTestId('net-fill')).toHaveCount(0);
  await page.getByRole('checkbox', { name: '净差填充' }).check();
  const chart = page.locator('.chart>svg'),
    cb = await chart.boundingBox();
  if (cb) await page.mouse.move(cb.x + cb.width * 0.55, cb.y + cb.height * 0.4);
  await expect(page.getByTestId('crosshair').locator('.y-tag')).toHaveCount(3);
  await page.getByRole('button', { name: '相似节律', exact: true }).click();
  await expect(page.locator('.similar-list button')).toHaveCount(5);
  await page.getByRole('combobox', { name: '演进方式' }).selectOption('smooth');
  await page.getByRole('combobox', { name: '播放倍速' }).selectOption('4');
  const before = await page.getByTestId('time-label').innerText();
  const radius = await page.locator('.flow-dot').first().getAttribute('r');
  await page.getByRole('button', { name: '播放', exact: true }).click();
  await page.waitForTimeout(900);
  await page.getByRole('button', { name: '暂停', exact: true }).click();
  expect(await page.getByTestId('time-label').innerText()).not.toBe(before);
  expect(await page.locator('.flow-dot').first().getAttribute('r')).not.toBe(radius);
  await page.getByRole('button', { name: '播放', exact: true }).click();
  const frameStats = await page.evaluate(
    () =>
      new Promise<{ mean: number; p95: number; frames: number }>((resolve) => {
        const samples: number[] = [];
        let previous = 0;
        const frame = (now: number) => {
          if (previous) samples.push(now - previous);
          previous = now;
          if (samples.length < 120) requestAnimationFrame(frame);
          else {
            const sorted = [...samples].sort((a, b) => a - b);
            resolve({
              mean: samples.reduce((a, b) => a + b, 0) / samples.length,
              p95: sorted[Math.floor(sorted.length * 0.95)],
              frames: samples.length,
            });
          }
        };
        requestAnimationFrame(frame);
      }),
  );
  await page.getByRole('button', { name: '暂停', exact: true }).click();
  await testInfo.attach('playback-frame-timing', {
    body: JSON.stringify(frameStats),
    contentType: 'application/json',
  });
  expect(frameStats.mean).toBeLessThan(24);
  expect(frameStats.p95).toBeLessThan(35);
  await page.getByRole('combobox', { name: '演进方式' }).selectOption('step');
  await expect(page.getByTestId('time-label')).toContainText('实测');
  await page.getByRole('button', { name: '后一时段' }).click();
  await page.getByRole('combobox', { name: '日期分组' }).selectOption('holiday');
  await expect(page.locator('.plate-label')).toContainText('元旦');
  await page.getByRole('button', { name: '80×73 热力图', exact: true }).click();
  await expect(page.getByRole('region', { name: '80×73 热力图', exact: true })).toBeVisible();
  await expect(page.locator('.heatmap .view-heading')).toHaveCount(0);
  await page.getByRole('button', { name: '早晚潮汐对比', exact: true }).click();
  await page.getByRole('button', { name: '晚潮 17–19' }).click();
  await expect(page.locator('.tide-row')).toHaveCount(80);
  await page.getByRole('button', { name: '日历与数据透明', exact: true }).click();
  await expect(page.locator('.day:disabled')).toHaveCount(6);
  await page.locator('.day.holiday').click();
  await expect(page.getByRole('combobox', { name: '日期分组' })).toContainText('2019-01-01');
  await expect(page.locator('.loading-strip')).toHaveCount(0);
  await page.getByRole('button', { name: '来源 / 质量 ↗', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('1192 / 1192');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(requests).toEqual([]);
  expect(failed).toEqual([]);
  expect(errors).toEqual([]);
});

test('reduced motion, mobile layout and missing tile fallback', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/tiles/**/*.jpg', (route) =>
    route.fulfill({ status: 200, contentType: 'image/jpeg', body: 'corrupt-tile' }),
  );
  await page.goto('/');
  await expect(page.getByRole('button', { name: /动效：关/ })).toBeVisible();
  await expect(page.getByTestId('time-label')).toContainText('实测');
  await expect(page.locator('.water').first()).toBeAttached();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/atlas-mobile.png', fullPage: true });
});
