import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 1440, height: 900 } });

test('map controls change the actual viewport; dragging never selects labels', async ({ page }) => {
  await page.goto('/');
  const map = page.getByTestId('map');
  await expect(page.locator('.flow-dot')).toHaveCount(80);
  const coordinates = () =>
    page
      .locator('.flow-dot')
      .evaluateAll((nodes) =>
        nodes.slice(0, 2).map((n) => [+n.getAttribute('cx')!, +n.getAttribute('cy')!]),
      );
  const initial = await coordinates(),
    zoom = Number(await map.getAttribute('data-zoom'));
  const distance = (p: number[][]) => Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]);
  await page.getByRole('button', { name: '放大', exact: true }).click();
  await expect
    .poll(async () => Number(await map.getAttribute('data-zoom')))
    .toBeCloseTo(zoom + 0.5);
  expect(distance(await coordinates()) / distance(initial)).toBeCloseTo(Math.sqrt(2), 4);
  await page.getByRole('button', { name: '缩小', exact: true }).click();
  expect(distance(await coordinates())).toBeCloseTo(distance(initial), 4);
  await page.getByRole('button', { name: '聚焦主城', exact: true }).click();
  await expect(page.getByTestId('map')).toHaveAttribute('data-animating', 'false');
  await expect(map).toHaveAttribute('data-zoom', '13');
  expect(Number(await map.getAttribute('data-center-x'))).toBeCloseTo(
    ((120.175 + 180) / 360) * 256,
    8,
  );
  expect(Number(await map.getAttribute('data-center-y'))).toBeCloseTo(
    ((1 - Math.asinh(Math.tan((30.258 * Math.PI) / 180)) / Math.PI) / 2) * 256,
    8,
  );
  const city = await coordinates();
  expect(city).not.toEqual(initial);
  const bounds = await map.boundingBox();
  if (!bounds) throw new Error('Map missing');
  await page.mouse.move(bounds.x + bounds.width * 0.45, bounds.y + bounds.height * 0.45);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.45 + 90, bounds.y + bounds.height * 0.45 + 55, {
    steps: 12,
  });
  await page.mouse.up();
  const dragged = await coordinates();
  expect(dragged[0][0] - city[0][0]).toBeCloseTo(90, 1);
  expect(dragged[0][1] - city[0][1]).toBeCloseTo(55, 1);
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('');
  expect(
    await page
      .locator('.station-labels text')
      .first()
      .evaluate((n) => getComputedStyle(n).userSelect),
  ).toBe('none');
  await page.getByRole('button', { name: '全域', exact: true }).click();
  await expect(page.getByTestId('map')).toHaveAttribute('data-animating', 'false');
  expect(await coordinates()).toEqual(initial);
  await page.getByRole('button', { name: '切换深浅色' }).click();
  const halo = await page
    .locator('.station-labels text')
    .first()
    .evaluate((n) => {
      const style = getComputedStyle(n);
      const root = getComputedStyle(document.documentElement);
      return {
        fill: style.fill,
        stroke: style.stroke,
        text: root.getPropertyValue('--text').trim(),
        map: root.getPropertyValue('--map').trim(),
      };
    });
  expect(halo.fill).toBe('rgb(255, 255, 255)');
  expect(halo.stroke).toBe('none');
  const darkStyle = await page
    .locator('.station-labels text')
    .first()
    .evaluate((n) => ({
      width: getComputedStyle(n).strokeWidth,
      shadow: getComputedStyle(n).textShadow,
    }));
  expect(darkStyle.width).toBe('0px');
  expect(darkStyle.shadow).toContain('3px');
  expect(darkStyle.shadow).toContain('8px');
  const glow = await page
    .locator('.flow-dot[data-status="observed"]')
    .first()
    .evaluate((n) => ({
      stroke: getComputedStyle(n).stroke,
      width: getComputedStyle(n).strokeWidth,
      opacity: getComputedStyle(n).fillOpacity,
    }));
  expect(glow).toEqual({ stroke: 'rgba(226, 232, 240, 0.28)', width: '1px', opacity: '0.9' });
  const darkFill = await page
    .locator('.flow-dot')
    .first()
    .evaluate((n) => {
      const a = Number(n.getAttribute('data-in')),
        b = Number(n.getAttribute('data-out'));
      const bias = (a - b) / (a + b),
        balance = [71, 85, 105],
        end = bias >= 0 ? [78, 167, 255] : [255, 100, 90];
      const expected = `rgb(${balance.map((v, i) => Math.round(v + (end[i] - v) * Math.abs(bias))).join(', ')})`;
      return { actual: getComputedStyle(n).fill, expected };
    });
  expect(darkFill.actual).toBe(darkFill.expected);
  await page.reload();
  await expect(page.locator('.flow-dot')).toHaveCount(80);
  expect(
    await page
      .locator('.flow-dot')
      .first()
      .evaluate((n) => getComputedStyle(n).fill),
  ).toBe(darkFill.expected);
});

