import { test, expect } from '@playwright/test';

test('rapid zoom keeps decoded coverage, active theme tiles and placed labels', async ({
  page,
}) => {
  await page.route('**/tiles/**/*.jpg', async (route) => {
    if (/\/(12|13|14)\//.test(route.request().url()))
      await new Promise((resolve) => setTimeout(resolve, 450));
    await route.continue();
  });
  await page.goto('/');
  await expect(page.getByTestId('map')).toHaveAttribute('data-ready', 'true');
  const settled = async () => {
    await expect(page.getByTestId('map')).toHaveAttribute('data-animating', 'false');
    await expect(page.locator('[data-tile-role="target"][data-decoded="false"]')).toHaveCount(0);
    await expect(page.locator('[data-tile-role="fallback"]')).toHaveCount(0);
  };
  await settled();
  // Each probe starts inside a decoded tile. Retain its coverage whenever it stays on screen.
  await page.evaluate(() => {
    const map = document.querySelector<HTMLElement>('[data-testid="map"]')!;
    const root = map.querySelector('svg')!;
    const bounds = root.getBoundingClientRect();
    const scale = 2 ** Number(map.dataset.zoom);
    const probes = [...map.querySelectorAll<SVGImageElement>('image')].map((tile) => ({
      x:
        Number(map.dataset.centerX) +
        (tile.x.baseVal.value + tile.width.baseVal.value / 2 - bounds.width / 2) / scale,
      y:
        Number(map.dataset.centerY) +
        (tile.y.baseVal.value + tile.height.baseVal.value / 2 - bounds.height / 2) / scale,
    }));
    const report = {
      frames: 0,
      buffered: 0,
      failures: [] as string[],
      running: true,
      coverage: true,
    };
    Object.assign(window, { zoomReport: report });
    const frame = () => {
      if (!report.running) return;
      report.frames++;
      const images = [...map.querySelectorAll<SVGImageElement>('image')];
      const visible = images.filter((n) => getComputedStyle(n).visibility !== 'hidden');
      if (visible.some((n) => n.dataset.tileRole === 'fallback')) report.buffered++;
      const theme = document.documentElement.dataset.theme;
      if (images.some((n) => !n.getAttribute('href')!.includes(`/tiles/${theme}/`)))
        report.failures.push('theme');
      if (visible.some((n) => n.dataset.decoded !== 'true')) report.failures.push('undecoded');
      const s = 2 ** Number(map.dataset.zoom);
      for (const probe of probes) {
        const x = (probe.x - Number(map.dataset.centerX)) * s + bounds.width / 2;
        const y = (probe.y - Number(map.dataset.centerY)) * s + bounds.height / 2;
        if (
          report.coverage &&
          x > 1 &&
          y > 1 &&
          x < bounds.width - 1 &&
          y < bounds.height - 1 &&
          !visible.some(
            (n) =>
              x >= n.x.baseVal.value &&
              x <= n.x.baseVal.value + n.width.baseVal.value &&
              y >= n.y.baseVal.value &&
              y <= n.y.baseVal.value + n.height.baseVal.value,
          )
        )
          report.failures.push('coverage');
      }
      const labels = [...map.querySelectorAll('.geo-labels text')]
        .map((n) => n.getBoundingClientRect())
        .filter((r) => r.width && r.height);
      const obstacles = [
        ...map.querySelectorAll(
          '.station-labels text, .flow-dot, .map-coordinate, .map-zoom, .map-legend, .attribution',
        ),
      ].map((n) => n.getBoundingClientRect());
      labels.forEach((r, i) => {
        if (
          [...labels.slice(i + 1), ...obstacles].some(
            (b) => r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top,
          )
        )
          report.failures.push('collision');
      });
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  await page.getByRole('button', { name: '聚焦主城', exact: true }).click();
  await settled();
  const box = (await page.getByTestId('map').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (const delta of [-700, 550, -500, 400]) {
    await page.mouse.wheel(0, delta);
    await page.waitForTimeout(60);
  }
  await page.getByRole('button', { name: '全域', exact: true }).click();
  await settled();
  // A cold theme intentionally starts with vector fallback, never stale-theme imagery.
  await page.evaluate(() => {
    (window as unknown as { zoomReport: { coverage: boolean } }).zoomReport.coverage = false;
  });
  await page.getByRole('button', { name: '切换深浅色' }).click();
  await settled();
  await page.evaluate(() => {
    (window as unknown as { zoomReport: { coverage: boolean } }).zoomReport.coverage = true;
  });
  await page.getByRole('button', { name: '聚焦主城', exact: true }).click();
  await settled();
  await page.getByRole('button', { name: '全域', exact: true }).click();
  await settled();
  const report = await page.evaluate(() => {
    const report = (
      window as unknown as {
        zoomReport: { running: boolean; frames: number; buffered: number; failures: string[] };
      }
    ).zoomReport;
    report.running = false;
    return report;
  });
  expect(report.frames).toBeGreaterThan(10);
  expect(report.buffered).toBeGreaterThan(0);
  expect([...new Set(report.failures)]).toEqual([]);
});
