import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const path = '/api/internal/notes';
const numberInput = 'أرقام فقط مثال: 1234 أو ٥٦٧٨';
const noteReason = 'CI ملاحظة بند الفحص — خلل الوزن';
const draftNumber = '88064301';
const submitNumber = '88064302';
const deniedNumber = '88064303';

async function json(page, url) {
  const response = await page.request.get(url);
  expect(response.status(), url).toBe(200);
  return response.json();
}
async function search(page, number) {
  return json(page, '/api/notes?noteNumber=' + number + '&pageSize=25&pageNumber=1');
}
async function fillEditor(page, catalog, number) {
  await page.goto('/?view=memos');
  await page.getByRole('button', { name: 'إدخال مذكرة جديدة', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'إدخال مذكرة تدقيق جديدة' })).toBeVisible();
  const type = catalog.types.find(t => t.code === 'ENTRY' && t.isActive);
  const fields = catalog.definitions[type.id].filter(f => f.isActive);
  expect(fields.length).toBeGreaterThan(0);
  // The register has its own company/type/date filters. Scope to the editor,
  // not the whole page, to avoid selecting a register filter by accident.
  const editor = page.locator('fieldset').filter({ has: page.getByPlaceholder(numberInput) });
  const select = id => editor.locator('select').filter({ has: page.locator('option[value="' + id + '"]') });
  await page.getByPlaceholder(numberInput).fill(number);
  await select(type.id).selectOption(type.id);
  await select(catalog.company.id).selectOption(catalog.company.id);
  await select(catalog.factory.id).selectOption(catalog.factory.id);
  await select(catalog.line.id).selectOption(catalog.line.id);
  await editor.locator('input[type=date]').nth(0).fill('2026-11-20');
  await editor.locator('input[type=date]').nth(1).fill('2026-11-24');
  await page.getByPlaceholder('أي ملاحظات عامة حول المذكرة أو استثناءات...').fill('CI Browser Create ' + number);
  await expect(page.getByRole('button', { name: 'حفظ كمسودة', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'غير صحيح', exact: true })).toHaveCount(fields.length);
  return { type, fields };
}
async function checkStored(page, command, catalog, expectedStatus, fieldCount) {
  const stored = await json(page, '/api/notes/' + command.noteId);
  expect(stored).toMatchObject({
    id: command.noteId, noteNumber: command.candidate.noteNumber,
    companyId: catalog.company.id, factoryId: catalog.factory.id,
    productionLineId: catalog.line.id, status: expectedStatus,
    writingDate: '2026-11-20', arrivalAt: '2026-11-24',
    notes: 'CI Browser Create ' + command.candidate.noteNumber,
    createdBy: (await json(page, '/api/admin/session')).id,
  });
  expect(stored.fieldValues).toHaveLength(fieldCount);
  expect((await search(page, stored.noteNumber)).items.map(item => item.noteId)).toEqual([stored.id]);
  return stored;
}
async function showDetail(page, number) {
  await page.goto('/?view=memos');
  await page.getByPlaceholder('بحث بالرقم...').fill(number);
  await page.getByRole('button', { name: 'بحث وتصفية', exact: true }).click();
  await page.getByRole('button', { name: number, exact: true }).click();
  await expect(page.getByRole('heading', { name: 'تفاصيل المذكرة رقم ' + number })).toBeVisible();
}
export async function verifyBrowserCreate(admin, entry, catalog) {
  return test.step('real React memo creation with committed-but-lost response and safe replay', async () => {
    const page = await entry.context().newPage();
    const adminPage = await admin.context().newPage();
    const commands = [];
    const created = [];
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === path) commands.push(request.postDataJSON());
    });
    try {
      const { fields } = await fillEditor(page, catalog, draftNumber);
      const save = page.getByRole('button', { name: 'حفظ كمسودة', exact: true });

      // The actual editor must reject unsupported attachments before the write.
      await page.locator('input[type=file]').setInputFiles({
        name: 'ci-placeholder.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 CI fixture'),
      });
      await save.click();
      await expect(page.getByRole('alert').filter({ hasText: 'حفظ المرفقات غير متاح' })).toBeVisible();
      expect(commands).toHaveLength(0);
      expect((await search(page, draftNumber)).totalCount).toBe(0);
      await page.getByTitle('إلغاء هذا الملف').click();
      const loot = page.getByLabel(/مذكرة غنائم ومستوردات/);
      await loot.check();
      await save.click();
      await expect(page.getByRole('alert').filter({ hasText: 'حفظ الغنائم' })).toBeVisible();
      expect(commands).toHaveLength(0);
      await loot.uncheck();

      await page.getByRole('button', { name: 'غير صحيح', exact: true }).first().click();
      await page.getByPlaceholder('أدخل سبب عدم الصلاحية أو الملاحظة (اختياري)...').fill(noteReason);
      // Let the real server finish the write, but discard its response.
      let committed;
      await page.route('**/api/internal/notes', async route => {
        const response = await route.fetch();
        expect(response.status()).toBe(200);
        committed = await response.json();
        await route.abort('failed');
      }, { times: 1 });
      await save.click();
      await expect(page.getByRole('alert').filter({ hasText: 'نتيجة العملية غير مؤكدة' })).toBeVisible();
      expect(commands).toHaveLength(1);
      expect(committed.id).toBe(commands[0].noteId);
      const draft = await checkStored(page, commands[0], catalog, 'DRAFT', fields.length);
      created.push(draft);
      const erroneous = commands[0].candidate.fieldValues.filter(field => field.value === 'Incorrect');
      expect(erroneous).toHaveLength(1);
      expect(draft.fieldValues.find(f => f.fieldId === erroneous[0].fieldId)).toMatchObject({
        fieldValue: 'Incorrect', inactiveReason: noteReason,
      });

      // Changed content cannot be used as a different operation while the
      // original response is uncertain; restoring it allows exact replay.
      const reason = page.getByPlaceholder('أدخل سبب عدم الصلاحية أو الملاحظة (اختياري)...');
      await reason.fill('CI changed reason');
      await save.click();
      await expect(page.getByRole('alert').filter({ hasText: 'نتيجة الحفظ السابق غير مؤكدة' })).toBeVisible();
      expect(commands).toHaveLength(1);
      await reason.fill(noteReason);
      const replay = page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === 'POST');
      await save.click();
      expect((await replay).status()).toBe(200);
      await expect(page.getByRole('heading', { name: 'إدخال مذكرة تدقيق جديدة' })).toHaveCount(0);
      expect(commands).toHaveLength(2);
      expect(commands[1]).toEqual(commands[0]);
      const afterReplay = await checkStored(page, commands[1], catalog, 'DRAFT', fields.length);
      expect(afterReplay.updatedAt).toBe(draft.updatedAt);
      expect(afterReplay.reviewHistory).toEqual(draft.reviewHistory);
      await showDetail(page, draftNumber);
      await expect(page.getByText(noteReason, { exact: true })).toBeVisible();
      await expect(page.getByText('غير صحيح', { exact: true })).toHaveCount(1);

      // A new, independently identified create is submitted for review.
      const { fields: adminFields } = await fillEditor(adminPage, catalog, submitNumber);
      const submission = adminPage.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === 'POST');
      await adminPage.getByRole('button', { name: 'إرسال للمراجعة', exact: true }).click();
      const response = await submission;
      expect(response.status()).toBe(200);
      const command = response.request().postDataJSON();
      await expect(adminPage.getByRole('heading', { name: 'إدخال مذكرة تدقيق جديدة' })).toHaveCount(0);
      const complete = await checkStored(adminPage, command, catalog, 'COMPLETE', adminFields.length);
      created.push(complete);
      expect(complete.fieldValues.every(field => field.fieldValue === 'Correct')).toBe(true);
      expect((await page.request.get('/api/notes/' + complete.id)).status()).toBe(403);
      expect((await search(page, submitNumber)).totalCount).toBe(0);
      expect((await json(adminPage, '/api/notes/review-queue')).some(item => item.noteId === complete.id)).toBe(false);

      // Real duplicate rejection, even if the earlier UI lookup were stale.
      const token = (await json(page, '/api/admin/csrf')).token;
      const duplicate = { ...commands[0], operationId: randomUUID(), noteId: randomUUID() };
      expect((await page.request.post(path, { headers: { 'X-CSRF-TOKEN': token }, data: duplicate })).status()).toBe(409);
      expect((await search(page, draftNumber)).totalCount).toBe(1);
      const denied = { ...duplicate, operationId: randomUUID(), noteId: randomUUID(),
        candidate: { ...duplicate.candidate, noteNumber: deniedNumber } };
      expect((await page.request.post(path, { data: denied })).status()).toBe(403);
      expect((await search(page, deniedNumber)).totalCount).toBe(0);
      expect(errors).toEqual([]);
      return denied;
    } catch (error) {
      const diagnostic = JSON.stringify({ url: page.url(), headings: await page.getByRole('heading').allTextContents(), errors, commandCount: commands.length });
      console.error('Browser create diagnostics:', diagnostic);
      await test.info().attach('browser-create', { body: diagnostic, contentType: 'application/json' });
      throw error;
    } finally {
      // Only synthetic notes from this test. Use the actual admin soft-delete
      // API and version, not SQL shortcuts. Preserve older fixture counts.
      for (const note of created) {
        const current = await json(adminPage, '/api/notes/' + note.id);
        const { token } = await json(adminPage, '/api/admin/csrf');
        const url = '/api/notes/' + note.id + '?expectedUpdatedAt=' + encodeURIComponent(current.updatedAt);
        const deleted = await adminPage.request.delete(url, { headers: { 'X-CSRF-TOKEN': token } });
        expect(deleted.status(), 'synthetic fixture cleanup').toBe(200);
        expect((await search(adminPage, note.noteNumber)).totalCount).toBe(0);
      }
      await page.close();
      await adminPage.close();
    }
  });
}
export async function verifyCreateDenied(ownerPage, role, command) {
  return test.step('create authorization: ' + role, async () => {
    const page = await ownerPage.context().newPage();
    try {
      const csrf = await page.request.get('/api/admin/csrf');
      expect(csrf.status()).toBe(200);
      const { token } = await csrf.json();
      const result = await page.request.post(path, { headers: { 'X-CSRF-TOKEN': token }, data: command });
      expect(result.status()).toBe(role === 'GUEST' ? 401 : 403);
      await page.goto('/?view=memos');
      if (role === 'GUEST') await expect(page.getByRole('button', { name: 'تسجيل الدخول', exact: true })).toBeVisible();
      else {
        await expect(page.getByRole('heading', { name: 'سجل مذكرات التدقيق' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'إدخال مذكرة جديدة', exact: true })).toHaveCount(0);
        expect((await search(page, deniedNumber)).totalCount).toBe(0);
      }
    } finally {
      await page.close();
    }
  });
}
