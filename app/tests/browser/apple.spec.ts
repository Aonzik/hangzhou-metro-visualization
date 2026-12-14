import { expect, test, type Page } from '@playwright/test';

async function overviewVisibility(page: Page) {
  await expect(page.getByTestId('map')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('map')).toHaveAttribute('data-animating', 'false');
  const result = await page.evaluate(() => {
    const canvas = document.querySelector('.map-canvas')!.getBoundingClientRect();
    const controls = [
      ...document.querySelectorAll(
        '.timeline, .spatial-modes, .map-toolbar, .map-zoom, .map-legend, .map-coordinate, .attribution',
      ),
    ].map((n) => ({ name: n.classList[0], box: n.getBoundingClientRect() }));
    const dots = [...document.querySelectorAll('.flow-dot')];
    const failures = dots.flatMap((dot, node) => {
      const r = dot.getBoundingClientRect();
      // Include the visible stroke, not just the circle's geometric bounding box.
      const box = { left: r.left - 1, right: r.right + 1, top: r.top - 1, bottom: r.bottom + 1 };
      const issues = controls
        .filter(
          ({ box: b }) =>
            box.left < b.right && box.right > b.left && box.top < b.bottom && box.bottom > b.top,
        )
        .map(({ name }) => `#${node} / ${name}`);
      if (
        box.left < canvas.left ||
        box.right > canvas.right ||
        box.top < canvas.top ||
        box.bottom > canvas.bottom
      )
        issues.push(`#${node} clipped by canvas`);
      return issues;
    });
    return {
      count: dots.length,
      failures,
      maxRadius: Math.max(...dots.map((n) => Number(n.getAttribute('r')))),
    };
  });
  expect(result.count).toBe(80);
  expect(result.failures).toEqual([]);
  expect(result.maxRadius).toBeGreaterThanOrEqual(17.5);
  expect(result.maxRadius).toBeLessThan(19.5);
}

for (const width of [1440, 900, 390]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`overview keeps all 80 stations clear of controls at ${width}px (${colorScheme})`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.emulateMedia({ colorScheme });
      await page.goto('/');
      await expect(page.locator('.flow-dot')).toHaveCount(80);
      await overviewVisibility(page);
      await expect(page.locator('.center-workspace > .timeline')).toHaveCount(1);
      await expect(page.locator('.map-panel .timeline')).toHaveCount(0);
      const layout = await page.evaluate(() => {
        const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
        const map = box('.map-canvas'),
          timeline = box('.timeline'),
          tabs = box('.tabbar');
        return {
          height: document.documentElement.scrollHeight,
          mapHeight: map.height,
          ratio: map.width / map.height,
          mapBottom: map.bottom,
          timelineTop: timeline.top,
          timelineBottom: timeline.bottom,
          tabsTop: tabs.top,
          topControlsBottom: Math.max(box('.spatial-modes').bottom, box('.map-toolbar').bottom),
          mapTop: map.top,
        };
      });
      expect(layout.timelineTop).toBeGreaterThan(layout.mapBottom);
      expect(layout.topControlsBottom).toBeLessThanOrEqual(layout.mapTop);
      if (width === 1440) {
        expect(layout.height).toBe(900);
        expect(layout.mapHeight).toBeGreaterThan(530);
        expect(layout.ratio).toBeLessThan(1.3);
      }
      if (width === 390) {
        expect(layout.timelineBottom).toBeLessThan(layout.tabsTop);
        await expect(page.locator('.map-legend .legend-compact')).toBeVisible();
        await expect(page.locator('.map-legend')).toContainText('虚边缺测');
      }
      for (const mode of ['早高峰 07:00–09:00', '晚高峰 17:00–19:00', '单时段演进']) {
        await page.getByRole('button', { name: mode, exact: true }).click();
        await overviewVisibility(page);
      }
      await page.screenshot({ path: testInfo.outputPath('unobstructed-overview.png') });
      await page.getByRole('button', { name: '聚焦主城', exact: true }).click();
      await expect(page.getByTestId('map')).toHaveAttribute('data-animating', 'false');
      await expect(page.getByTestId('map')).toHaveAttribute('data-zoom', '13');
      const city = await page.getByTestId('map').evaluate((n) => ({
        x: Number(n.getAttribute('data-center-x')),
        y: Number(n.getAttribute('data-center-y')),
      }));
      expect(city.x).toBeCloseTo(((120.175 + 180) / 360) * 256, 10);
      expect(city.y).toBeCloseTo(
        ((1 - Math.asinh(Math.tan((30.258 * Math.PI) / 180)) / Math.PI) / 2) * 256,
        10,
      );
      await page.getByRole('button', { name: '全域', exact: true }).click();
      await overviewVisibility(page);
      // Resizing an untouched overview must retain visibility without another Full Extent click.
      await page.setViewportSize({
        width: width === 390 ? 900 : 390,
        height: width === 390 ? 900 : 844,
      });
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await overviewVisibility(page);
    });
  }
}

