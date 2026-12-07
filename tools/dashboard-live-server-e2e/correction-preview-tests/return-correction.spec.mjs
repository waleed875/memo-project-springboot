import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';

// Independent acceptance for MEMO-70 only. Fixture creation uses the existing
// authorized API; this does not replace MEMO-69 browser creation acceptance.
const baseURL = 'http://127.0.0.1:8081';
const number = '88064301';
const general = 'CI correction general reason';
const guidance = 'CI reviewer field correction';
const entryRemark = 'CI owner correction remark';

async function json(page, path) {
  const response = await page.request.get(path);
  expect(response.status(), path).toBe(200);
  return response.json();
}

async function post(page, path, data) {
  const { token } = await json(page, '/api/admin/csrf');
  const response = await page.request.post(path, {
    headers: { 'X-CSRF-TOKEN': token }, data,
  });
  expect(response.status(), path).toBe(200);
  return response.json();
}

async function login(page, username, password, role, rotated) {
  await page.goto('/?view=admin');
  async function submit() {
    await page.getByLabel('اسم المستخدم', { exact: true }).fill(username);
    await page.getByLabel('كلمة المرور', { exact: true }).fill(password);
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/admin/login' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'تسجيل الدخول', exact: true }).click();
    return response;
  }
  let result = await submit();
  if (result.status() === 429) {
    const seconds = Number(result.headers()['retry-after']);
    expect(seconds).toBeGreaterThanOrEqual(1);
    expect(seconds).toBeLessThanOrEqual(60);
    await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
    result = await submit();
  }
  expect(result.status()).toBe(200);
  if (rotated) {
    await expect(page.getByText('يجب عليك تعيين كلمة مرور جديدة لحسابك للمتابعة لأسباب أمنية.')).toBeVisible();
    await page.getByPlaceholder('8 محارف على الأقل').fill(rotated);
    await page.getByPlaceholder('أعد إدخال كلمة المرور').fill(rotated);
    await page.getByRole('button', { name: 'حفظ والدخول' }).click();
  }
  await expect.poll(async () => {
    const s = await json(page, '/api/admin/session');
    return s.authenticated ? s.role : null;
  }).toBe(role);
}