test('river centrelines never fill land and both lakes remain closed water areas', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: '极简矢量图纸', exact: true }).click();
  expect(await page.locator('.river').count()).toBeGreaterThanOrEqual(7);
  await expect(page.locator('.river[data-name="大运河"]').first()).toBeAttached();
  for (const path of await page.locator('.river').all()) {
    expect(await path.evaluate((n) => getComputedStyle(n).fill)).toBe('none');
    expect(await path.getAttribute('d')).not.toMatch(/Z/i);
    expect(await path.evaluate((n) => getComputedStyle(n).strokeLinecap)).toBe('round');
  }
  for (const name of ['西湖', '湘湖'])
    await expect(page.locator(`.water-area[data-name="${name}"]`).first()).toBeAttached();
  const width = await page
    .locator('.river')
    .first()
    .evaluate((n) => parseFloat(getComputedStyle(n).strokeWidth));
  await page.getByRole('button', { name: '聚焦主城', exact: true }).click();
  await expect(page.getByTestId('map')).toHaveAttribute('data-animating', 'false');
  expect(
    await page
      .locator('.river')
      .first()
      .evaluate((n) => parseFloat(getComputedStyle(n).strokeWidth)),
  ).toBeGreaterThan(width);
  // Geometric hit-testing uses the rendered paths and actual south-bank station coordinates.
  const dry = await page.evaluate(() =>
    ['江陵路', '滨和路', '滨康路', '钱江世纪城'].map((name) => {
      const dot = Array.from(document.querySelectorAll<SVGCircleElement>('.flow-dot')).find((n) =>
        n.getAttribute('aria-label')?.startsWith(name + ' '),
      )!;
      const p = new DOMPoint(dot.cx.baseVal.value, dot.cy.baseVal.value);
      return {
        name,
        wet:
          Array.from(document.querySelectorAll<SVGPathElement>('.water-area')).some((n) =>
            n.isPointInFill(p),
          ) ||
          Array.from(document.querySelectorAll<SVGPathElement>('.river')).some((n) =>
            n.isPointInStroke(p),
          ),
      };
    }),
  );
  expect(
    dry.every((s) => !s.wet),
    JSON.stringify(dry),
  ).toBe(true);
  await page.screenshot({ path: 'test-results/vector-city.png' });
  await page.getByRole('button', { name: '真实离线街道', exact: true }).click();
  expect(
    await page
      .locator('.district')
      .evaluateAll((nodes) => nodes.every((n) => getComputedStyle(n).fill === 'none')),
  ).toBe(true);
});

test('peak windows aggregate data, spread bubbles, color quadrants and show station roles', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: '早高峰 07:00–09:00', exact: true }).click();
  await expect(page.getByTestId('peak-window')).toHaveAttribute('data-period', 'am');
  const expected = await page.evaluate(async () => {
    const data = await (await fetch('/data/weekday.json')).json();
    return [
      data.in[0].slice(7, 15).reduce((a: number, b: number) => a + b, 0),
      data.in[0].slice(47, 55).reduce((a: number, b: number) => a + b, 0),
    ];
  });
  const dot = page.locator('.flow-dot').first();
  expect(Number(await dot.getAttribute('data-in'))).toBeCloseTo(expected[0], 6);
  const radii = await page
    .locator('.flow-dot')
    .evaluateAll((nodes) => nodes.map((n) => +n.getAttribute('r')!));
  const overviewMax = Math.max(...radii);
  expect(overviewMax).toBeGreaterThanOrEqual(17.5);
  expect(overviewMax).toBeLessThan(19.5);
  await page.getByRole('button', { name: '聚焦主城', exact: true }).click();
  await expect(page.getByTestId('map')).toHaveAttribute('data-animating', 'false');
  const cityRadii = await page
    .locator('.flow-dot')
    .evaluateAll((nodes) => nodes.map((n) => +n.getAttribute('r')!));
  expect(Math.max(...cityRadii)).toBeCloseTo(25.5, 1);
  expect(Math.max(...cityRadii) - Math.min(...cityRadii)).toBeGreaterThan(
    overviewMax - Math.min(...radii),
  );
  expect(Math.min(...radii)).toBeCloseTo(2.5);
  await page.getByRole('button', { name: '晚高峰 17:00–19:00', exact: true }).click();
  await expect(page.getByTestId('peak-window')).toHaveAttribute('data-period', 'pm');
  expect(Number(await dot.getAttribute('data-in'))).toBeCloseTo(expected[1], 6);
  await expect(page.locator('.station-role')).toBeVisible();
  const fills = await page
    .locator('.quad-point')
    .evaluateAll((nodes) => nodes.map((n) => getComputedStyle(n).fill));
  expect(new Set(fills).size).toBeGreaterThan(10);
  await page.getByRole('button', { name: '站序', exact: true }).click();
  await expect(page.locator('.station-row').first().locator('.node-number')).toHaveText('00');
  await page.getByRole('button', { name: '反转排序', exact: true }).click();
  await expect(page.locator('.station-row').first().locator('.node-number')).toHaveText('79');
  await expect(page.getByRole('group', { name: '站点排序' }).getByRole('button')).toHaveCount(4);
  await page.getByRole('button', { name: '单时段演进', exact: true }).click();
  await expect(page.getByTestId('peak-window')).toHaveCount(0);
  expect(Number(await dot.getAttribute('data-in'))).not.toBe(expected[1]);
});

