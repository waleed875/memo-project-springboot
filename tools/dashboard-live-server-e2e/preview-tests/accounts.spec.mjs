import { verifyAuditLogs } from './audit-logs.mjs';
import { verifyReportIdentity } from './report-identity.mjs';
import { verifyReportExports } from './report-exports.mjs';
import { test, expect } from '@playwright/test';
import { seedOwnership, verifyOwnership, verifyGuestOwnership } from './note-ownership.mjs';
import { seedMasterCatalog, verifyMasterCatalog, verifyGuestCatalog } from './master-catalog.mjs';
import { verifyMasterCrud } from './master-crud.mjs';
import { verifyMasterFields } from './master-fields.mjs';
import { verifyAnalyticsAdmin, verifyAnalyticsDenied } from './analytics.mjs';
import { seedReviewNotes, verifyReviewHome, verifyGuestReviewHome } from './review-home.mjs';

const username = 'مدخل.تجريبي';
const initial = 'CI-Only-Browser-Initial-12345';
const rotated = 'CI-Only-Browser-Rotated-12345';
const reset = 'CI-Only-Browser-Reset-12345';
const finalPassword = 'CI-Only-Browser-Final-12345';
const adminPassword = 'CI-Only-Preview-Admin-Pass-12345';
const row = (page, name) => page.getByRole('row').filter({
  has: page.getByRole('cell', { name, exact: true }),
});
const save = page => page.getByRole('button', { name: 'حفظ بيانات المستخدم', exact: true });
const session = async page => {
  const response = await page.request.get('/api/admin/session');
  expect(response.ok()).toBeTruthy();
  return response.json();
};
const expectRole = async (page, role) => {
  await expect.poll(async () => {
    const s = await session(page);
    return s.authenticated ? s.role : null;
  }).toBe(role);
};
async function login(page, name, password) {
  await page.goto('/?view=admin');
  const submit = async () => {
    await page.getByLabel('اسم المستخدم', { exact: true }).fill(name);
    await page.getByLabel('كلمة المرور', { exact: true }).fill(password);
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/admin/login' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'تسجيل الدخول', exact: true }).click();
    return response;
  };
  let response = await submit();
  // The preceding curl smoke and this browser share the real proxy address.
  // Respect the server's 10-attempt/minute window rather than weakening it
  // or forging client addresses. Allow one bounded retry, only for HTTP 429.
  if (response.status() === 429) {
    const retryAfter = response.headers()['retry-after'];
    expect(retryAfter).toMatch(/^\d+$/);
    const seconds = Number(retryAfter);
    expect(seconds).toBeGreaterThanOrEqual(1);
    expect(seconds).toBeLessThanOrEqual(60);
    expect((await session(page)).authenticated).toBe(false);
    console.log('Authentication rate limit reached; respecting Retry-After:', seconds);
    // The server rounds the remaining duration down to whole seconds.
    await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
    await expect(page.getByRole('button', { name: 'تسجيل الدخول', exact: true })).toBeEnabled();
    response = await submit();
    expect(response.status(), 'authentication must resume after Retry-After').not.toBe(429);
  }
  return response;
}
async function rotate(page, password) {
  await expect(page.getByText('يجب عليك تعيين كلمة مرور جديدة لحسابك للمتابعة لأسباب أمنية.')).toBeVisible();
  await page.getByPlaceholder('كلمة مرور من اختيارك').fill(password);
  await page.getByPlaceholder('أعد إدخال كلمة المرور').fill(password);
  await page.getByRole('button', { name: 'حفظ والدخول' }).click();
}
async function denyAdmin(page) {
  await expect(page.getByRole('alert')).toHaveText('ليس لديك صلاحية الوصول إلى لوحة الإدارة.');
  await expect(page.getByRole('button', { name: '+ إضافة مستخدم جديد', exact: true })).toHaveCount(0);
  expect((await page.request.get('/api/admin/users')).status()).toBe(403);
  expect((await page.request.get('/api/admin/roles')).status()).toBe(403);
}
// Reuse authenticated browser contexts: no duplicate account provisioning or
// login attempts. A separate tab leaves the administrator's stale-list
// regression fixture untouched.
async function verifySystemStatus(ownerPage, role) {
  await test.step('system status: ' + role, async () => {
    const page = await ownerPage.context().newPage();
    try {
      const field = name => page.locator('dl > div').filter({
        has: page.getByText(name, { exact: true }),
      }).locator('dd');
      const expectResponses = async action => {
        const health = page.waitForResponse(r =>
          new URL(r.url()).pathname === '/api/system/health' && r.request().method() === 'GET');
        const details = page.waitForResponse(r =>
          new URL(r.url()).pathname === '/api/admin/system-status' && r.request().method() === 'GET');
        await action();
        const [healthResponse, detailsResponse] = await Promise.all([health, details]);
        expect(healthResponse.status()).toBe(200);
        expect(await healthResponse.json()).toEqual({ backend: 'UP' });
        expect(detailsResponse.status()).toBe(role === 'ADMIN' ? 200 : role === 'GUEST' ? 401 : 403);
        if (role === 'ADMIN') {
          // An exact response contract prevents accidentally exposing new
          // connection credentials or internal diagnostics.
          expect(await detailsResponse.json()).toEqual({
            backend: 'UP', database: 'CONNECTED', databaseVersion: '070',
            expectedDatabaseVersion: '070', migrations: 'CURRENT', versionRelation: 'MATCHING',
          });
          await expect(field('قاعدة البيانات')).toHaveText('متصلة');
          await expect(field('إصدار قاعدة البيانات')).toHaveText('070');
          await expect(field('إصدار المخطط المتوقع')).toHaveText('070');
          await expect(field('الترحيلات')).toHaveText('الإصدار مطابق');
        } else {
          // Chromium DevTools may not retain a body for empty 401/403
          // responses. Check the actual browser response status above and
          // verify its empty HTTP contract using the same cookie jar.
          const denied = await page.request.get('/api/admin/system-status');
          expect(denied.status()).toBe(role === 'GUEST' ? 401 : 403);
          expect(await denied.text()).toBe('');
          await expect(field('قاعدة البيانات')).toHaveText('يتطلب صلاحية المدير');
          for (const label of ['إصدار قاعدة البيانات', 'إصدار المخطط المتوقع', 'الترحيلات']) {
            await expect(field(label)).toHaveText('—');
          }
          await expect(page.getByText(role === 'GUEST'
            ? 'سجّل الدخول بصلاحية مدير النظام لعرض حالة قاعدة البيانات والترحيلات.'
            : 'هذه المعلومات متاحة لمدير النظام فقط.', { exact: true })).toBeVisible();
        }
        await expect(field('الخادم الخلفي')).toHaveText('متصل');
      };
      await expectResponses(() => page.goto('/?systemStatus=1'));
      await expect(page.getByRole('heading', { name: 'حالة النظام', exact: true })).toBeVisible();
      await expectResponses(() => page.getByRole('button', { name: 'تحديث الحالة', exact: true }).click());
      await page.getByRole('button', { name: 'العودة', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'حالة النظام', exact: true })).toHaveCount(0);
      if (role === 'GUEST') {
        await expect(page.getByRole('button', { name: 'تسجيل الدخول', exact: true })).toBeVisible();
        expect((await session(page)).authenticated).toBe(false);
      } else {
        await expectRole(page, role);
        await expect(page.getByRole('heading', {
          name: 'نظام تدقيق المذكرات والرقابة والتفتيش الصناعي', exact: true,
        })).toBeVisible();
      }
    } finally {
      await page.close();
    }
  });
}