async function renderedButtonContrast(page: Page, toggle = false) {
  const result = await page.evaluate(async (shouldToggle) => {
    const selector =
      '.view-navigation button[aria-current="page"], .tabbar button[aria-current="page"], .spatial-modes button[aria-pressed="true"], .station-row';
    // Resolve the old colors before changing theme, then inspect the same event turn.
    document.querySelectorAll(selector).forEach((n) => getComputedStyle(n).backgroundColor);
    if (shouldToggle) {
      (document.querySelector('[aria-label="切换深浅色"]') as HTMLButtonElement).click();
      await Promise.resolve(); // React's discrete event commit, not the CSS transition duration.
    }
    const rgba = (color: string) => color.match(/[\d.]+/g)!.map(Number);
    const luminance = (color: number[]) =>
      color.slice(0, 3).reduce((total, value, i) => {
        const s = value / 255;
        return (
          total +
          (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i]
        );
      }, 0);
    const samples = [...document.querySelectorAll(selector)].flatMap((button) => {
      if (!button.getBoundingClientRect().width) return [];
      const style = getComputedStyle(button),
        bg = rgba(style.backgroundColor);
      return [button, ...button.querySelectorAll('span, small')].flatMap((text) => {
        if (
          !text.getBoundingClientRect().width ||
          ![...text.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())
        )
          return [];
        const color = getComputedStyle(text).color,
          fg = rgba(color);
        const a = luminance(
            fg.slice(0, 3).map((v, i) => v * (fg[3] ?? 1) + bg[i] * (1 - (fg[3] ?? 1))),
          ),
          b = luminance(bg);
        return [
          {
            text: text.textContent,
            color,
            background: style.backgroundColor,
            alpha: bg[3] ?? 1,
            transition: style.transitionProperty,
            segment: !button.classList.contains('station-row'),
            ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
          },
        ];
      });
    });
    return { theme: document.documentElement.dataset.theme, samples };
  }, toggle);
  expect(result.samples.length).toBeGreaterThan(0);
  for (const sample of result.samples) {
    expect(sample.alpha).toBe(1);
    expect(sample.transition).not.toMatch(/background|all/);
    expect(sample.ratio, `${result.theme}: ${sample.text}`).toBeGreaterThanOrEqual(4.5);
    if (sample.segment) {
      expect(sample.background).toBe(
        result.theme === 'dark' ? 'rgb(72, 72, 74)' : 'rgb(255, 255, 255)',
      );
      expect(sample.color).toBe(result.theme === 'dark' ? 'rgb(255, 255, 255)' : 'rgb(0, 98, 206)');
      if (result.theme === 'dark') expect(sample.ratio).toBeGreaterThanOrEqual(5.9);
    }
  }
  return result.theme;
}

async function textGeometry(page: Page, selector: string) {
  const result = await page.locator(selector).evaluateAll((nodes) => {
    const texts = nodes
      .map((n) => {
        const r = n.getBoundingClientRect(),
          matrix = (n as SVGTextElement).getScreenCTM()!;
        return {
          text: n.textContent,
          x: r.x,
          y: r.y,
          right: r.right,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
          size: parseFloat(getComputedStyle(n).fontSize) * Math.hypot(matrix.c, matrix.d),
        };
      })
      .filter((t) => t.width && t.height);
    const collisions = texts.flatMap((a, i) =>
      texts
        .slice(i + 1)
        .filter((b) => a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y)
        .map((b) => `${a.text} / ${b.text}`),
    );
    return {
      collisions,
      small: texts.filter((t) => t.size < (innerWidth < 900 ? 11 : 10) - 0.01),
      count: texts.length,
    };
  });
  expect(result.count).toBeGreaterThan(0);
  expect(result.collisions).toEqual([]);
  expect(result.small).toEqual([]);
}