test('1440×900 shows both analysis panels without scrolling and chart uses full width', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page).toHaveTitle('HZ 杭州地铁客流时空可视分析');
  await expect(page.locator('.brand')).toContainText('杭州地铁客流时空可视分析');
  await expect(page.locator('.canvas-heading')).toHaveCount(0);
  await expect(page.locator('.station-band .station-role')).toBeVisible();
  const band = await page.locator('.station-band').boundingBox();
  expect(band!.height).toBeGreaterThanOrEqual(160);
  expect(band!.height).toBeLessThanOrEqual(220);
  expect(
    await page.evaluate(() => ({
      height: document.documentElement.scrollHeight,
      width: document.documentElement.scrollWidth,
    })),
  ).toEqual({ height: 900, width: 1440 });
  for (const selector of [
    '.station-band',
    '.chart',
    '.quadrant-panel',
    '.group-comparison',
    '.timeline',
    '.app-footer',
  ]) {
    const box = await page.locator(selector).boundingBox();
    expect(box, selector).not.toBeNull();
    expect(box!.y + box!.height, selector).toBeLessThanOrEqual(900);
  }
  expect(
    await page.locator('.analysis-panel').evaluate((n) => n.scrollHeight <= n.clientHeight + 1),
  ).toBe(true);
  const chart = page.locator('.chart>svg');
  const coverage = await chart.evaluate((n) => {
    const svg = n as SVGSVGElement;
    const path = svg.querySelector<SVGPathElement>('.curve')!;
    return path.getBBox().width / svg.viewBox.baseVal.width;
  });
  expect(coverage).toBeGreaterThan(0.88);
  const box = await chart.boundingBox();
  if (box) await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.45);
  const tags = await page.locator('.y-tag rect').evaluateAll((nodes) =>
    nodes.map((n) => ({
      x: +n.getAttribute('x')!,
      y: +n.getAttribute('y')!,
      h: +n.getAttribute('height')!,
    })),
  );
  expect(tags).toHaveLength(3);
  expect(tags.every((t) => t.x < 46)).toBe(true);
  const ys = tags.map((t) => t.y).sort((a, b) => a - b);
  expect(ys[1] - ys[0]).toBeGreaterThanOrEqual(23 - 1e-6);
  expect(ys[2] - ys[1]).toBeGreaterThanOrEqual(23 - 1e-6);
  await page.waitForTimeout(750); // Capture completed curve strokes.
  await page.screenshot({ path: 'test-results/desktop-1440.png' });
  await page.getByRole('button', { name: '并列对比 10 / 51', exact: true }).click();
  await page.getByRole('button', { name: '相似节律', exact: true }).click();
  const details = await page.locator('.similar-list').boundingBox();
  const quadrant = await page.locator('.quadrant-panel').boundingBox();
  expect(details!.y + details!.height).toBeLessThanOrEqual(quadrant!.y);
  expect(
    await page.locator('.analysis-panel').evaluate((n) => n.scrollHeight <= n.clientHeight + 1),
  ).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(900);
});

test('continuous and stepped playback loop until pause or a mode change', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.flow-dot')).toHaveCount(80);
  const slider = page.getByRole('slider', { name: '时间轴' });
  const seek = async (value: string) => {
    await slider.evaluate((n, v) => {
      const input = n as HTMLInputElement;
      input.value = v;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
  };
  await page.getByRole('combobox', { name: '播放倍速' }).selectOption('8');
  for (const mode of ['smooth', 'step']) {
    await page.getByRole('combobox', { name: '演进方式' }).selectOption(mode);
    await seek(mode === 'smooth' ? '71.9' : '71');
    await page.getByRole('button', { name: '播放', exact: true }).click();
    await expect.poll(async () => Number(await slider.inputValue())).toBeLessThan(10);
    await expect(page.getByRole('button', { name: '暂停', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '暂停', exact: true }).click();
    const paused = await slider.inputValue();
    await page.waitForTimeout(180);
    expect(await slider.inputValue()).toBe(paused);
  }
  await page.getByRole('button', { name: '播放', exact: true }).click();
  await page.getByRole('button', { name: '早高峰 07:00–09:00', exact: true }).click();
  await expect(page.getByRole('button', { name: '播放', exact: true })).toBeVisible();
  const paused = await slider.inputValue();
  await page.waitForTimeout(180);
  expect(await slider.inputValue()).toBe(paused);
  await page.getByRole('button', { name: '单时段演进', exact: true }).click();
  await page.getByRole('button', { name: '播放', exact: true }).click();
  await page.getByRole('combobox', { name: '演进方式' }).selectOption('smooth');
  await expect(page.getByRole('button', { name: '播放', exact: true })).toBeVisible();
});
