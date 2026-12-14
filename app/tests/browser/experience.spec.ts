import { test, expect, type Page } from '@playwright/test';

test.use({ viewport: { width: 1440, height: 900 } });

async function chooseStation(page: Page, node: number) {
  await page.getByRole('searchbox', { name: '搜索站名或编号' }).fill(String(node));
  await page.locator(`.station-row[data-node="${node}"]`).click();
}

async function noPageOverflow(page: Page, height?: number) {
  const size = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    viewport: innerWidth,
    height: document.documentElement.scrollHeight,
  }));
  expect(size.width).toBeLessThanOrEqual(size.viewport);
  if (height !== undefined) expect(size.height).toBe(height);
}

test('header filters remain usable; wide side panels and compact station band fit every breakpoint', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('.flow-dot')).toHaveCount(80);
  await expect(page.locator('.context-bar')).toHaveCount(0);
  await expect(page.getByText('离线图谱', { exact: true })).toHaveCount(0);
  await expect(page.locator('.topbar').getByRole('combobox', { name: '日期分组' })).toBeVisible();
  await page.getByRole('combobox', { name: '日期分组' }).selectOption('weekend');
  await expect(page.locator('.plate-label')).toContainText('周末');
  await page.getByRole('button', { name: '来源与质量…', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  const left = await page.locator('.station-index').boundingBox(),
    right = await page.locator('.analysis-panel').boundingBox(),
    map = await page.getByTestId('map').boundingBox();
  expect(left!.width).toBeCloseTo(248);
  expect(right!.width).toBeCloseTo(400);
  expect(map!.width).toBeGreaterThan(730);
  expect(map!.width).toBeLessThan(760);
  expect(map!.height).toBeGreaterThan(530);
  expect(map!.width / map!.height).toBeLessThan(1.3);
  await noPageOverflow(page, 900);
  await page.getByRole('button', { name: '并列对比 10 / 51', exact: true }).click();
  await page.getByRole('button', { name: '相似节律', exact: true }).click();
  expect(
    await page.locator('.analysis-panel').evaluate((n) => n.scrollHeight <= n.clientHeight + 1),
  ).toBe(true);
  const last = await page.locator('.similar-list').boundingBox(),
    quadrant = await page.locator('.quadrant-panel').boundingBox();
  expect(last!.y + last!.height).toBeLessThanOrEqual(quadrant!.y);
  expect((await page.locator('.quadrant-panel svg').boundingBox())!.height).toBeGreaterThan(150);
  for (const width of [900, 1100, 1280, 1320, 1366, 1700]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator('.station-row svg').first()).toBeVisible();
    await noPageOverflow(page, 900);
    expect(
      await page.locator('.station-band').evaluate((n) => n.scrollWidth <= n.clientWidth + 1),
    ).toBe(true);
    expect((await page.locator('.station-band').boundingBox())!.height).toBeLessThanOrEqual(220);
    expect(
      await page.locator('.analysis-panel').evaluate((n) => n.scrollHeight <= n.clientHeight + 1),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await noPageOverflow(page);
  await page.getByRole('combobox', { name: '日期分组' }).selectOption('holiday');
  await expect(page.locator('.plate-label')).toContainText('元旦');
  await page.getByRole('button', { name: '来源与质量…', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  // Let the decorative 650ms stroke entrance settle for the review screenshot.
  await page.waitForTimeout(750);
  await page.screenshot({ path: 'test-results/atlas-mobile.png', fullPage: true });
  await page.getByRole('button', { name: '80×73 热力图', exact: true }).click();
  await noPageOverflow(page);
  await page.getByRole('button', { name: '早晚潮汐对比', exact: true }).click();
  await noPageOverflow(page);
});

test('heatmap stays in place, scrolls to indexed rows and draws the selected row outline', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: '80×73 热力图', exact: true }).click();
  await expect(page.locator('.heatmap .view-heading')).toHaveCount(0);
  await expect(page.getByText('80 × 73，城市节律的切片', { exact: true })).toHaveCount(0);
  await chooseStation(page, 79);
  await expect(page.getByRole('button', { name: '80×73 热力图', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  const canvas = page.locator('.heat-scroll canvas'),
    scroller = page.locator('.heat-scroll');
  await expect(canvas).toHaveAttribute('data-selected', '79');
  await expect(page.locator('.heat-selection')).toContainText('#79');
  await expect(page.locator('.heat-selection')).toContainText('进 ');
  await expect(page.locator('.heat-selection')).toContainText('早 ');
  await expect.poll(() => scroller.evaluate((n) => n.scrollTop)).toBeGreaterThan(800);
  const rowVisible = () =>
    scroller.evaluate((n) => {
      const c = n.querySelector('canvas')!;
      const y = Number(c.dataset.selectedY) - n.scrollTop;
      return y >= 0 && y + 20 <= n.clientHeight;
    });
  await expect.poll(rowVisible).toBe(true);
  await expect
    .poll(() =>
      scroller.evaluate((n) => {
        const row = Number(n.querySelector('canvas')!.dataset.selectedY);
        const target = Math.max(
          0,
          Math.min(n.scrollHeight - n.clientHeight, row + 10 - n.clientHeight / 2),
        );
        return Math.abs(n.scrollTop - target);
      }),
    )
    .toBeLessThan(2);
  await expect
    .poll(() =>
      canvas.evaluate((n) => {
        const c = n as HTMLCanvasElement,
          r = devicePixelRatio || 1,
          y = Number(c.dataset.selectedY) - 1;
        return Array.from(c.getContext('2d')!.getImageData(5 * r, y * r, 1, 1).data).slice(0, 3);
      }),
    )
    .toEqual([0, 98, 206]);
  // Pick an actually visible row using canvas coordinates, without navigation.
  const rect = await canvas.boundingBox(),
    cell = Number(await canvas.getAttribute('data-cell-width'));
  await page.mouse.click(rect!.x + 130 + 11 * cell + 2, rect!.y + 40 + 55 * 20 + 9);
  await expect(canvas).toHaveAttribute('data-selected', '55');
  await expect(page.locator('.heat-selection')).toContainText('#55');
  await expect.poll(rowVisible).toBe(true);
  await expect
    .poll(() =>
      scroller.evaluate((n) => {
        const row = Number(n.querySelector('canvas')!.dataset.selectedY);
        const target = Math.max(
          0,
          Math.min(n.scrollHeight - n.clientHeight, row + 10 - n.clientHeight / 2),
        );
        return Math.abs(n.scrollTop - target);
      }),
    )
    .toBeLessThan(2);
  await expect(page.getByRole('button', { name: '80×73 热力图', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await noPageOverflow(page, 900);
  await page.mouse.move(10, 10);
  await page.screenshot({ path: 'test-results/heatmap-locate.png' });
});

test('tide colors follow the period, the ranking scrolls independently and hover/focus locates points', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: '早晚潮汐对比', exact: true }).click();
  await expect(page.locator('.tide-view .view-heading')).toHaveCount(0);
  await expect(page.locator('.tide-chart h3')).toContainText('早晚潮汐象限');
  const point = page.locator('.tide-chart circle[data-node="0"]');
  const before = await point.evaluate((n) => ({
    fill: getComputedStyle(n).fill,
    cx: n.getAttribute('cx'),
    cy: n.getAttribute('cy'),
  }));
  await page.getByRole('button', { name: '晚潮 17–19', exact: true }).click();
  await expect(page.locator('.color-period')).toHaveText('设色：晚潮偏向');
  expect(await point.evaluate((n) => getComputedStyle(n).fill)).not.toBe(before.fill);
  await expect(point).toHaveAttribute('cx', before.cx!);
  await expect(point).toHaveAttribute('cy', before.cy!);
  const list = page.locator('.tide-list');
  const initialTitle = await page.locator('.tide-chart h3').boundingBox(),
    rankingTitle = await page.locator('.tide-ranking h3').boundingBox();
  await list.evaluate((n) => n.scrollTo({ top: 0, behavior: 'instant' }));
  await list.hover();
  await page.mouse.wheel(0, 700);
  await expect.poll(() => list.evaluate((n) => n.scrollTop)).toBeGreaterThan(300);
  expect(await page.locator('.tide-chart h3').boundingBox()).toEqual(initialTitle);
  expect(await page.locator('.tide-ranking h3').boundingBox()).toEqual(rankingTitle);
  await noPageOverflow(page, 900);
  const row = page.locator('.tide-row[data-node="63"]');
  await row.hover();
  await expect(page.locator('.tide-chart .quadrant')).toHaveAttribute('data-active-node', '63');
  await expect(page.locator('.tide-chart circle[data-node="63"]')).toHaveAttribute('r', '8');
  await expect(page.locator('.tide-detail')).toContainText('#63');
  expect(await point.evaluate((n) => getComputedStyle(n).opacity)).toBe('0.3');
  await expect
    .poll(() => page.locator('.quad-pulse').evaluate((n) => +getComputedStyle(n).opacity))
    .toBeGreaterThan(0);
  await page.locator('.tide-row[data-node="74"]').focus();
  await page.mouse.move(10, 10);
  await expect(page.locator('.tide-chart .quadrant')).toHaveAttribute('data-active-node', '74');
  await page.getByRole('button', { name: /^动效：/ }).click();
  await row.hover();
  expect(await page.locator('.quad-pulse').evaluate((n) => getComputedStyle(n).opacity)).toBe('0');
  await expect(page.locator('.quad-focus-ring')).toBeVisible();
  expect(await row.locator('.tide-bar').evaluate((n) => getComputedStyle(n).opacity)).toBe('1');
});

test('tide index selection stays in view; detailed grid and axis crosshair track SVG coordinates', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: '早晚潮汐对比', exact: true }).click();
  await chooseStation(page, 79);
  await expect(page.getByRole('button', { name: '早晚潮汐对比', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  const list = page.locator('.tide-list'),
    row = page.locator('.tide-row[data-node="79"]');
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.tide-chart .quadrant')).toHaveAttribute('data-active-node', '79');
  const scrollError = () =>
    list.evaluate((n) => {
      const row = n.querySelector<HTMLElement>('[data-node="79"]')!;
      const target = Math.max(
        0,
        Math.min(
          n.scrollHeight - n.clientHeight,
          row.offsetTop + row.offsetHeight / 2 - n.clientHeight / 2,
        ),
      );
      return Math.abs(n.scrollTop - target);
    });
  await expect.poll(scrollError).toBeLessThan(2);
  await list.evaluate((n) => n.scrollTo({ top: 0, behavior: 'instant' }));
  await chooseStation(page, 79);
  await expect.poll(scrollError).toBeLessThan(2);
  await expect(page.locator('.quad-minor-grid path')).toHaveCount(6);
  const svg = page.locator('.tide-chart svg');
  const pos = await svg.evaluate((n) => {
    const p = new DOMPoint(230, 132.5).matrixTransform((n as SVGSVGElement).getScreenCTM()!);
    return { x: p.x, y: p.y };
  });
  await page.mouse.move(pos.x, pos.y);
  const cross = page.getByTestId('quad-crosshair');
  await expect(cross).toBeVisible();
  expect(Number(await cross.getAttribute('data-am'))).toBeCloseTo(0.5, 2);
  expect(Number(await cross.getAttribute('data-pm'))).toBeCloseTo(0.25, 2);
  await expect(page.locator('.quad-x-readout text')).toHaveText('0.5');
  await expect(page.locator('.quad-y-readout text')).toHaveText('0.25');
  expect(
    await cross
      .locator('line')
      .first()
      .evaluate((n) => getComputedStyle(n).strokeDasharray),
  ).toMatch(/3.*3/);
  expect(await cross.evaluate((n) => getComputedStyle(n).pointerEvents)).toBe('none');
  await expect(page.locator('.quad-callout')).toHaveCount(0);
  await expect(page.locator('.tide-detail-head')).toContainText('#79');
  await expect(page.locator('.tide-detail-metrics span')).toHaveText([
    '早高峰偏向',
    '晚高峰偏向',
    '偏向反转 ΔB',
  ]);
  const selected = page.locator('.tide-chart circle[data-node="79"]');
  const biases = await selected.evaluate((n) => {
    const am = (Number(n.getAttribute('cx')) - 35) / 130 - 1;
    const pm = (295 - Number(n.getAttribute('cy'))) / 130 - 1;
    return [am, pm, pm - am];
  });
  const metrics = await page.locator('.tide-detail-metrics b').allTextContents();
  expect(metrics).toHaveLength(3);
  metrics.forEach((value, i) => expect(Number(value)).toBeCloseTo(biases[i], 3));
  await expect(page.locator('.tide-detail')).not.toContainText(/B_am|B_pm/);
  await noPageOverflow(page, 900);
  await page.screenshot({ path: 'test-results/tide-detail.png' });
  await page.mouse.move(10, 10);
  await expect(cross).toHaveCount(0);
  await page.getByRole('button', { name: '空间工作台', exact: true }).click();
  await expect(page.locator('.quad-minor-grid')).toHaveCount(0);
  const chart = page.locator('.chart>svg');
  for (const percent of [false, true]) {
    await page.getByRole('checkbox', { name: '日占比 %' }).setChecked(percent);
    const rect = await chart.boundingBox();
    await page.mouse.move(rect!.x + rect!.width * 0.55, rect!.y + rect!.height * 0.4);
    const label = page.locator('.y-tag.tag-0 text');
    await expect(label).not.toContainText('鼠标');
    await expect(label).toHaveText(percent ? /^[\d,.]+%$/ : /^[\d,.]+$/);
    await expect(page.locator('.y-tag.tag-1 text')).toContainText('进站');
    await expect(page.locator('.y-tag.tag-2 text')).toContainText('出站');
  }
});

test('reduced-motion missing points and dark zero/missing marks remain explicit', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/data/weekday.json', async (route) => {
    const response = await route.fetch();
    const d = await response.json();
    d.in[0] = Array(73).fill(0);
    d.out[0] = Array(73).fill(0);
    d.in[1] = Array(73).fill(null);
    d.out[1] = Array(73).fill(null);
    await route.fulfill({ response, json: d });
  });
  await page.route('**/data/analytics.json', async (route) => {
    const response = await route.fetch();
    const d = await response.json();
    Object.assign(d.groups.weekday.stations[63], { am: null, pm: null, delta: null });
    await route.fulfill({ response, json: d });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '切换深浅色' }).click();
  const zero = page.locator('.flow-dot').nth(0),
    missing = page.locator('.flow-dot').nth(1);
  await expect(zero).toHaveAttribute('data-status', 'observed_zero');
  await expect(missing).toHaveAttribute('data-status', 'missing');
  for (const dot of [zero, missing])
    expect(
      await dot.evaluate((n) => ({
        stroke: getComputedStyle(n).stroke,
        opacity: getComputedStyle(n).fillOpacity,
      })),
    ).toEqual({ stroke: 'rgba(148, 163, 184, 0.65)', opacity: '0' });
  await expect(missing).toHaveAttribute('stroke-dasharray', '2 2');
  await page.getByRole('button', { name: '切换深浅色' }).click();
  expect(await zero.evaluate((n) => getComputedStyle(n).strokeWidth)).toBe('1.5px');
  for (const dot of [zero, missing]) {
    await expect(dot).toHaveCSS('fill-opacity', '0');
    await expect(dot).toHaveCSS('stroke', 'rgba(60, 60, 67, 0.73)');
  }
  expect(
    await page
      .locator('.station-labels text')
      .first()
      .evaluate((n) => getComputedStyle(n).strokeWidth),
  ).toBe('3px');
  await page.getByRole('button', { name: '早晚潮汐对比', exact: true }).click();
  await page.locator('.tide-row[data-node="63"]').focus();
  await expect(page.locator('.quadrant-unavailable')).toContainText('缺测或零流量');
  await expect(page.locator('.tide-detail')).toContainText('—');
  await expect(page.locator('.quad-pulse')).toHaveCount(0);
  await expect(page.locator('.tide-chart circle[data-node="63"]')).toHaveCount(0);
  expect(await page.locator('.tide-chart svg').evaluate((n) => n.outerHTML.includes('NaN'))).toBe(
    false,
  );
});
