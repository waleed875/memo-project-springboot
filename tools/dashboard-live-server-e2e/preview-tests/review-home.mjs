import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { memoMultipart } from '../memo-create-fixture.mjs';

const queuePath = '/api/notes/review-queue';
const incompletePath = '/api/notes/incomplete-indicators';
const numbers = ['88064201', '88064202'];

async function getJson(page, path) {
  const response = await page.request.get(path);
  expect(response.status(), path).toBe(200);
  return response.json();
}

export async function seedReviewNotes(admin, entry, catalog) {
  return test.step('seed complete reviewable notes from two actors', async () => {
    const type = catalog.types.find(t => t.code === 'ENTRY' && t.isActive);
    expect(type).toBeTruthy();
    const fields = catalog.definitions[type.id].filter(f => f.isActive);
    expect(fields.length).toBeGreaterThan(0);
    const notes = [];
    for (const [index, page] of [admin, entry].entries()) {
      const { token } = await getJson(page, '/api/admin/csrf');
      const id = randomUUID();
      const label = 'CI Review Detail ' + numbers[index];
      const response = await page.request.post('/api/internal/notes', {
        headers: { 'X-CSRF-TOKEN': token },
        multipart: memoMultipart({
          operationId: randomUUID(), noteId: id,
          candidate: {
            noteNumber: numbers[index], companyId: catalog.second.id,
            noteTypeId: type.id, factoryId: catalog.otherFactory.id,
            productionLineId: catalog.otherLine.id,
            writingDate: '2026-11-20', arrivalAt: '2026-11-24',
            saveAsDraft: false, markAllIndicatorsCorrect: true,
            fieldValues: fields.map(f => ({ fieldId: f.fieldId, value: 'Correct' })),
          },
          notes: label, relatedNoteIds: [], duplicateResolution: null,
        }),
      });
      expect(response.status(), 'complete fixture creation').toBe(200);
      expect(await response.json()).toMatchObject({ id });
      const note = await getJson(page, '/api/notes/' + id);
      expect(note).toMatchObject({ id, noteNumber: numbers[index], status: 'COMPLETE' });
      expect(note.fieldValues).toHaveLength(fields.length);
      expect(note.fieldValues.every(field => field.fieldValue === 'Correct')).toBe(true);
      notes.push({ id, number: numbers[index], label, owner: note.createdBy, fieldCount: fields.length });
    }
    expect(notes[0].owner).not.toBe(notes[1].owner);
    return { admin: notes[0], entry: notes[1], completionFixture: {
      companyId: catalog.second.id, noteTypeId: type.id, factoryId: catalog.otherFactory.id,
      productionLineId: catalog.otherLine.id, fieldIds: fields.map(f => f.fieldId),
    } };
  });
}