async function provision(admin, browser, roles, role) {
  const username = 'correction.' + role.toLowerCase() + '.' + randomUUID().slice(0, 8);
  const password = 'CI-Only-Initial-' + randomUUID();
  const rotated = 'CI-Only-Rotated-' + randomUUID();
  const roleId = roles.find(r => r.code === role)?.id;
  expect(roleId).toBeTruthy();
  const created = await post(admin, '/api/admin/users', {
    user: { username, fullName: 'CI correction ' + role, roleId, isActive: true, mustChangePassword: true },
    newPassword: password,
  });
  const context = await browser.newContext({ baseURL });
  try {
    const page = await context.newPage();
    await login(page, username, password, role, rotated);
    return { context, page, id: created.id };
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function openNote(page) {
  await page.goto('/?view=memos');
  await expect(page.getByRole('heading', { name: 'سجل مذكرات التدقيق' })).toBeVisible();
  await page.getByPlaceholder('بحث بالرقم...').fill(number);
  await page.getByRole('button', { name: number, exact: true }).click();
  await expect(page.getByRole('heading', { name: 'تفاصيل المذكرة رقم ' + number })).toBeVisible();
}

test('real Docker preview: reviewer field return, owner temporary save and resubmit, final approval', async ({ browser, page }) => {
  test.setTimeout(300000);
  expect(process.env.GITHUB_ACTIONS, 'disposable CI environment only').toBe('true');
  const adminPassword = process.env.MEMO_CI_CORRECTION_ADMIN_PASSWORD;
  expect(Boolean(adminPassword)).toBe(true);
  await login(page, 'admin', adminPassword, 'ADMIN');
  const roles = await json(page, '/api/admin/roles');
  const owner = await provision(page, browser, roles, 'DATA_ENTRY');
  let reviewer;
  try {
    reviewer = await provision(page, browser, roles, 'REVIEWER');
    const company = await post(page, '/api/master/companies', { name: 'CI correction company ' + randomUUID(), isActive: true });
    const type = (await json(page, '/api/master/note-types')).find(t => t.code === 'ENTRY' && t.isActive);
    expect(type).toBeTruthy();
    const fields = (await json(page, '/api/master/note-types/' + type.id + '/fields')).filter(f => f.isActive);
    const field = fields.find(f => f.isRequired) || fields[0];
    expect(field).toBeTruthy();
    const id = randomUUID();
    await post(owner.page, '/api/internal/notes', {
      operationId: randomUUID(), noteId: id,
      candidate: {
        noteNumber: number, companyId: company.id, noteTypeId: type.id,
        writingDate: '2026-11-20', arrivalAt: '2026-11-24',
        saveAsDraft: false, markAllIndicatorsCorrect: true,
        fieldValues: fields.map(f => ({ fieldId: f.fieldId, value: 'Correct' })),
      },
      notes: 'CI correction fixture', relatedNoteIds: [], duplicateResolution: null,
    });
    const details = () => json(owner.page, '/api/notes/' + id);
    expect(await details()).toMatchObject({ status: 'COMPLETE', createdBy: owner.id });

    await test.step('reviewer claims and returns a selected field through React', async () => {
      await openNote(reviewer.page);
      await reviewer.page.getByRole('button', { name: 'بدء التدقيق', exact: true }).click();
      await expect.poll(async () => (await details()).status).toBe('UNDER_REVIEW');
      // The analytical read-only queue reflects real workflow transitions.
      const queuePage=await page.context().newPage();
      try {
        const scope='?companyId='+company.id+'&dateBasis=ArrivalDate&from=2026-11-24&to=2026-11-24';
        const route='/api/internal/dashboard/review-queue';
        const queue=await json(queuePage,route+scope+'&limit=1');
        expect(queue).toMatchObject({total:1,limit:1,offset:0,items:[{id,noteNumber:number,status:'UNDER_REVIEW',isLate:false}]});
        expect(queue.items[0].daysInQueue).toBeGreaterThanOrEqual(0);
        expect((await json(queuePage,route+scope+'&limit=1&offset=1')).items).toEqual([]);
        expect((await reviewer.page.request.get(route+scope)).status()).toBe(403);
        await queuePage.goto('/?view=central&centralTab=review&'+scope.slice(1));
        const table=queuePage.getByRole('table',{name:'طابور التدقيق التحليلي'});
        // Playwright evaluates the inner locator relative to each candidate row, not the page.
        const row=table.getByRole('row').filter({has:queuePage.getByRole('rowheader',{name:number,exact:true})});
        await expect(row).toBeVisible();
        await expect(row.getByRole('link',{name:'فتح تقرير الشركة'})).toHaveAttribute('href',new RegExp('companyId='+company.id));
      } finally { await queuePage.close(); }
      await reviewer.page.getByRole('button', { name: 'إعادة للتصحيح', exact: true }).click();
      await reviewer.page.getByLabel('سبب الإعادة *').fill(general);
      await reviewer.page.getByRole('checkbox', { name: field.fieldNameAr, exact: true }).check();
      await expect(reviewer.page.getByRole('button', { name: 'تأكيد الإعادة' })).toBeDisabled();
      await reviewer.page.getByLabel('ملاحظة التصحيح — ' + field.fieldNameAr, { exact: true }).fill(guidance);
      await reviewer.page.getByRole('button', { name: 'تأكيد الإعادة' }).click();
      await expect.poll(async () => (await details()).status).toBe('RETURNED_FOR_CORRECTION');
      const returned = await details();
      expect(returned.returnReason).toBe(general);
      expect((await json(page,'/api/internal/dashboard/review-queue?companyId='+company.id)).total).toBe(0);
      expect(returned.reviewHistory.find(h => h.action === 'RETURN_FOR_CORRECTION').fieldCorrections)
        .toEqual([{ fieldId: field.fieldId, fieldName: field.fieldNameAr, remark: guidance }]);
    });

    async function openEditor() {
      await openNote(owner.page);
      await expect(owner.page.getByRole('region', { name: 'بنود التصحيح الحالية' })).toContainText(guidance);
      await owner.page.getByText('تعديل المذكرة', { exact: true }).click();
      await expect(owner.page.getByRole('heading', { name: 'تعديل مذكرة التدقيق (' + number + ')' })).toBeVisible();
      await expect(owner.page.getByText(guidance, { exact: true })).toBeVisible();
      await expect(owner.page.getByText('مطلوب التصحيح — ملاحظة المدقق', { exact: true })).toHaveCount(1);
    }

    await test.step('owner preserves correction guidance through temporary save and reload', async () => {
      await openEditor();
      await owner.page.getByLabel('ملاحظة البند — ' + field.fieldNameAr, { exact: true }).fill(entryRemark);
      await owner.page.getByRole('button', { name: 'حفظ التصحيحات مؤقتاً' }).click();
      await expect(owner.page.getByRole('heading', { name: 'تعديل مذكرة التدقيق (' + number + ')' })).toHaveCount(0);
      const saved = await details();
      expect(saved).toMatchObject({ status: 'RETURNED_FOR_CORRECTION', returnReason: general });
      expect(saved.fieldValues.find(f => f.fieldId === field.fieldId).inactiveReason).toBe(entryRemark);
      expect(saved.reviewHistory.find(h => h.action === 'RETURN_FOR_CORRECTION').fieldCorrections[0].remark).toBe(guidance);
      await openEditor();
      await expect(owner.page.getByLabel('ملاحظة البند — ' + field.fieldNameAr, { exact: true })).toHaveValue(entryRemark);
      await owner.page.getByRole('button', { name: 'إرسال للمراجعة' }).click();
      await expect.poll(async () => (await details()).status).toBe('COMPLETE');
      const resubmitted = await details();
      expect(resubmitted.returnReason).toBeNull();
      expect(resubmitted.reviewHistory.find(h => h.action === 'RETURN_FOR_CORRECTION').fieldCorrections[0].remark).toBe(guidance);
    });

    await test.step('reviewer approves resubmission and historical guidance survives', async () => {
      await openNote(reviewer.page);
      await reviewer.page.getByRole('button', { name: 'بدء التدقيق', exact: true }).click();
      await expect.poll(async () => (await details()).status).toBe('UNDER_REVIEW');
      reviewer.page.once('dialog', dialog => dialog.accept());
      await reviewer.page.getByRole('button', { name: 'اعتماد المذكرة', exact: true }).click();
      await expect.poll(async () => (await details()).status).toBe('APPROVED');
      await openNote(owner.page);
      await expect(owner.page.getByRole('region', { name: 'بنود التصحيح الحالية' })).toHaveCount(0);
      await expect(owner.page.getByText(guidance, { exact: false })).toBeVisible();
      expect((await details()).reviewHistory.find(h => h.action === 'RETURN_FOR_CORRECTION').fieldCorrections[0].remark).toBe(guidance);
    });
  } finally {
    await reviewer?.context.close();
    await owner.context.close();
  }
});
