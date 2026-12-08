import { test, expect } from '@playwright/test';

function expectStaticProtection(response) {
  const headers = response.headers();
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-frame-options']).toBe('SAMEORIGIN');
  expect(headers['referrer-policy']).toBe('no-referrer');
  expect(headers['content-security-policy']).toBe("default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: blob: https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self' blob:; frame-src 'self' blob:; media-src 'self' blob:");
}

test('static Nginx security headers do not break frontend or protected API', async ({ page }) => {
  expect(process.env.GITHUB_ACTIONS).toBe('true');
  const index = await page.request.get('/');
  expect(index.status()).toBe(200);
  expectStaticProtection(index);
  expect(index.headers()['content-type']).toContain('text/html');
  expect(index.headers()['cache-control']).toContain('no-cache');
  const html = await index.text();
  expect(html).not.toContain('fonts.googleapis.com');
  expect(html).not.toContain('fonts.gstatic.com');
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
  const login = page.getByRole('button', { name: 'تسجيل الدخول', exact: true });
  await expect(login).toBeVisible();
  const fonts = await page.evaluate(async () => {
    const regular = await document.fonts.load('400 15px "ITF Qomra Arabic"', 'اختبار الخط');
    const bold = await document.fonts.load('600 15px "ITF Qomra Arabic"', 'اختبار الخط');
    return {regular:regular.some(f=>f.status==='loaded'),bold:bold.some(f=>f.status==='loaded')};
  });
  expect(fonts).toEqual({regular:true,bold:true});
  await expect(login).toHaveCSS('font-family', /ITF Qomra Arabic/);
});

test('enforced CSP blocks inline scripts in the actual browser', async ({ page }) => {
  expect(process.env.GITHUB_ACTIONS).toBe('true');
  await page.goto('/?view=admin');
  await expect(page.getByRole('button', { name: 'تسجيل الدخول', exact: true })).toBeVisible();
  const result = await page.evaluate(() => new Promise(resolve => {
    const timer = setTimeout(() => resolve({ timedOut: true }), 5000);
    window.addEventListener('securitypolicyviolation', function handler(event) {
      if (event.blockedURI !== 'inline' || !event.effectiveDirective.startsWith('script-src')) return;
      clearTimeout(timer);
      window.removeEventListener('securitypolicyviolation', handler);
      resolve({ disposition: event.disposition, directive: event.effectiveDirective, executed: document.documentElement.dataset.memoCspProbe });
    });
    const probe = document.createElement('script');
    probe.textContent = "document.documentElement.dataset.memoCspProbe = 'executed'";
    document.head.appendChild(probe);
    probe.remove();
  }));
  expect(result.disposition).toBe('enforce');
  expect(result.directive).toMatch(/^script-src/);
  expect(result.executed).toBeUndefined();
});