// Only synthetic fixtures in the disposable CI database. Use the real UI
// for the single-field write, and the supported admin API for cleanup.
async function verifyIncompleteCompletion(page, fixture) {
  await test.step('complete one unreviewed field through the real Arabic UI', async () => {
    const id = randomUUID();
    const number = '88064203';
    const fieldId = fixture.fieldIds[0];
    const { token } = await getJson(page, '/api/admin/csrf');
    const headers = { 'X-CSRF-TOKEN': token };
    const created = await page.request.post('/api/internal/notes', {
      headers,
      multipart: memoMultipart({
        operationId: randomUUID(), noteId: id,
        candidate: {
          noteNumber: number, companyId: fixture.companyId, noteTypeId: fixture.noteTypeId,
          factoryId: fixture.factoryId, productionLineId: fixture.productionLineId,
          writingDate: '2026-11-20', arrivalAt: '2026-11-24',
          saveAsDraft: true, markAllIndicatorsCorrect: false,
          fieldValues: fixture.fieldIds.map((id, index) => ({ fieldId: id, value: index === 0 ? 'Unreviewed' : 'Correct' })),
        },
        notes: 'CI incomplete indicator fixture', relatedNoteIds: [], duplicateResolution: null,
      }),
    });
    expect(created.status(), 'create isolated draft for completion').toBe(200);
    try {
      const before = await getJson(page, '/api/notes/' + id);
      expect(before.status).toBe('DRAFT');
      const queued = await getJson(page, incompletePath + '?fieldId=' + fieldId + '&pageSize=200');
      expect(queued.items.find(item => item.noteId === id)).toMatchObject({ fieldId, currentValue: 'Unreviewed', updatedAt: before.updatedAt });
      await page.goto('/?view=incomplete');
      const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: number, exact: true }) });
      // Locate the fixture through real server pagination if needed.
      const first = await getJson(page, incompletePath + '?pageNumber=1&pageSize=20');
      let targetPage = 1;
      let data = first;
      while (!data.items.some(item => item.noteId === id) && targetPage < first.totalPages) {
        targetPage++;
        data = await getJson(page, incompletePath + '?pageNumber=' + targetPage + '&pageSize=20');
      }
      expect(data.items.some(item => item.noteId === id)).toBe(true);
      for (let index = 1; index < targetPage; index++) {
        await page.getByRole('button', { name: 'التالي', exact: true }).click();
        await expect(page.getByText(new RegExp('الصفحة ' + (index + 1) + ' من '))).toBeVisible();
      }
      await expect(row).toBeVisible();
      await row.getByRole('button', { name: 'استكمال التقييم' }).click();
      await page.getByLabel('التقييم الجديد *').selectOption('3');
      const save = page.getByRole('button', { name: 'حفظ التقييم' });
      await expect(save).toBeDisabled();
      await page.getByLabel('سبب التقييم (إلزامي)').fill('سبب اختبار الاستكمال');
      const response = page.waitForResponse(r => new URL(r.url()).pathname === incompletePath + '/complete' && r.request().method() === 'POST');
      await save.click();
      expect((await response).status()).toBe(204);
      await expect(page.getByText('تم تحديث المؤشر بنجاح.', { exact: true })).toBeVisible();
      await expect(row).toHaveCount(0);
      const after = await getJson(page, '/api/notes/' + id);
      expect(after.status).toBe('DRAFT');
      expect(after.fieldValues.find(field => field.fieldId === fieldId)).toMatchObject({ fieldValue: 'Missing', inactiveReason: 'سبب اختبار الاستكمال' });
      expect(after.reviewHistory.some(event => event.action === 'COMPLETE_UNREVIEWED_FIELD')).toBe(true);
      expect(after.updatedAt).not.toBe(before.updatedAt);
      const replay = await page.request.post(incompletePath + '/complete', {
        headers, data: { noteId: id, fieldId, value: 1, expectedUpdatedAt: before.updatedAt },
      });
      expect(replay.status()).toBe(409);
    } finally {
      const current = await getJson(page, '/api/notes/' + id);
      const deleted = await page.request.delete('/api/notes/' + id + '?expectedUpdatedAt=' + encodeURIComponent(current.updatedAt), { headers });
      expect(deleted.status(), 'cleanup synthetic completion fixture').toBe(200);
    }
  });
}

