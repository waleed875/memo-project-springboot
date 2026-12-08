import { test, expect } from '@playwright/test';

function expectStaticProtection(response) {
  const headers = response.headers();
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-frame-options']).toBe('SAMEORIGIN');
  expect(headers['referrer-policy']).toBe('no-referrer');
  expect(headers['content-security-policy']).toBe("base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self'");
}

test('static Nginx security headers do not break frontend or protected API', async ({ page }) => {
  expect(process.env.GITHUB_ACTIONS).toBe('true');
  const index = await page.request.get('/');
  expect(index.status()).toBe(200);
  expectStaticProtection(index);
  expect(index.headers()['content-type']).toContain('text/html');
  const html = await index.text();
  const script = html.match(/<script[^>]*src="(\/assets\/[^"]+\.js)"/)?.[1];
  expect(script).toBeTruthy();
  const asset = await page.request.get(script);
  expect(asset.status()).toBe(200);
  expectStaticProtection(asset);
  expect(asset.headers()['content-type']).toMatch(/javascript/);

  // The special PDF.js worker location must not lose headers on errors
  // or turn a missing module into the SPA's HTML fallback.
  const missingWorker = await page.request.get('/assets/nonexistent-security-probe.mjs');
  expect(missingWorker.status()).toBe(404);
  expectStaticProtection(missingWorker);

  const protectedApi = await page.request.get('/api/admin/users');
  expect(protectedApi.status()).toBe(401);
  expect(await protectedApi.text()).toBe('');
  const health = await page.request.get('/api/system/health');
  expect(health.status()).toBe(200);
  expect(await health.json()).toEqual({ backend: 'UP' });

  await page.goto('/?view=admin');
  await expect(page.getByRole('button', { name: 'تسجيل الدخول', exact: true })).toBeVisible();
});
