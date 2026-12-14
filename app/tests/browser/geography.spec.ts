import { test, expect, type Page } from '@playwright/test';

test.use({ viewport: { width: 1440, height: 900 } });
async function settled(page: Page) {
  await expect(page.getByTestId('map')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('map')).toHaveAttribute('data-animating', 'false');
}
async function noCollisions(page: Page) {
  const result = await page.evaluate(() => {
    const get = (selector: string) =>
      [...document.querySelectorAll(selector)]
        .map((n) => ({
          name: n.getAttribute('data-name') ?? n.textContent ?? n.classList.value,
          box: n.getBoundingClientRect(),
        }))
        .filter((n) => n.box.width > 0 && n.box.height > 0);
    const labels = get('.geo-labels text'),
      obstacles = get(
        '.station-labels text, .flow-dot, .map-coordinate, .map-zoom, .map-legend, .attribution, .spatial-modes, .map-toolbar, .timeline',
      );
    const collides = (a: DOMRect, b: DOMRect) =>
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const failures: string[] = [];
    labels.forEach((a, i) => {
      for (const b of [...labels.slice(i + 1), ...obstacles])
        if (collides(a.box, b.box)) failures.push(`${a.name} / ${b.name}`);
    });
    return { failures, count: labels.length };
  });
  expect(result.count).toBeGreaterThan(0);
  expect(result.failures).toEqual([]);
}
test('offline overview and city show layered geography without covering stations or HUD', async ({
  page,
}) => {
  const external: string[] = [],
    errors: string[] = [],
    bad: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith('http://127.0.0.1:4173')) external.push(r.url());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400) bad.push(r.url());
  });
  await page.route('**/*', (route) =>
    route.request().url().startsWith('http://127.0.0.1:4173') ? route.continue() : route.abort(),
  );
  await page.goto('/');
  await settled(page);
  for (const name of ['西湖', '湘湖', '钱塘江', '大运河', '拱墅区', '滨江区'])
    await expect(page.locator(`.geo-labels text[data-name="${name}"]`)).toBeVisible();
  await expect(page.locator('.geo-subdistrict, .geo-road')).toHaveCount(0);
  await noCollisions(page);
  await page.getByRole('button', { name: '极简矢量图纸', exact: true }).click();
  expect(await page.locator('.river').count()).toBeGreaterThanOrEqual(7);
  for (const river of await page.locator('.river').all()) {
    expect(await river.evaluate((n) => getComputedStyle(n).fill)).toBe('none');
    expect(await river.getAttribute('d')).not.toMatch(/Z/i);
  }
  expect(await page.locator('.district[data-name]').count()).toBe(13);
  await noCollisions(page);
  await page.waitForTimeout(750); // Capture completed curve strokes and KPI entrances.
  await page.screenshot({ path: 'test-results/vector-overview.png' });
  const transitionCollisions = page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const failures = new Set<string>(),
          start = performance.now();
        const frame = () => {
          const labels = [...document.querySelectorAll('.geo-labels text')]
            .map((n) => ({ name: n.textContent, r: n.getBoundingClientRect() }))
            .filter(({ r }) => r.width && r.height);
          const obstacles = [
            ...document.querySelectorAll(
              '.station-labels text, .flow-dot, .map-coordinate, .map-zoom, .map-legend, .attribution, .spatial-modes, .map-toolbar, .timeline',
            ),
          ].map((n) => n.getBoundingClientRect());
          labels.forEach(({ name, r }, i) => {
            if (
              [...obstacles, ...labels.slice(i + 1).map((n) => n.r)].some(
                (b) => r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top,
              )
            )
              failures.add(name ?? 'unknown');
          });
          if (performance.now() - start < 850) requestAnimationFrame(frame);
          else resolve([...failures]);
        };
        requestAnimationFrame(frame);
      }),
  );
  await page.getByRole('button', { name: '聚焦主城', exact: true }).click();
  await settled(page);
  expect(await transitionCollisions).toEqual([]);
  expect(await page.locator('.geo-subdistrict:visible').count()).toBeGreaterThan(0);
  expect(await page.locator('.geo-road:visible').count()).toBeGreaterThan(0);
  await expect(page.locator('.geo-road[data-name="延安路"]')).toBeVisible();
  await expect(page.locator('.geo-subdistrict[data-name="武林街道"]')).toBeVisible();
  for (const name of ['钱塘江', '大运河'])
    await expect(page.locator(`.geo-labels text[data-name="${name}"]`)).toBeVisible();
  await noCollisions(page);
  await page.screenshot({ path: 'test-results/map-city-labels.png' });
  for (const time of ['0', '7', '14.5', '35', '47.5', '55', '72']) {
    await page.getByRole('slider', { name: '时间轴' }).evaluate((n, value) => {
      (n as HTMLInputElement).value = value;
      n.dispatchEvent(new Event('input', { bubbles: true }));
    }, time);
    await noCollisions(page);
  }
  await page.getByRole('combobox', { name: '播放倍速' }).selectOption('8');
  await page.getByRole('button', { name: '播放', exact: true }).click();
  for (let frame = 0; frame < 12; frame++) {
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    await noCollisions(page);
  }
  await page.getByRole('button', { name: '暂停', exact: true }).click();
  for (const mode of ['早高峰 07:00–09:00', '晚高峰 17:00–19:00', '单时段演进']) {
    await page.getByRole('button', { name: mode, exact: true }).click();
    await noCollisions(page);
  }
  await page.getByRole('button', { name: '真实离线街道', exact: true }).click();
  await noCollisions(page);
  await page.getByRole('button', { name: '切换深浅色' }).click();
  const styles = await page.locator('.geo-labels text').evaluateAll((nodes) =>
    nodes.map((n) => {
      const s = getComputedStyle(n);
      return {
        stroke: s.stroke,
        shadow: s.textShadow,
        pointer: s.pointerEvents,
        select: s.userSelect,
      };
    }),
  );
  expect(
    styles.every(
      (s) =>
        s.stroke === 'none' && s.shadow !== 'none' && s.pointer === 'none' && s.select === 'none',
    ),
  ).toBe(true);
  await noCollisions(page);
  // Test all tile levels and a pan; camera changes must recompute river anchors and collision boxes.
  await page.getByRole('button', { name: /^动效：/ }).click();
  await page.getByRole('button', { name: '全域', exact: true }).click();
  for (let step = 0; step < 7; step++) {
    await noCollisions(page);
    await page.getByRole('button', { name: '放大', exact: true }).click();
  }
  const bounds = (await page.getByTestId('map').boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2 + 100, bounds.y + bounds.height / 2 + 40, {
    steps: 5,
  });
  await page.mouse.up();
  await noCollisions(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '全域', exact: true }).click();
  await settled(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await noCollisions(page);
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
  expect(bad).toEqual([]);
});