export async function verifyReviewHome(ownerPage, role, notes) {
  return test.step('review queue and home pulse: ' + role, async () => {
    const allowed = role === 'ADMIN' || role === 'REVIEWER';
    const page = await ownerPage.context().newPage();
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => requests.push(new URL(request.url()).pathname));
    try {
      const expected = role === 'ADMIN' ? notes.entry : notes.admin;
      const own = role === 'ADMIN' ? notes.admin : notes.entry;
      const queue = await page.request.get(queuePath);
      expect(queue.status()).toBe(allowed ? 200 : role === 'GUEST' ? 401 : 403);
      if (allowed) {
        const items = await queue.json();
        expect(items.map(item => item.noteId)).toEqual([expected.id]);
        expect(items[0]).toMatchObject({ noteNumber: expected.number, status: 'COMPLETE', createdBy: expected.owner });
      }
      await page.goto('/?view=review');
      if (allowed) {
        const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: expected.number, exact: true }) });
        await expect(row).toBeVisible();
        await expect(page.getByRole('cell', { name: own.number, exact: true })).toHaveCount(0);
        await page.locator('select').filter({ has: page.locator('option[value="COMPLETE"]') }).selectOption('COMPLETE');
        await expect(row).toBeVisible();
        const search = page.getByPlaceholder('ابحث برقم المذكرة، الشركة، نوع المذكرة، أو اسم المدخل...');
        await search.fill(own.number);
        await expect(page.getByText('لا توجد مذكرات بانتظار التدقيق حالياً.')).toBeVisible();
        await search.fill(expected.number);
        await row.click();
        await expect(page.getByText(expected.label, { exact: true })).toBeVisible();
        await expect(page.getByText('سليم', { exact: true })).toHaveCount(expected.fieldCount);
        await expect(page.getByText('لم يدقق', { exact: true })).toHaveCount(0);
        await expect(page.getByText(own.label, { exact: true })).toHaveCount(0);
        await page.getByRole('button', { name: 'تحديث القائمة' }).click();
        await expect(row).toBeVisible();
      } else if (role === 'GUEST') {
        await expect(page.getByRole('button', { name: 'تسجيل الدخول', exact: true })).toBeVisible();
      } else {
        await expect(page.getByRole('alert').filter({ hasText: 'طابور التدقيق متاح لمدير النظام والمدقق فقط.' })).toBeVisible();
      }
      const incompleteResponse = await page.request.get(incompletePath);
      expect(incompleteResponse.status(), 'incomplete indicators authorization').toBe(allowed ? 200 : role === 'GUEST' ? 401 : 403);
      const incomplete = allowed ? await incompleteResponse.json() : null;
      if (allowed) {
        expect(incomplete.items).toBeInstanceOf(Array);
        expect(incomplete.totalCount).toBeGreaterThanOrEqual(0);
        expect(incomplete.items.every(item => item.currentValue === 'Unreviewed')).toBe(true);
        expect(incomplete.items.some(item => item.noteId === notes.admin.id || item.noteId === notes.entry.id)).toBe(false);
      }
      await page.goto('/?view=incomplete');
      if (role === 'GUEST') {
        await expect(page.getByRole('button', { name: 'تسجيل الدخول', exact: true })).toBeVisible();
      } else {
        if (allowed) {
          await expect(page.getByRole('heading', { name: /طابور المؤشرات غير المكتملة/ })).toBeVisible();
          await expect(page.getByText(new RegExp(incomplete.totalCount + ' مؤشر بانتظار الاستكمال'))).toBeVisible();
          await expect(page.getByRole('alert')).toHaveCount(0);
        } else {
          await expect(page.getByRole('alert').filter({ hasText: 'قائمة المؤشرات غير المكتملة متاحة للمدير والمدقق فقط.' })).toBeVisible();
        }
        const all = await getJson(page, '/api/notes?pageNumber=1&pageSize=5');
        expect(all.totalCount).toBe(role === 'DATA_ENTRY' ? 2 : 4);
        await page.goto('/');
        const total = page.getByText('إجمالي المذكرات المسجلة', { exact: true }).locator('../..').locator('.font-mono');
        await expect(total).toHaveText(all.totalCount.toLocaleString('en-US'));
        await expect(total).toHaveCSS('text-align','center');
        await expect(total).toHaveAttribute('dir','ltr');
        await expect(page.locator('.olive-home-kpis > div').first()).toHaveCSS('text-align','center');
        await expect(page.locator('.olive-home-kpis .olive-kpi-heading').first()).toHaveCSS('align-items','center');
        const queueLabel = page.getByText('قيد التدقيق والمراجعة', { exact: true });
        if (allowed) {
          await expect(queueLabel.locator('../..').locator('.font-mono')).toHaveText((1).toLocaleString('en-US'));
        } else await expect(queueLabel).toHaveCount(0);
        await expect(page.getByRole('cell', { name: notes.entry.number, exact: true })).toBeVisible();
        if (role === 'DATA_ENTRY') await expect(page.getByRole('cell', { name: notes.admin.number, exact: true })).toHaveCount(0);
        else await expect(page.getByRole('cell', { name: notes.admin.number, exact: true })).toBeVisible();
      }
      if (role === 'ADMIN') {
        await test.step('ivory/olive desktop and mobile shell and actual memo dialog', async () => {
          await page.evaluate(() => localStorage.setItem('memo-dashboard-theme', 'light'));
          await page.setViewportSize({ width: 1440, height: 1000 });
          await page.goto('/');
          const nav = page.getByRole('navigation', {name:'التنقل الرئيسي'});
          await expect(nav.getByRole('button',{name:'الرئيسية',exact:true})).toHaveAttribute('aria-current','page');
          await expect(page.getByRole('heading',{name:'لوحة المعلومات',exact:true})).toBeVisible();
          await expect(page.locator('html')).toHaveAttribute('data-theme','light');
          expect(await page.locator('html').evaluate(el => getComputedStyle(el).getPropertyValue('--primary').trim())).toBe('#5b654a');
          const sidebar = await nav.boundingBox();
          const main = await page.locator('main').boundingBox();
          expect(sidebar.x).toBeGreaterThan(main.x);
          expect(sidebar.x).toBeGreaterThanOrEqual(main.x+main.width-2);
          await expect(page.getByRole('cell',{name:notes.entry.number,exact:true})).toBeVisible();
          const portal=page.getByRole('region',{name:'بوابة الوصول السريع للوحدات'});
          await expect(portal.getByRole('button')).toHaveCount(6);
          const modules=portal.locator('.olive-module');
          await expect(portal.locator('.olive-module-icon svg')).toHaveCount(6);
          const styles=await modules.evaluateAll(items=>items.map(el=>({height:el.getBoundingClientRect().height,bg:getComputedStyle(el).backgroundColor,icon:getComputedStyle(el.querySelector('.olive-module-icon')).color})));
          expect(new Set(styles.map(s=>s.bg)).size).toBe(1);
          expect(new Set(styles.map(s=>s.icon))).toEqual(new Set(['rgb(91, 101, 74)']));
          expect(Math.max(...styles.map(s=>s.height))-Math.min(...styles.map(s=>s.height))).toBeLessThan(2);
          await portal.getByRole('button',{name:'سجل المذكرات',exact:true}).focus();
          await expect(portal.getByRole('button',{name:'سجل المذكرات',exact:true})).toBeFocused();
          await page.setViewportSize({width:390,height:844});
          await expect(modules.first()).toBeVisible();
          const mobile=await modules.evaluateAll(items=>items.map(el=>({x:el.getBoundingClientRect().x,right:el.getBoundingClientRect().right,width:el.getBoundingClientRect().width})));
          expect(mobile.every(m=>m.x>=0&&m.right<=390&&m.width>0)).toBe(true);
          expect(new Set(mobile.map(m=>m.x)).size).toBe(1);
          await test.info().attach('olive-quick-access-mobile',{body:await portal.screenshot(),contentType:'image/png'});
          await page.setViewportSize({width:1440,height:1000});
          await test.info().attach('olive-quick-access-desktop',{body:await portal.screenshot(),contentType:'image/png'});
          await test.info().attach('olive-home-desktop',{body:await page.screenshot(),contentType:'image/png'});
          await page.getByRole('search').getByRole('textbox').fill(notes.entry.number);
          await page.getByRole('button',{name:'تنفيذ البحث السريع'}).click();
          await expect(page.getByPlaceholder('بحث بالرقم...')).toHaveValue(notes.entry.number);
          const memo = page.getByRole('button',{name:notes.entry.number,exact:true});
          await expect(memo).toBeVisible();
          await expect(page.getByRole('button',{name:notes.admin.number,exact:true})).toHaveCount(0);
          await expect(nav.getByRole('button',{name:'سجل المذكرات',exact:true})).toHaveAttribute('aria-current','page');
          await test.info().attach('olive-register-desktop',{body:await page.screenshot(),contentType:'image/png'});
          await memo.click();
          const dialog=page.getByRole('dialog',{name:'تفاصيل المذكرة رقم '+notes.entry.number});
          await expect(dialog).toBeVisible();
          expect(await dialog.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)');
          await expect(dialog.getByText(notes.entry.label,{exact:true})).toBeVisible();
          await test.info().attach('olive-memo-details',{body:await page.screenshot(),contentType:'image/png'});
          await dialog.getByTitle('إغلاق',{exact:true}).click();
          await page.setViewportSize({width:390,height:844});
          await expect(nav).toBeVisible();
          const mobileNav=await nav.boundingBox(),mobileMain=await page.locator('main').boundingBox();
          expect(mobileMain.y).toBeGreaterThanOrEqual(mobileNav.y+mobileNav.height-2);
          expect(mobileMain.width).toBeLessThanOrEqual(390);
          await memo.click();
          await expect(dialog).toBeVisible();
          const bounds=await dialog.boundingBox();
          expect(bounds.width).toBeLessThanOrEqual(390);
          await test.info().attach('olive-memo-mobile',{body:await page.screenshot(),contentType:'image/png'});
          await dialog.getByTitle('إغلاق',{exact:true}).click();
          await page.setViewportSize({width:1280,height:720});
        });
        await verifyIncompleteCompletion(page, notes.completionFixture);
      }
      expect(requests.includes(incompletePath)).toBe(allowed);
      if (!allowed) expect(requests.includes(queuePath)).toBe(false);
      expect(errors).toEqual([]);
    } catch (error) {
      const diagnostic = JSON.stringify({ role, url: page.url(), headings: await page.getByRole('heading').allTextContents(), errors });
      console.error('Review/home browser diagnostics:', diagnostic);
      await test.info().attach('review-home-' + role, { body: diagnostic, contentType: 'application/json' });
      throw error;
    } finally {
      await page.close();
    }
  });
}
export async function verifyGuestReviewHome(browser, notes) {
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:8081' });
  try {
    await verifyReviewHome(await context.newPage(), 'GUEST', notes);
  } finally {
    await context.close();
  }
}
