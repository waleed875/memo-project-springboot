import { expect, test } from '@playwright/test';

const snapshotPath = '/api/dashboard/snapshot';
const lookupsPath = '/api/dashboard/lookups';
const unavailable = 'التحليلات البيانية متاحة لمدير النظام فقط في هذه المرحلة.';
const unsupported = ['/api/dashboard/review-queue', '/api/dashboard/company-monthly'];

async function json(page, path) {
  const response = await page.request.get(path);
  expect(response.status(), path).toBe(200);
  return response.json();
}
function snapshotResponse(page, companyId) {
  return page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === snapshotPath && (companyId === undefined || url.searchParams.get('companyId') === companyId);
  });
}
// Verify a painted chart, not just a visible card or an API response.
// Poll because Chart.js draws asynchronously. Count distinct nontransparent
// pixels; transparent or single-color canvases do not qualify.
async function assertPaintedChart(canvas) {
  await expect(canvas).toBeVisible();
  await expect.poll(() => canvas.evaluate(el => {
    const bounds = el.getBoundingClientRect();
    if (bounds.width < 40 || bounds.height < 40 || el.width < 40 || el.height < 40) return false;
    const ctx = el.getContext('2d');
    if (!ctx) return false;
    const pixels = ctx.getImageData(0, 0, el.width, el.height).data;
    let painted = 0;
    const colors = new Set();
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 32) continue;
      painted++;
      colors.add((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]);
      if (painted >= 100 && colors.size >= 3) return true;
    }
    return false;
  }), { timeout: 10000, message: 'Analytics canvas must contain a painted chart' }).toBe(true);
}