async function edit(page, change) {
  await row(page, username).getByRole('button', { name: 'تعديل', exact: true }).click();
  await change(page.locator('form').filter({ has: save(page) }));
  await save(page).click();
  await expect(save(page)).toHaveCount(0);
}

test('real Docker preview: account lifecycle, system status, memo ownership, master catalog, analytics, review queue and home through the Arabic React UI', async ({ browser, page }) => {
  test.setTimeout(300000);
  expect((await page.request.get('/api/admin/users')).status()).toBe(401);
  await verifySystemStatus(page, 'GUEST');
  await verifyAnalyticsDenied(page, 'GUEST');
  await login(page, 'admin', adminPassword);
  await expectRole(page, 'ADMIN');
  await expect(row(page, 'admin')).toBeVisible();
  await verifySystemStatus(page, 'ADMIN');

  await page.getByRole('button', { name: '+ إضافة مستخدم جديد', exact: true }).click();
  const form = page.locator('form').filter({ has: save(page) });
  await form.locator('input[type=text]').nth(0).fill(username);
  await form.locator('input[type=text]').nth(1).fill('Browser CI Entry');
  const entryOption = form.locator('select option').filter({ hasText: '(DATA_ENTRY)' });
  await expect(entryOption).toHaveCount(1);
  await form.locator('select').selectOption(await entryOption.getAttribute('value'));
  await form.locator('input[type=password]').fill(initial);
  await save(page).click();
  await expect(row(page, username)).toContainText('مطلوب التغيير عند الدخول');

  const entryContext = await browser.newContext({ baseURL: 'http://127.0.0.1:8081' });
  try {
    const entry = await entryContext.newPage();
    await login(entry, username, initial);
    await rotate(entry, rotated);
    await expectRole(entry, 'DATA_ENTRY');
    await denyAdmin(entry);
    await verifySystemStatus(entry, 'DATA_ENTRY');
    const fixtures = await seedOwnership(page, entry);
    await verifyOwnership(page, 'ADMIN', fixtures);
    await verifyOwnership(entry, 'DATA_ENTRY', fixtures);
    await verifyAuditLogs(page, entry, browser, fixtures);
    await verifyGuestOwnership(browser, fixtures);
    const catalog = await seedMasterCatalog(page, fixtures.company);
    await verifyMasterCatalog(page, 'ADMIN', catalog);
    await verifyMasterCrud(page);
    await verifyMasterCatalog(entry, 'DATA_ENTRY', catalog);
    await verifyGuestCatalog(browser, catalog);
    await verifyAnalyticsAdmin(page, catalog);
    await verifyAnalyticsDenied(entry, 'DATA_ENTRY');
    await verifyReportIdentity(page, entry, browser);
    await verifyReportExports(page, entry, browser, fixtures);
    const reviewNotes = await seedReviewNotes(page, entry, catalog);
    await verifyReviewHome(page, 'ADMIN', reviewNotes);
    await verifyReviewHome(entry, 'DATA_ENTRY', reviewNotes);
    await verifyGuestReviewHome(browser, reviewNotes);

    // Deliberately do not refresh the admin list after the user rotates the password.
    // The stale row still reports a pending change; editing must not request it again.
    await expect(row(page, username)).toContainText('مطلوب التغيير عند الدخول');
    await edit(page, async f => {
      await expect(f.locator('#userMustChangeCheck')).not.toBeChecked();
      await f.locator('input[type=text]').nth(1).fill('Browser CI Edited');
      await f.locator('#userActiveCheck').uncheck();
    });
    await expect(row(page, username)).toContainText('معطل');
    await expect(row(page, username)).toContainText('Browser CI Edited');
    await expect(row(page, username)).not.toContainText('مطلوب التغيير عند الدخول');
    await expect.poll(async () => (await session(entry)).authenticated).toBe(false);
    await entry.reload();
    await expect(entry.getByRole('button', { name: 'تسجيل الدخول', exact: true })).toBeVisible();
    const denied = await login(entry, username, rotated);
    expect(denied.status()).toBe(401);
    await expect(entry.getByRole('button', { name: 'تسجيل الدخول', exact: true })).toBeEnabled();
    expect((await session(entry)).authenticated).toBe(false);

    await edit(page, async f => {
      await f.locator('#userActiveCheck').check();
      const option = f.locator('select option').filter({ hasText: '(REVIEWER)' });
      await f.locator('select').selectOption(await option.getAttribute('value'));
    });
    await expect(row(page, username)).toContainText('نشط');
    const reviewerLogin = await login(entry, username, rotated);
    expect(reviewerLogin.status()).toBe(200);
    expect(await reviewerLogin.json()).toMatchObject({ authenticated: true, role: 'REVIEWER' });
    await expectRole(entry, 'REVIEWER');
    await denyAdmin(entry);
    await verifySystemStatus(entry, 'REVIEWER');
    await verifyOwnership(entry, 'REVIEWER', fixtures);
    await verifyMasterCatalog(entry, 'REVIEWER', catalog);
    await verifyAnalyticsDenied(entry, 'REVIEWER');
    await verifyReviewHome(entry, 'REVIEWER', reviewNotes);

    await edit(page, async f => {
      const option = f.locator('select option').filter({ hasText: '(VIEWER)' });
      await f.locator('select').selectOption(await option.getAttribute('value'));
    });
    await expect.poll(async () => (await session(entry)).authenticated).toBe(false);
    const viewerLogin = await login(entry, username, rotated);
    expect(viewerLogin.status()).toBe(200);
    expect(await viewerLogin.json()).toMatchObject({ authenticated: true, role: 'VIEWER' });
    await expectRole(entry, 'VIEWER');
    await denyAdmin(entry);
    await verifySystemStatus(entry, 'VIEWER');
    await verifyOwnership(entry, 'VIEWER', fixtures);
    await verifyMasterCatalog(entry, 'VIEWER', catalog);
    await verifyAnalyticsDenied(entry, 'VIEWER');
    await verifyReviewHome(entry, 'VIEWER', reviewNotes);

    await row(page, username).getByRole('button', { name: 'إعادة تعيين كلمة المرور', exact: true }).click();
    await page.getByPlaceholder('كلمة مرور من اختيارك').fill(reset);
    const dialog = page.waitForEvent('dialog');
    const click = page.getByRole('button', { name: 'تأكيد التعيين' }).click();
    const notice = await dialog;
    const message = notice.message();
    await notice.accept();
    await click;
    expect(message).toContain('تم إعادة تعيين كلمة المرور بنجاح');
    await expect(row(page, username)).toContainText('مطلوب التغيير عند الدخول');
    await expect.poll(async () => (await session(entry)).authenticated).toBe(false);
    await login(entry, username, reset);
    await rotate(entry, finalPassword);
    await expectRole(entry, 'VIEWER');
    await denyAdmin(entry);
    // Run after all fixed catalog and dashboard fixture assertions.
    await verifyMasterFields(page, catalog);
  } finally {
    await entryContext.close();
  }

  // The original bootstrap administrator is the sole usable ADMIN.
  await row(page, 'admin').getByRole('button', { name: 'تعديل', exact: true }).click();
  await page.locator('#userActiveCheck').uncheck();
  const dialog = page.waitForEvent('dialog');
  const click = save(page).click();
  const warning = await dialog;
  const message = warning.message();
  await warning.accept();
  await click;
  expect(message).toContain('آخر مدير');
  await page.getByRole('button', { name: 'إلغاء', exact: true }).click();
  await expect(row(page, 'admin')).toContainText('نشط');
  await expectRole(page, 'ADMIN');
});