for (const width of [900, 1440, 390]) {
  test(`rendered theme contrast and text collisions at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.locator('.flow-dot')).toHaveCount(80);
    // Enable normal transitions so this catches the original theme-switch ghosting.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    expect(await renderedButtonContrast(page)).toBe('light');
    expect(await renderedButtonContrast(page, true)).toBe('dark');
    expect(await renderedButtonContrast(page, true)).toBe('light');
    for (const dark of [false, true]) {
      if (dark) await renderedButtonContrast(page, true);
      await expect(page.locator('.chart-x-tick')).toHaveText([
        '05:15',
        '09:00',
        '13:00',
        '17:00',
        '23:15',
      ]);
      await textGeometry(page, '.chart-x-tick');
      await textGeometry(page, '.quadrant-panel svg text');
      await expect(page.locator('.quadrant-panel .quad-legend')).toBeVisible();
      await page.getByRole('button', { name: '并列对比 10 / 51', exact: true }).click();
      await page.getByRole('button', { name: /^相似节律/ }).click();
      await textGeometry(page, '.chart-x-tick');
      await textGeometry(page, '.quadrant-panel svg text');
      if (width === 390) {
        const contained = await page.locator('.spatial-modes').evaluate((n) => {
          const outer = n.getBoundingClientRect();
          return [...n.querySelectorAll('button')].every((b) => {
            const box = b.getBoundingClientRect(),
              label = b.querySelector('.spatial-short')!.getBoundingClientRect();
            return (
              box.left >= outer.left + 4 &&
              box.right <= outer.right - 4 &&
              box.top >= outer.top + 4 &&
              box.bottom <= outer.bottom - 4 &&
              label.left >= box.left + 8 &&
              label.right <= box.right - 8
            );
          });
        });
        expect(contained).toBe(true);
      }
      await page.getByRole('button', { name: '早晚潮汐对比', exact: true }).click();
      if (width === 390) await page.getByRole('button', { name: '展开站点边栏' }).click();
      await page.getByRole('searchbox').fill('79');
      await page.locator('.station-row[data-node="79"]').click();
      await page.mouse.move(0, 0);
      await textGeometry(page, '.tide-chart svg text');
      await expect(page.locator('.tide-chart .quad-legend')).toBeVisible();
      await expect(page.locator('.quad-callout')).toHaveCount(0);
      const hierarchy = await page.locator('.tide-chart svg').evaluate((svg) => {
        const style = (selector: string) => getComputedStyle(svg.querySelector(selector)!);
        const zero = style('.quad-zero-axes');
        const minor = style('.quad-minor-grid path:not(.secondary)');
        const secondary = style('.quad-minor-grid .secondary');
        const watermark = style('.quad-watermark');
        const title = style('.quad-axis-title');
        return {
          zero: [parseFloat(zero.strokeWidth), Number(zero.opacity)],
          minor: [parseFloat(minor.strokeWidth), Number(minor.opacity)],
          secondary: [parseFloat(secondary.strokeWidth), Number(secondary.opacity)],
          dashed: secondary.strokeDasharray,
          border: parseFloat(style('.quadrant-bg').strokeWidth),
          watermarkOpacity: Number(watermark.opacity),
          watermarkWeight: Number(watermark.fontWeight),
          titleWeight: Number(title.fontWeight),
          titleOpacity: Number(title.opacity),
          axisColor: zero.stroke,
          labelColor: title.fill,
        };
      });
      expect(hierarchy.zero).toEqual([1.5, 0.52]);
      expect(hierarchy.minor).toEqual([0.35, 0.14]);
      expect(hierarchy.secondary).toEqual([0.45, 0.22]);
      expect(hierarchy.dashed).not.toBe('none');
      expect(hierarchy.border).toBe(0.5);
      expect(hierarchy.axisColor).toBe(hierarchy.labelColor);
      expect(hierarchy.watermarkOpacity).toBe(dark ? 0.5 : 0.44);
      expect(hierarchy.watermarkOpacity).toBeLessThan(hierarchy.titleOpacity);
      expect(hierarchy.watermarkWeight).toBeLessThan(hierarchy.titleWeight);
      await page.emulateMedia({ contrast: 'more' });
      const contrastOpacity = await page
        .locator('.tide-chart .quad-watermark')
        .first()
        .evaluate((n) => Number(getComputedStyle(n).opacity));
      expect(contrastOpacity).toBeGreaterThan(hierarchy.watermarkOpacity);
      await page.emulateMedia({ contrast: 'no-preference' });
      const svg = page.locator('.tide-chart svg');
      const svgBox = (await svg.boundingBox())!;
      expect(svgBox.width / svgBox.height).toBeCloseTo(322 / 345, 2);
      if (width >= 900) {
        const chart = (await page.locator('.tide-chart').boundingBox())!;
        const layout = (await page.locator('.tide-layout').boundingBox())!;
        expect(chart.y + chart.height).toBeLessThanOrEqual(layout.y + layout.height);
      }
      await svg.scrollIntoViewIfNeeded();
      for (const [x, y] of [
        [36, 36],
        [165, 165],
        [230, 132.5],
        [294, 294],
      ]) {
        const p = await svg.evaluate(
          (n, point) => {
            const p = new DOMPoint(...point).matrixTransform((n as SVGSVGElement).getScreenCTM()!);
            return { x: p.x, y: p.y };
          },
          [x, y],
        );
        await page.mouse.move(p.x, p.y);
        await expect(page.locator('.quad-crosshair')).toBeVisible();
        await textGeometry(page, '.tide-chart svg text');
        const readouts = page.locator('.quad-x-readout, .quad-y-readout');
        await expect(readouts).toHaveCount(2);
        const contained = await readouts.evaluateAll((nodes) =>
          nodes.every((n) => {
            const rect = n.querySelector('rect')!.getBoundingClientRect();
            const svg = (n as SVGGElement).ownerSVGElement!.getBoundingClientRect();
            const b = n.querySelector('text')!.getBoundingClientRect();
            return (
              rect.left >= svg.left &&
              rect.right <= svg.right &&
              rect.top >= svg.top &&
              rect.bottom <= svg.bottom &&
              b.left >= rect.left + 1 &&
              b.right <= rect.right - 1 &&
              b.top >= rect.top + 1 &&
              b.bottom <= rect.bottom - 1
            );
          }),
        );
        expect(contained).toBe(true);
      }
      await page.getByRole('searchbox').fill('');
      if (width === 390) await page.getByRole('button', { name: '折叠站点边栏' }).click();
      await page.getByRole('button', { name: '空间工作台', exact: true }).click();
      await page.getByRole('button', { name: '凤起路 节点 10', exact: true }).press('Enter');
    }
  });
}

async function touchTargets(page: Page) {
  const undersized = await page
    .locator(
      'button:visible, select:visible, input:not([type="checkbox"]):visible, .chart-options label:visible',
    )
    .evaluateAll((nodes) =>
      nodes.flatMap((node) => {
        const r = node.getBoundingClientRect();
        return r.width < 44 || r.height < 44
          ? [
              {
                name: node.getAttribute('aria-label') ?? node.textContent,
                width: r.width,
                height: r.height,
              },
            ]
          : [];
      }),
    );
  expect(undersized).toEqual([]);
}

for (const width of [1440, 390]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    for (const reduced of [false, true]) {
      test(`Apple layout ${width} ${colorScheme} ${reduced ? 'reduced media' : 'standard media'}`, async ({
        page,
        context,
      }) => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setEmulatedMedia', {
          features: [
            { name: 'prefers-color-scheme', value: colorScheme },
            { name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' },
            { name: 'prefers-reduced-transparency', value: reduced ? 'reduce' : 'no-preference' },
          ],
        });
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('console', (m) => {
          if (m.type() === 'error') errors.push(m.text());
        });
        page.on('requestfailed', (r) => errors.push(r.url()));
        page.on('response', (r) => {
          if (r.status() >= 400) errors.push(r.url());
        });
        await page.route('**/*', (route) => {
          if (new URL(route.request().url()).origin !== 'http://127.0.0.1:4173') {
            errors.push(route.request().url());
            return route.abort();
          }
          return route.continue();
        });
        await page.goto('/');
        await expect(page.locator('.flow-dot')).toHaveCount(80);
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
        await renderedButtonContrast(page);
        expect(await page.evaluate(() => localStorage.getItem('h2-theme'))).toBeNull();
        await expect(page.getByTestId('tiles').locator('image').first()).toHaveAttribute(
          'href',
          new RegExp(colorScheme),
        );
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        await expect(page.locator(width === 390 ? '.tabbar' : '.view-navigation')).toBeVisible();
        const contents = page.locator(
          '.station-band, .station-detail, .quadrant-panel, .station-row',
        );
        expect(
          await contents.evaluateAll((nodes) =>
            nodes.every(
              (n) =>
                getComputedStyle(n).backdropFilter === 'none' && !n.classList.contains('glass'),
            ),
          ),
        ).toBe(true);
        if (reduced) {
          expect(
            await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches),
          ).toBe(true);
          const materials = await page.locator('.glass:visible').evaluateAll((nodes) =>
            nodes.map((n) => {
              const style = getComputedStyle(n);
              return { filter: style.backdropFilter, color: style.backgroundColor };
            }),
          );
          expect(
            materials.every(
              (s) =>
                s.filter === 'none' &&
                s.color === (colorScheme === 'dark' ? 'rgb(28, 28, 30)' : 'rgb(255, 255, 255)'),
            ),
          ).toBe(true);
          await expect(page.getByTestId('time-label')).toContainText('实测');
        }
        if (width === 390) {
          await touchTargets(page);
          const bar = (await page.locator('.tabbar').boundingBox())!;
          expect(bar.y + bar.height).toBeLessThanOrEqual(834);
        }
        if (width === 390) {
          const timeline = (await page.locator('.timeline').boundingBox())!;
          const tabs = (await page.locator('.tabbar').boundingBox())!;
          expect(timeline.y + timeline.height).toBeLessThan(tabs.y);
          await page.getByRole('button', { name: '展开站点边栏' }).click();
          await touchTargets(page);
        }
        const before = (await page.getByTestId('map').boundingBox())!.width;
        await page.getByRole('button', { name: '折叠站点边栏' }).click();
        await expect(page.locator('.station-index')).toBeHidden();
        if (width === 1440)
          expect((await page.getByTestId('map').boundingBox())!.width).toBeGreaterThan(before);
        await page.getByRole('button', { name: '展开站点边栏' }).click();
        await page.getByRole('button', { name: '来源与质量…', exact: true }).click();
        await expect(page.locator('dialog.sheet .grabber')).toBeVisible();
        await expect(page.getByRole('dialog')).toContainText('10 / 51 是独立统计节点');
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(page.getByRole('button', { name: '来源与质量…', exact: true })).toBeFocused();
        for (const name of ['80×73 热力图', '早晚潮汐对比', '日历与数据透明', '空间工作台']) {
          await page.getByRole('button', { name, exact: true }).click();
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
          if (width === 390) await touchTargets(page);
        }
        await page.getByRole('button', { name: '切换深浅色' }).click();
        const chosen = colorScheme === 'dark' ? 'light' : 'dark';
        await expect(page.locator('html')).toHaveAttribute('data-theme', chosen);
        await expect(page.getByTestId('tiles').locator('image').first()).toHaveAttribute(
          'href',
          new RegExp(chosen),
        );
        await page.waitForLoadState('networkidle');
        await page.reload();
        await expect(page.locator('html')).toHaveAttribute('data-theme', chosen);
        await page.waitForLoadState('networkidle');
        expect(await page.evaluate(() => localStorage.getItem('h2-theme'))).toBe(chosen);
        const smallLabels = await page.locator('svg text:visible').evaluateAll((nodes) =>
          nodes.flatMap((node) => {
            const matrix = (node as SVGTextElement).getScreenCTM()!;
            const size =
              parseFloat(getComputedStyle(node).fontSize) * Math.hypot(matrix.c, matrix.d);
            return size < (innerWidth < 900 ? 11 : 10) - 0.01
              ? [{ text: node.textContent, size }]
              : [];
          }),
        );
        expect(smallLabels).toEqual([]);
        expect(errors).toEqual([]);
      });
    }
  }
}

test('system appearance remains live until overridden; reduced motion pauses playback; contrast and focus remain explicit', async ({
  page,
  context,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await expect(page.locator('.flow-dot')).toHaveCount(80);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByTestId('tiles').locator('image').first()).toHaveAttribute('href', /dark/);
  await page.getByRole('button', { name: '播放', exact: true }).click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.getByRole('button', { name: '播放', exact: true })).toBeVisible();
  await expect(page.getByTestId('time-label')).toContainText('实测');
  const time = await page.getByRole('slider', { name: '时间轴' }).inputValue();
  await page.waitForTimeout(250);
  expect(await page.getByRole('slider', { name: '时间轴' }).inputValue()).toBe(time);
  await page.getByRole('button', { name: '切换深浅色' }).click();
  await page.emulateMedia({ colorScheme: 'light' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-contrast', value: 'more' }],
  });
  expect(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--label-2').trim(),
    ),
  ).toBe('#000000');
  await page.keyboard.press('Tab');
  expect(
    await page.locator(':focus-visible').evaluate((n) => getComputedStyle(n).outlineWidth),
  ).toBe('3px');
});

for (const theme of ['light', 'dark'] as const) {
  test(`core semantic contrast >= 4.5:1 (${theme})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/');
    await expect(page.locator('.flow-dot')).toHaveCount(80);
    const ratios = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const rgba = (name: string) => {
        const raw = root.getPropertyValue(name).trim();
        if (raw.startsWith('#'))
          return [...[1, 3, 5].map((i) => parseInt(raw.slice(i, i + 2), 16)), 1];
        return raw.match(/[\d.]+/g)!.map(Number);
      };
      const over = (a: number[], b: number[]) =>
        a.slice(0, 3).map((v, i) => v * (a[3] ?? 1) + b[i] * (1 - (a[3] ?? 1)));
      const luminance = (rgb: number[]) =>
        rgb.slice(0, 3).reduce((v, c, i) => {
          const s = c / 255;
          return (
            v +
            (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i]
          );
        }, 0);
      const ratio = (a: number[], b: number[]) => {
        const x = luminance(a),
          y = luminance(b);
        return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
      };
      const pairs = ['--bg', '--bg-grouped', '--bg-cell', '--fill-2'].flatMap((bg) =>
        ['--label', '--label-2', '--accent-text', '--in', '--out'].map((fg) => ({
          pair: `${fg} / ${bg}`,
          ratio: ratio(over(rgba(fg), rgba(bg)), rgba(bg)),
        })),
      );
      for (const fg of ['--geo-water', '--geo-district'])
        pairs.push({ pair: `${fg} / --map`, ratio: ratio(rgba(fg), rgba('--map')) });
      pairs.push({
        pair: 'white / --accent-fill',
        ratio: ratio([255, 255, 255], rgba('--accent-fill')),
      });
      // Verify glass against its least favorable possible backdrop, including map tiles.
      const glass = over(
        rgba('--glass'),
        root.colorScheme === 'dark' ? [255, 255, 255] : [0, 0, 0],
      );
      for (const fg of ['--label', '--label-2', '--accent-text'])
        pairs.push({ pair: `${fg} / glass`, ratio: ratio(over(rgba(fg), glass), glass) });
      return pairs;
    });
    await testInfo.attach('semantic-contrast', {
      body: JSON.stringify(ratios, null, 2),
      contentType: 'application/json',
    });
    for (const pair of ratios) expect(pair.ratio, pair.pair).toBeGreaterThanOrEqual(4.5);
    await expect(page.locator('.primary')).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(page.locator('.primary')).toHaveCSS(
      'background-color',
      theme === 'dark' ? 'rgb(9, 116, 223)' : 'rgb(0, 113, 236)',
    );
  });
}