export async function verifyAnalyticsAdmin(ownerPage, catalog) {
  return test.step('actual built analytics and central snapshot with real data', async () => {
    const page = await ownerPage.context().newPage();
    const errors = [];
    const unexpected = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (unsupported.includes(path)) unexpected.push(path);
    });
    try {
      const expected = await json(page, snapshotPath + '?dateBasis=WritingDate&companyId=' + catalog.company.id);
      expect(expected.isHealthy).toBe(true);
      expect(expected.summary.totalNotes).toBe(2);
      expect(expected.companies.some(item => item.id === catalog.company.id && item.noteCount === 2)).toBe(true);
      const lookups = await json(page, lookupsPath);
      expect(lookups.companies.map(item => item.id)).toEqual(expect.arrayContaining([catalog.company.id, catalog.second.id]));
      await page.addInitScript(() => localStorage.setItem('memo-dashboard-language','en'));
      await page.goto('/?view=analytics&dateBasis=WritingDate&companyId=' + catalog.company.id);
      await expect(page.locator('html')).toHaveAttribute('lang','ar');
      await expect(page.locator('html')).toHaveAttribute('dir','rtl');
      await expect(page.locator('html')).toHaveAttribute('translate','no');
      await expect(page.getByRole('tab',{name:'ملخص',exact:true})).toBeVisible();
      const summary = page.locator('#legacy-panel-summary');
      await expect(summary).toBeVisible();
      await expect(summary.locator('.kpi-card').first().locator('.tnum')).toHaveText('2');
      await expect(summary.locator('.kpi-card').first().locator('.tnum')).toHaveCSS('text-align','center');
      await expect(summary.locator('.kpi-card').first().locator('p').first()).toHaveCSS('text-align','center');
      await test.step('analytics paints monthly and workflow charts with actual fixture data', async () => {
        expect(expected.monthlyActivity.some(row => row.count > 0)).toBe(true);
        await assertPaintedChart(summary.locator('canvas').first());
        await page.locator('#legacy-tab-workflow').click();
        const workflow = page.locator('#legacy-panel-workflow');
        expect(expected.statusDistribution.some(row => row.count > 0)).toBe(true);
        await assertPaintedChart(workflow.locator('canvas').first());
        await page.locator('#legacy-tab-summary').click();
        await assertPaintedChart(summary.locator('canvas').first());
      });
      await page.locator('#legacy-tab-recent').click();
      for (const number of ['88064101', '88064102']) {
        await expect(page.locator('#legacy-panel-recent').getByRole('cell', { name: number, exact: true })).toBeVisible();
      }
      await page.locator('#legacy-tab-summary').click();
      const companySelect = page.locator('select').filter({ has: page.locator('option[value="' + catalog.second.id + '"]') });
      await expect(companySelect).toHaveValue(catalog.company.id);
      const emptyResponse = snapshotResponse(page, catalog.second.id);
      await companySelect.selectOption(catalog.second.id);
      const empty = await emptyResponse;
      expect(empty.status()).toBe(200);
      expect((await empty.json()).summary.totalNotes).toBe(0);
      await expect(summary.locator('.kpi-card').first().locator('.tnum')).toHaveText('0');

      await expect(summary.locator('canvas')).toHaveCount(0);
      const populatedResponse = snapshotResponse(page, catalog.company.id);
      await companySelect.selectOption(catalog.company.id);
      expect((await populatedResponse).status()).toBe(200);
      await expect(summary.locator('.kpi-card').first().locator('.tnum')).toHaveText('2');
      await assertPaintedChart(summary.locator('canvas').first());

      // Central general tab intentionally ignores filters.
      const all = await json(page, snapshotPath + '?dateBasis=WritingDate');
      expect(all.summary.totalNotes).toBe(2);
      await page.goto('/?view=central&centralTab=general');
      await expect(page.locator('html')).toHaveAttribute('lang','ar');
      await expect(page.locator('html')).toHaveAttribute('dir','rtl');
      await expect(page.locator('.central-kpi-card').first().locator('.central-kpi-value')).toHaveText('2');
      await expect(page.locator('.central-kpi-value').first()).toHaveCSS('text-align','center');
      await expect(page.locator('.central-kpi-title').first()).toHaveCSS('text-align','center');
      await expect(page.getByRole('rowheader', { name: catalog.company.name, exact: true })).toBeVisible();
      const tabs = page.getByRole('tablist');
      await tabs.getByRole('tab').nth(1).click();
      await expect(page.locator('.central-kpi-grid')).toBeVisible();
      await tabs.getByRole('tab').nth(2).click();
      // Select the populated company using the shared filter bar.
      const selected = page.locator('select').filter({ has: page.locator('option[value="' + catalog.company.id + '"]') }).first();
      await selected.selectOption(catalog.company.id);
      const monthlyTable=page.getByRole('table',{name:'الجودة الشهرية حسب الفترة'});
      await expect(monthlyTable.getByRole('rowheader',{name:'2026/11',exact:true})).toBeVisible();
      const monthly=await json(page,'/api/internal/dashboard/company-monthly?companyId='+catalog.company.id+'&dateBasis=WritingDate');
      expect(monthly).toHaveLength(1);
      expect(monthly[0]).toMatchObject({totalNotes:2,itemQualityPercentage:null,cleanReviewedNotePercent:null});
      await tabs.getByRole('tab').nth(3).click();
      const queue=await json(page,'/api/internal/dashboard/review-queue?companyId='+catalog.company.id);
      expect(queue.total).toBe(0); // both ownership fixtures are drafts
      await expect(page.getByRole('table',{name:'طابور التدقيق التحليلي'})).toBeVisible();
      await test.step('analytics uses the selected theme and preserves print/display layouts', async () => {
        await page.evaluate(() => localStorage.setItem('memo-dashboard-theme','dark'));
        await page.setViewportSize({width:1440,height:1000});
        await page.goto('/?view=analytics&dateBasis=WritingDate&companyId='+catalog.company.id);
        const nav=page.locator('.olive-sidebar');
        await expect(nav).toBeVisible();
        await expect(nav.getByRole('button',{name:'التحليلات البيانية',exact:true})).toHaveAttribute('aria-current','page');
        await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
        expect(await page.locator('html').evaluate(el => getComputedStyle(el).getPropertyValue('--primary').trim())).toBe('#a6bd85');
        await expect(summary.locator('.kpi-card').first().locator('.tnum')).toHaveText('2');
        await assertPaintedChart(summary.locator('canvas').first());
        await test.info().attach('olive-analytics-dark',{body:await page.screenshot(),contentType:'image/png'});
        await page.emulateMedia({media:'print'});
        await expect(nav).toBeHidden();
        // Print mode renders all sections as named regions, not tabpanels.
        const stackedSummary = page.getByRole('region',{name:'ملخص',exact:true});
        await expect(stackedSummary).toBeVisible();
        await expect(stackedSummary.locator('.kpi-card').first().locator('.tnum')).toHaveText('2');
        await expect(page.locator('.legacy-section')).toHaveCount(5);
        await expect(page.locator('.legacy-section-nav')).toHaveCount(0);
        await page.emulateMedia({media:'screen'});
        await page.evaluate(() => localStorage.setItem('memo-dashboard-theme','light'));
        await page.goto('/?view=central&centralTab=general');
        await expect(nav.getByRole('button',{name:'التحليلات البيانية',exact:true})).toHaveAttribute('aria-current','page');
        await expect(page.locator('.central-kpi-card').first().locator('.central-kpi-value')).toHaveText('2');
        await expect(page.locator('html')).toHaveAttribute('data-theme','light');
        await test.info().attach('olive-central-light',{body:await page.screenshot(),contentType:'image/png'});
        await nav.getByRole('button',{name:'لوحة الإدارة',exact:true}).click();
        await expect(page.locator('.olive-admin')).toBeVisible();
        await expect(nav.getByRole('button',{name:'لوحة الإدارة',exact:true})).toHaveAttribute('aria-current','page');
        await expect(page.locator('.olive-admin-tab[aria-pressed=true]')).toHaveCount(1);
        expect(await page.locator('.olive-admin-tab[aria-pressed=true]').evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgb(91, 101, 74)');
        await page.goto('/?view=admin&display=1');
        await nav.getByRole('button',{name:'التحليلات البيانية',exact:true}).click();
        await expect(page.locator('.legacy-dashboard.olive-analytics-shell')).toBeVisible();
        await expect(nav).toBeVisible();
        expect(new URL(page.url()).searchParams.has('display')).toBe(false);
        await nav.getByRole('button',{name:'لوحة الإدارة',exact:true}).click();
        await expect(page.locator('.olive-admin')).toBeVisible();
        await page.goto('/?view=analytics&display=1&dateBasis=WritingDate&companyId='+catalog.company.id);
        await expect(page.locator('.legacy-dashboard.display-mode')).toBeVisible();
        await expect(page.getByRole('region',{name:'ملخص',exact:true}).locator('.kpi-card').first().locator('p').first()).toHaveCSS('text-align','center');
        await expect(nav).toHaveCount(0);
        await expect(page.getByRole('region',{name:'ملخص',exact:true}).locator('.kpi-card').first().locator('.tnum')).toHaveText('2');
        await expect(page.locator('.legacy-section')).toHaveCount(5);
        await expect(page.locator('.legacy-section-nav')).toHaveCount(0);
      });
      expect(unexpected).toEqual([]);
      expect(errors).toEqual([]);
    } catch (error) {
      const diagnostic = JSON.stringify({ url: page.url(), headings: await page.getByRole('heading').allTextContents(), errors, unexpected });
      console.error('Analytics browser diagnostics:', diagnostic);
      await test.info().attach('analytics-admin', { body: diagnostic, contentType: 'application/json' });
      throw error;
    } finally {
      await page.close();
    }
  });
}
export async function verifyAnalyticsDenied(ownerPage, role) {
  return test.step('analytics boundary: ' + role, async () => {
    const page = await ownerPage.context().newPage();
    const requests = [];
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (path === snapshotPath || path === lookupsPath) requests.push(path);
    });
    try {
      for (const path of [snapshotPath, lookupsPath, '/api/internal/dashboard/company-monthly', '/api/internal/dashboard/review-queue']) {
        expect((await page.request.get(path)).status(), path).toBe(role === 'GUEST' ? 401 : 403);
      }
      for (const view of ['analytics', 'central']) {
        await page.goto('/?view=' + view);
        if (role === 'GUEST') {
          await expect(page.getByRole('button', { name: 'تسجيل الدخول', exact: true })).toBeVisible();
        } else {
          await expect(page.getByRole('alert').filter({ hasText: unavailable })).toBeVisible();
          await expect(page.getByRole('button', { name: /التحليلات البيانية/ })).toHaveCount(0);
        }
        await expect(page.locator('.legacy-dashboard, .central-board')).toHaveCount(0);
      }
      expect(requests).toEqual([]);
    } finally {
      await page.close();
    }
  });
}
