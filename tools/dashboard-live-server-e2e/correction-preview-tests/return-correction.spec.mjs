import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { pdf } from '../pdf-fixture.mjs';
import { memoMultipart, memoFile, captureMemoCreates, readMemoCreates, stopMemoCapture } from '../memo-create-fixture.mjs';

// Independent acceptance for MEMO-70 only. Fixture creation uses the existing
// authorized API; this does not replace MEMO-69 browser creation acceptance.
const baseURL = 'http://127.0.0.1:8081';
const number = '88064301';
const general = 'يرجى تصحيح البنود المحددة وفق الملاحظات المرفقة.';
const guidance = 'خطأ في الوزن';
const entryRemark = 'CI owner correction remark';

async function json(page, path) {
  const response = await page.request.get(path);
  expect(response.status(), path).toBe(200);
  return response.json();
}

async function post(page, path, data) {
  const { token } = await json(page, '/api/admin/csrf');
  const response = await page.request.post(path, {
    headers: { 'X-CSRF-TOKEN': token },
    ...(path === '/api/internal/notes' ? { multipart: memoMultipart(data) } : { data }),
  });
  expect(response.status(), path).toBe(200);
  return response.json();
}

async function login(page, username, password, role, rotated) {
  await page.goto('/?view=admin');
  async function submit(secret = password) {
    await page.getByLabel('اسم المستخدم', { exact: true }).fill(username);
    await page.getByLabel('كلمة المرور', { exact: true }).fill(secret);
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
    await page.getByPlaceholder('كلمة مرور من اختيارك').fill(rotated);
    await page.getByPlaceholder('أعد إدخال كلمة المرور').fill(rotated);
    const rotationResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/auth/change-password' && r.request().method() === 'POST');
    const reloginResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/admin/login' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'حفظ والدخول' }).click();
    const changed = await rotationResponse;
    expect(changed.status()).toBe(200);
    expect((await changed.json()).success).toBe(true);
    const relogin = await reloginResponse;
    if (relogin.status() === 429) {
      // Honor the real rate limit; the committed rotation must not be repeated.
      const seconds = Number(relogin.headers()['retry-after']);
      expect(seconds).toBeGreaterThanOrEqual(1);
      expect(seconds).toBeLessThanOrEqual(60);
      await expect(page.getByText(/تم تغيير كلمة المرور بنجاح/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'تسجيل الدخول', exact: true })).toBeEnabled();
      await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
      expect((await submit(rotated)).status()).toBe(200);
    } else {
      expect(relogin.status()).toBe(200);
      expect((await relogin.json()).authenticated).toBe(true);
    }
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
  await test.step('administrator switches operational mode through React and restores writable mode', async () => {
    await page.goto('/?view=admin');
    await page.getByRole('button', { name: 'وضع التشغيل وإعدادات الأمان', exact: true }).click();
    const switchToReadOnly = page.getByRole('button', { name: 'تحويل إلى وضع القراءة فقط', exact: true });
    const switchToServer = page.getByRole('button', { name: 'تحويل إلى الوضع الكامل (خادم)', exact: true });
    expect(await json(page, '/api/admin/system-mode')).toMatchObject({ mode: 'SERVER', canSwitch: true });
    const acceptDialog = dialog => dialog.accept();
    page.on('dialog', acceptDialog);
    try {
      const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/admin/system-mode' && r.request().method() === 'POST');
      await switchToReadOnly.click();
      const changed = await response;
      expect(changed.status()).toBe(200);
      expect(await changed.json()).toMatchObject({ mode: 'LOCAL_READONLY' });
      await expect(switchToServer).toBeEnabled();
      expect(await json(page, '/api/admin/system-mode')).toMatchObject({ mode: 'LOCAL_READONLY', canSwitch: true });
      const name = 'CI blocked mode probe ' + randomUUID();
      const { token } = await json(page, '/api/admin/csrf');
      const blocked = await page.request.post('/api/master/companies', {
        headers: { 'X-CSRF-TOKEN': token }, data: { name, isActive: true },
      });
      expect(blocked.status()).toBe(409);
      expect((await json(page, '/api/master/companies')).some(company => company.name === name)).toBe(false);
    } finally {
      try {
        const current = await json(page, '/api/admin/system-mode');
        if (current.mode === 'LOCAL_READONLY') {
          const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/admin/system-mode' && r.request().method() === 'POST');
          await switchToServer.click();
          const restored = await response;
          expect(restored.status()).toBe(200);
          expect(await restored.json()).toMatchObject({ mode: 'SERVER' });
          await expect(switchToReadOnly).toBeEnabled();
        }
        expect(await json(page, '/api/admin/system-mode')).toMatchObject({ mode: 'SERVER', canSwitch: true });
      } finally {
        page.off('dialog', acceptDialog);
      }
    }
  });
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
    let id;
    await test.step('data entry creates and submits a complete memo through React', async () => {
      const view = owner.page;
      await view.goto('/?view=memos');
      await view.getByRole('button', { name: 'إدخال مذكرة جديدة', exact: true }).click();
      const heading = view.getByRole('heading', { name: 'إدخال مذكرة تدقيق جديدة' });
      await expect(heading).toBeVisible();
      const numberInput = view.getByPlaceholder('أرقام فقط مثال: 1234 أو ٥٦٧٨');
      const editor = view.locator('fieldset').filter({ has: numberInput });
      await editor.locator('select').filter({ has: view.locator('option[value="' + company.id + '"]') }).selectOption(company.id);
      await editor.locator('select').filter({ has: view.locator('option[value="' + type.id + '"]') }).selectOption(type.id);
      await numberInput.fill(number);
      await editor.locator('input[type=date]').nth(0).fill('2026-11-20');
      await editor.locator('input[type=date]').nth(1).fill('2026-11-24');
      await editor.getByPlaceholder('أي ملاحظات عامة حول المذكرة أو استثناءات...').fill('CI correction fixture');
      await expect(editor.getByRole('button', { name: 'صحيح', exact: true })).toHaveCount(fields.length);

      // Real multipart upload through Nginx: larger than its former 1 MiB
      // default, but still within the existing 10 MiB business limit.
      const large = memoFile('large-scan.pdf', pdf('x'.repeat(2 * 1024 * 1024)));
      expect(large.buffer.length).toBeGreaterThan(1024 * 1024);
      await captureMemoCreates(view);
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAADAAAAAgCAIAAADbtmxLAAAAP0lEQVR4nO3OIQHAIAAAQSDeKqDpX2F+5iUTdwlu7vOMP1m3A19CRagIFaEiVISKUBEqQkWoCBWhIlSEilB5ASqYAUrDe5aOAAAAAElFTkSuQmCC','base64');
      await editor.locator('input[type=file]').setInputFiles([large, {name:'local-scan.png',mimeType:'image/png',buffer:png}]);
      const localPane = view.getByRole('region', {name:'معاينة المرفق قبل الحفظ'});
      await expect(localPane).toBeVisible();
      await expect(localPane.locator('canvas')).toHaveAttribute('data-pdf-ready','true');
      await localPane.getByRole('button',{name:'2. local-scan.png',exact:true}).click();
      const localImage = localPane.getByRole('img',{name:'local-scan.png',exact:true});
      await expect(localImage).toHaveAttribute('data-image-ready','true');
      await localPane.getByRole('button',{name:'تدوير الصورة',exact:true}).click();
      await expect(localImage).toHaveCSS('transform', /matrix/);
      await localPane.getByRole('button',{name:'توسيع المعاينة',exact:true}).click();
      await expect(localPane.getByRole('button',{name:'عرض متوازن',exact:true})).toBeVisible();
      // Remove only the active image; the PDF remains staged and becomes active again.
      await editor.getByTitle('إلغاء هذا الملف',{exact:true}).nth(1).click();
      await expect(localPane.locator('canvas')).toHaveAttribute('data-pdf-ready','true');
      await expect(localImage).toHaveCount(0);
      expect((await readMemoCreates(view)).commands).toHaveLength(0);
      await expect(numberInput).toHaveValue(number);
      await localPane.getByRole('button',{name:'إغلاق المعاينة',exact:true}).click();
      await expect(localPane).toHaveCount(0);
      await editor.getByRole('button',{name:'معاينة '+large.name,exact:true}).click();
      await expect(localPane.locator('canvas')).toHaveAttribute('data-pdf-ready','true');
      await expect(numberInput).toHaveValue(number);
      const response = view.waitForResponse(r => new URL(r.url()).pathname === '/api/internal/notes' && r.request().method() === 'POST');
      await editor.getByRole('button', { name: 'إرسال للمراجعة', exact: true }).click();
      const saved = await response;
      expect(saved.status(), await saved.text()).toBe(200);
      const { commands, files } = await readMemoCreates(view);
      await stopMemoCapture(view);
      expect(commands).toHaveLength(1);
      expect(files[0]).toHaveLength(1);
      expect(files[0][0].bytes.length).toBe(large.buffer.length);
      const command = commands[0];
      id = (await saved.json()).id;
      expect(id).toBeTruthy();
      expect(command.noteId).toBe(id);
      expect(command.candidate.saveAsDraft).toBe(false);
      await expect(heading).toHaveCount(0);

      const stored = await json(view, '/api/notes/' + id + '?includeAttachmentData=false');
      expect(stored.attachmentData ?? null).toBeNull();
      const legacyDetail = await json(view, '/api/notes/' + id);
      expect(Buffer.from(legacyDetail.attachmentData, 'base64').equals(large.buffer)).toBe(true);
      expect(stored).toMatchObject({
        id, noteNumber: number, companyId: company.id, noteTypeId: type.id,
        status: 'COMPLETE', createdBy: owner.id, notes: 'CI correction fixture',
      });
      expect(stored.writingDate.slice(0, 10)).toBe('2026-11-20');
      expect(stored.arrivalAt.slice(0, 10)).toBe('2026-11-24');
      expect(stored.fieldValues.map(f => f.fieldId).sort()).toEqual(fields.map(f => f.fieldId).sort());
      expect(stored.fieldValues.every(f => f.fieldValue === 'Correct')).toBe(true);
      const attachmentPath = '/api/internal/notes/' + id + '/attachments';
      const savedFiles = await json(view, attachmentPath);
      expect(savedFiles).toHaveLength(1);
      expect(savedFiles[0].fileName).toBe(large.name);
      const downloaded = await view.request.get(attachmentPath + '/' + savedFiles[0].id);
      expect(downloaded.status()).toBe(200);
      expect((await downloaded.body()).equals(large.buffer)).toBe(true);
      const registered = await json(view, '/api/notes?noteNumber=' + number + '&pageNumber=1&pageSize=25');
      expect(registered.totalCount).toBe(1);
      expect(registered.items.map(item => item.noteId)).toEqual([id]);
      expect(registered.items[0]).toMatchObject({ hasAttachment: true, createdByName: 'CI correction DATA_ENTRY' });
      // Verify the register in the already authenticated editor tab after
      // creation, rather than opening a second application startup session.
      await expect(view.getByRole('heading', { name: 'سجل مذكرات التدقيق' })).toBeVisible();
      await view.getByPlaceholder('بحث بالرقم...').fill(number);
      const table = view.locator('table[aria-label="سجل مذكرات التدقيق"]');
      await expect(table).toBeVisible();
      await expect(table.locator('thead th').filter({ hasText: /^مدخل البيانات$/ })).toBeVisible();
      const row = table.locator('tbody tr').filter({ has: view.getByRole('button', { name: number, exact: true }) });
      await expect(row.locator('td[data-column="creator"]')).toHaveText('CI correction DATA_ENTRY');
      for (const label of ['عرض', 'ربط', 'المصدر', 'معاينة']) {
        const button = row.getByRole('button', { name: label, exact: true });
        await expect(button).toBeVisible();
        const box = await button.boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
      }
      await row.getByRole('button', { name: 'معاينة', exact: true }).click();
      const detailsDialog = view.getByRole('dialog', { name: 'تفاصيل المذكرة رقم ' + number });
      const preview = detailsDialog.getByRole('region', { name: 'معاينة المرفق: ' + large.name });
      const dataPane = detailsDialog.getByRole('region', { name: 'بيانات المذكرة', exact: true });
      await expect(preview).toBeVisible();
      await expect(dataPane).toBeVisible();
      await expect(dataPane.getByText('20/11/2026', {exact:true})).toBeVisible();
      const dataRect = await dataPane.boundingBox(), previewRect = await preview.boundingBox();
      if (view.viewportSize().width >= 1024) {
        expect(previewRect.x + previewRect.width).toBeLessThanOrEqual(dataRect.x + 1);
      }
      await preview.getByRole('button', {name:'إغلاق المعاينة',exact:true}).click();
      await expect(preview).toHaveCount(0);
      await view.getByRole('dialog', { name: 'تفاصيل المذكرة رقم ' + number }).getByTitle('إغلاق', { exact: true }).click();

      // Oversized requests still fail before persistence; do not remove the
      // bounded proxy limit to fix normal scans.
      const oversized = { ...command, operationId: randomUUID(), noteId: randomUUID(),
        candidate: { ...command.candidate, noteNumber: '88064308' } };
      const ownerToken = (await json(view, '/api/admin/csrf')).token;
      const tooLarge = await view.request.post('/api/internal/notes', {
        headers: { 'X-CSRF-TOKEN': ownerToken },
        multipart: memoMultipart(oversized, memoFile('oversize.pdf', Buffer.alloc(13 * 1024 * 1024))),
      });
      expect(tooLarge.status()).toBe(413);
      expect((await json(view, '/api/notes?noteNumber=88064308&pageNumber=1&pageSize=25')).totalCount).toBe(0);

      // A reviewer cannot submit a new memo even with a valid CSRF token.
      const { token } = await json(reviewer.page, '/api/admin/csrf');
      const denied = { ...command, operationId: randomUUID(), noteId: randomUUID(),
        candidate: { ...command.candidate, noteNumber: '88064309' } };
      const forbidden = await reviewer.page.request.post('/api/internal/notes', {
        headers: { 'X-CSRF-TOKEN': token }, multipart: memoMultipart(denied),
      });
      expect(forbidden.status()).toBe(403);
      expect((await json(page, '/api/notes?noteNumber=88064309&pageNumber=1&pageSize=25')).totalCount).toBe(0);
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
      await expect(reviewer.page.getByLabel('سبب الإعادة (ملاحظة عامة)')).toHaveValue('');
      await reviewer.page.getByRole('checkbox', { name: field.fieldNameAr, exact: true }).check();
      await expect(reviewer.page.getByRole('button', { name: 'تأكيد الإعادة' })).toBeDisabled();
      const reasonSelect = reviewer.page.getByRole('combobox', { name: 'ملاحظة التصحيح — ' + field.fieldNameAr, exact: true });
      await expect(reasonSelect).toBeVisible({ timeout: 10000 });
      await expect(reasonSelect.locator('option', { hasText: guidance })).toHaveCount(1);
      await reasonSelect.selectOption({ value: guidance }, { timeout: 10000 });
      await expect(reasonSelect).toHaveValue(guidance);
      await expect(reviewer.page.getByRole('button', { name: 'تأكيد الإعادة' })).toBeEnabled();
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

    await test.step('administrator edits approved memo text without reopening workflow', async () => {
      const before = await details();
      const route = '/api/internal/notes/' + id + '/admin/text';
      const text = 'ملاحظة إدارية بعد الاعتماد';
      for (const actorPage of [owner.page, reviewer.page]) {
        await openNote(actorPage);
        await expect(actorPage.getByRole('button', { name: 'تعديل الملاحظات إدارياً', exact: true })).toHaveCount(0);
        const { token } = await json(actorPage, '/api/admin/csrf');
        const denied = await actorPage.request.put(route, { headers: { 'X-CSRF-TOKEN': token },
          data: { expectedUpdatedAt: before.updatedAt, notes: text } });
        expect(denied.status()).toBe(403);
      }
      await openNote(page);
      await page.getByRole('button', { name: 'تعديل الملاحظات إدارياً', exact: true }).click();
      const textField = page.getByRole('textbox', { name: 'الملاحظات الإدارية', exact: true });
      await expect(textField).toBeVisible({ timeout: 10000 });
      await expect(textField).toHaveValue(before.notes ?? '');
      await textField.fill(text);
      const pending = page.waitForResponse(r => new URL(r.url()).pathname === route && r.request().method() === 'PUT');
      await page.getByRole('button', { name: 'حفظ الملاحظات الإدارية', exact: true }).click();
      const response = await pending;
      expect(response.status(), await response.text()).toBe(200);
      expect(response.request().postDataJSON()).toEqual({ expectedUpdatedAt: before.updatedAt, notes: text });
      await expect(page.getByText('تم حفظ الملاحظات الإدارية بنجاح.', { exact: true })).toBeVisible();
      const after = await details();
      expect(after).toMatchObject({ status: 'APPROVED', notes: text, approvedAt: before.approvedAt, createdBy: before.createdBy });
      expect(after.updatedAt).not.toBe(before.updatedAt);
      expect(after.fieldValues).toEqual(before.fieldValues);
      expect(after.reviewHistory).toEqual(before.reviewHistory);
      const { token } = await json(page, '/api/admin/csrf');
      const stale = await page.request.put(route, { headers: { 'X-CSRF-TOKEN': token },
        data: { expectedUpdatedAt: before.updatedAt, notes: 'stale overwrite' } });
      expect(stale.status()).toBe(409);
      expect((await details()).notes).toBe(text);
      const audit = await json(page, '/api/admin/audit-logs?companyId=' + company.id + '&noteNumber=' + number + '&pageSize=100');
      expect(audit.items.filter(item => item.actionType === 'ADMIN_EDIT_NOTE')).toHaveLength(1);

      // Restore the synthetic fixture text via the same UI for the downstream historical PDF seed.
      await page.getByRole('button', { name: 'تعديل الملاحظات إدارياً', exact: true }).click();
      await page.getByRole('textbox', { name: 'الملاحظات الإدارية', exact: true }).fill(before.notes ?? '');
      const restoring = page.waitForResponse(r => new URL(r.url()).pathname === route && r.request().method() === 'PUT');
      await page.getByRole('button', { name: 'حفظ الملاحظات الإدارية', exact: true }).click();
      expect((await restoring).status()).toBe(200);
      await expect(page.getByText('تم حفظ الملاحظات الإدارية بنجاح.', { exact: true })).toBeVisible();
      expect((await details()).notes).toBe(before.notes);
    });

    await test.step('administrator edits approved indicators with workflow and historical data preserved', async () => {
      const before = await details();
      const route = '/api/internal/notes/' + id + '/admin/indicators';
      const reason = 'تصحيح مؤشر إداري بعد الاعتماد';
      const values = before.fieldValues.filter(v => fields.some(f => f.fieldId === v.fieldId))
        .map(v => ({ fieldId: v.fieldId, value: v.fieldId === field.fieldId ? 'Incorrect' : v.fieldValue,
          inactiveReason: v.fieldId === field.fieldId ? reason : v.inactiveReason ?? null }));
      const command = { expectedUpdatedAt: before.updatedAt, markAllIndicatorsCorrect: false, fieldValues: values };
      for (const actorPage of [owner.page, reviewer.page]) {
        await openNote(actorPage);
        await expect(actorPage.getByRole('button', { name: 'تعديل المؤشرات إدارياً', exact: true })).toHaveCount(0);
        const { token } = await json(actorPage, '/api/admin/csrf');
        expect((await actorPage.request.put(route, { headers: { 'X-CSRF-TOKEN': token }, data: command })).status()).toBe(403);
      }
      await openNote(page);
      await page.getByRole('button', { name: 'تعديل المؤشرات إدارياً', exact: true }).click();
      const editor = page.getByRole('region', { name: 'تعديل المؤشرات إدارياً', exact: true });
      const select = editor.getByRole('combobox', { name: 'التقييم الإداري — ' + field.fieldNameAr, exact: true });
      await expect(select).toHaveValue('1');
      await select.selectOption('2');
      await editor.getByRole('textbox', { name: 'ملاحظة إدارية — ' + field.fieldNameAr, exact: true }).fill(reason);
      const pending = page.waitForResponse(r => new URL(r.url()).pathname === route && r.request().method() === 'PUT');
      await editor.getByRole('button', { name: 'حفظ المؤشرات الإدارية', exact: true }).click();
      const response = await pending;
      expect(response.status(), await response.text()).toBe(200);
      expect(response.request().postDataJSON()).toMatchObject({ expectedUpdatedAt: before.updatedAt, markAllIndicatorsCorrect: false });
      await expect(editor.getByText('تم حفظ المؤشرات الإدارية بنجاح.', { exact: true })).toBeVisible();
      const after = await details();
      expect(after).toMatchObject({ status: 'APPROVED', approvedAt: before.approvedAt, approvedBy: before.approvedBy, notes: before.notes });
      expect(after.updatedAt).not.toBe(before.updatedAt);
      expect(after.reviewHistory).toEqual(before.reviewHistory);
      expect(after.relatedNoteIds).toEqual(before.relatedNoteIds);
      expect(after.fieldValues.find(v => v.fieldId === field.fieldId)).toMatchObject({ fieldValue: 'Incorrect', inactiveReason: reason });
      expect(after.fieldValues.filter(v => v.fieldId !== field.fieldId)).toEqual(before.fieldValues.filter(v => v.fieldId !== field.fieldId));
      const { token } = await json(page, '/api/admin/csrf');
      expect((await page.request.put(route, { headers: { 'X-CSRF-TOKEN': token }, data: command })).status()).toBe(409);
      const audit = await json(page, '/api/admin/audit-logs?companyId=' + company.id + '&noteNumber=' + number + '&pageSize=100');
      expect(audit.items.filter(item => item.actionType === 'ADMIN_EDIT_NOTE')).toHaveLength(3);
    });

    await test.step('administrator updates approved facility metadata without changing the company or approval', async () => {
      const before = await details();
      const route = '/api/internal/notes/' + id + '/admin/approved-metadata';
      const factory = await post(page, '/api/master/factories', { name: 'CI approved factory', companyId: company.id, isActive: true });
      const line = await post(page, '/api/master/production-lines', { name: 'CI approved line', factoryId: factory.id, isActive: true });
      const other = await post(page, '/api/master/companies', { name: 'CI foreign approved company ' + randomUUID(), isActive: true });
      const foreign = await post(page, '/api/master/factories', { name: 'CI foreign approved factory', companyId: other.id, isActive: true });
      const metadata = { noteNumber: before.noteNumber, companyId: before.companyId, noteTypeId: before.noteTypeId,
        factoryId: factory.id, productionLineId: line.id, writingDate: before.writingDate?.slice(0,10) ?? null, arrivalAt: before.arrivalAt.slice(0,10) };
      const command = { expectedUpdatedAt: before.updatedAt, metadata };
      for (const actorPage of [owner.page, reviewer.page]) {
        await openNote(actorPage);
        await expect(actorPage.getByRole('button', { name: 'تعديل بيانات المذكرة المعتمدة', exact: true })).toHaveCount(0);
        const { token } = await json(actorPage, '/api/admin/csrf');
        expect((await actorPage.request.put(route, { headers: { 'X-CSRF-TOKEN': token }, data: command })).status()).toBe(403);
      }
      await openNote(page);
      await page.getByRole('button', { name: 'تعديل بيانات المذكرة المعتمدة', exact: true }).click();
      const editor = page.getByRole('region', { name: 'تعديل بيانات المذكرة المعتمدة', exact: true });
      await expect(editor.getByRole('textbox', { name: 'الشركة الحالية' })).toHaveJSProperty('readOnly', true);
      await expect(editor.getByRole('textbox', { name: 'نوع المذكرة الحالي' })).toHaveJSProperty('readOnly', true);
      await expect(editor.getByRole('textbox', { name: 'رقم المذكرة الإداري' })).toHaveValue(number);
      const factorySelect = editor.getByRole('combobox', { name: 'المعمل الإداري' });
      await expect(factorySelect.locator('option[value="' + foreign.id + '"]')).toHaveCount(0);
      await factorySelect.selectOption(factory.id);
      const lineSelect = editor.getByRole('combobox', { name: 'خط الإنتاج الإداري' });
      await lineSelect.selectOption(line.id);
      const pending = page.waitForResponse(r => new URL(r.url()).pathname === route && r.request().method() === 'PUT');
      await editor.getByRole('button', { name: 'حفظ البيانات الإدارية', exact: true }).click();
      const response = await pending;
      expect(response.status(), await response.text()).toBe(200);
      expect(response.request().postDataJSON()).toEqual(command);
      await expect(editor.getByText('تم حفظ بيانات المذكرة المعتمدة بنجاح.', { exact: true })).toBeVisible();
      const after = await details();
      expect(after).toMatchObject({ status: 'APPROVED', companyId: before.companyId, noteTypeId: before.noteTypeId,
        factoryId: factory.id, productionLineId: line.id, approvedAt: before.approvedAt, notes: before.notes });
      expect(after.fieldValues).toEqual(before.fieldValues);
      expect(after.reviewHistory).toEqual(before.reviewHistory);
      expect(after.relatedNoteIds).toEqual(before.relatedNoteIds);
      const { token } = await json(page, '/api/admin/csrf');
      const put = data => page.request.put(route, { headers: { 'X-CSRF-TOKEN': token }, data });
      expect((await put(command)).status()).toBe(409);
      expect((await put({ expectedUpdatedAt: after.updatedAt, metadata: { ...metadata, companyId: other.id } })).status()).toBe(400);
      expect((await put({ expectedUpdatedAt: after.updatedAt, metadata: { ...metadata, factoryId: foreign.id, productionLineId: null } })).status()).toBe(400);
      expect((await details()).updatedAt).toBe(after.updatedAt);
      const audit = await json(page, '/api/admin/audit-logs?companyId=' + company.id + '&noteNumber=' + number + '&pageSize=100');
      expect(audit.items.filter(item => item.actionType === 'ADMIN_EDIT_NOTE')).toHaveLength(4);
    });

    await test.step('approved number and dates can be corrected without creating another memo', async () => {
      const before = await details();
      const replacement = '88064308';
      const route = '/api/internal/notes/' + id + '/admin/approved-metadata';
      await openNote(page);
      const editor = page.getByRole('region', { name: 'تعديل بيانات المذكرة المعتمدة', exact: true });
      const openEditor = () => editor.getByRole('button', { name: 'تعديل بيانات المذكرة المعتمدة', exact: true }).click();
      const numberInput = editor.getByRole('textbox', { name: 'رقم المذكرة الإداري', exact: true });
      const writing = editor.getByLabel('تاريخ التحرير الإداري', { exact: true });
      const arrival = editor.getByLabel('تاريخ الورود الإداري', { exact: true });
      const save = editor.getByRole('button', { name: 'حفظ البيانات الإدارية', exact: true });
      const persist = async () => {
        const pending = page.waitForResponse(r => new URL(r.url()).pathname === route && r.request().method() === 'PUT');
        await save.click();
        const response = await pending;
        expect(response.status(), await response.text()).toBe(200);
        await expect(editor.getByText('تم حفظ بيانات المذكرة المعتمدة بنجاح.', { exact: true })).toBeVisible();
        return response.request().postDataJSON();
      };
      await openEditor();
      await expect(numberInput).toHaveValue(before.noteNumber);
      await numberInput.fill(replacement);
      await writing.fill('2026-11-26');
      await arrival.fill('2026-11-25');
      await expect(save).toBeDisabled();
      await writing.fill('2026-11-19');
      const command = await persist();
      expect(command).toMatchObject({ expectedUpdatedAt: before.updatedAt, metadata: { noteNumber: replacement, writingDate: '2026-11-19', arrivalAt: '2026-11-25' } });
      const after = await details();
      expect(after).toMatchObject({ id, noteNumber: replacement, status: 'APPROVED', approvedAt: before.approvedAt, approvedBy: before.approvedBy, factoryId: before.factoryId, productionLineId: before.productionLineId });
      expect(after.writingDate.slice(0,10)).toBe('2026-11-19');
      expect(after.arrivalAt.slice(0,10)).toBe('2026-11-25');
      expect(after.fieldValues).toEqual(before.fieldValues);
      expect(after.reviewHistory).toEqual(before.reviewHistory);
      const register = n => json(page, '/api/notes?noteNumber=' + n + '&pageNumber=1&pageSize=25');
      expect((await register(number)).totalCount).toBe(0);
      expect((await register(replacement)).items.map(n => n.noteId)).toEqual([id]);
      // Restore the shared fixture number/dates through the same UI.
      await openEditor();
      await numberInput.fill(before.noteNumber);
      await writing.fill(before.writingDate?.slice(0,10) ?? '');
      await arrival.fill(before.arrivalAt.slice(0,10));
      await persist();
      const restored = await details();
      expect(restored).toMatchObject({ id, noteNumber: before.noteNumber, writingDate: before.writingDate, arrivalAt: before.arrivalAt, status: 'APPROVED', approvedAt: before.approvedAt });
      expect(restored.reviewHistory).toEqual(before.reviewHistory);
      expect((await register(number)).items.map(n => n.noteId)).toEqual([id]);
      expect((await register(replacement)).totalCount).toBe(0);
    });

    await test.step('reviewer finds and completes an unreviewed field in the real indicator queue', async () => {
      const queueNumber = '88064302';
      const queueId = randomUUID();
      const route = '/api/notes/incomplete-indicators';
      await post(owner.page, '/api/internal/notes', {
        operationId: randomUUID(), noteId: queueId,
        candidate: {
          noteNumber: queueNumber, companyId: company.id, noteTypeId: type.id,
          writingDate: '2026-11-20', arrivalAt: '2026-11-24',
          saveAsDraft: true, markAllIndicatorsCorrect: false,
          fieldValues: fields.map(f => ({ fieldId: f.fieldId, value: f.fieldId === field.fieldId ? 'Unreviewed' : 'Correct' })),
        },
        notes: 'CI incomplete indicator fixture', relatedNoteIds: [], duplicateResolution: null,
      });
      const before = await json(owner.page, '/api/notes/' + queueId);
      expect(before.status).toBe('DRAFT');
      const searchRoute = route + '?pageNumber=1&pageSize=1&search=' + queueNumber;
      const found = await json(reviewer.page, searchRoute);
      expect(found).toMatchObject({ totalCount: 1, totalPages: 1, items: [{
        noteId: queueId, fieldId: field.fieldId, noteNumber: queueNumber, currentValue: 'Unreviewed',
        updatedAt: before.updatedAt, incompleteFieldCount: 1, queueTotalCount: 1,
      }] });
      expect((await owner.page.request.get(searchRoute)).status()).toBe(403);
      const command = { noteId: queueId, fieldId: field.fieldId, value: 2,
        expectedUpdatedAt: before.updatedAt, reason: 'CI indicator completion reason' };
      const ownerToken = (await json(owner.page, '/api/admin/csrf')).token;
      expect((await owner.page.request.post(route + '/complete', {
        headers: { 'X-CSRF-TOKEN': ownerToken }, data: command,
      })).status()).toBe(403);

      await reviewer.page.goto('/?view=incomplete');
      const search = reviewer.page.getByPlaceholder('ابحث برقم المذكرة، الشركة، اسم المؤشر...');
      await expect(search).toBeVisible();
      await search.fill(queueNumber);
      const row = reviewer.page.getByRole('row').filter({
        has: reviewer.page.getByRole('button', { name: queueNumber, exact: true }),
      });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(field.fieldNameAr);
      await row.getByRole('button', { name: 'استكمال التقييم', exact: true }).click();
      await reviewer.page.getByLabel('التقييم الجديد *').selectOption('2');
      const save = reviewer.page.getByRole('button', { name: 'حفظ التقييم', exact: true });
      await expect(save).toBeDisabled();
      await reviewer.page.getByLabel('سبب التقييم (إلزامي)').fill(command.reason);
      const saved = reviewer.page.waitForResponse(r => new URL(r.url()).pathname === route + '/complete' && r.request().method() === 'POST');
      await save.click();
      expect((await saved).status()).toBe(204);
      await expect(reviewer.page.getByText('تم تحديث المؤشر بنجاح.')).toBeVisible();
      await expect(row).toHaveCount(0);
      expect(await json(reviewer.page, searchRoute)).toMatchObject({ totalCount: 0, items: [] });
      const after = await json(owner.page, '/api/notes/' + queueId);
      expect(after.status).toBe(before.status);
      expect(after.updatedAt).not.toBe(before.updatedAt);
      expect(after.fieldValues.find(f => f.fieldId === field.fieldId)).toMatchObject({
        fieldValue: 'Incorrect', inactiveReason: command.reason,
      });
      expect(after.reviewHistory.filter(event => event.action === 'COMPLETE_UNREVIEWED_FIELD')).toHaveLength(1);
      const reviewerToken = (await json(reviewer.page, '/api/admin/csrf')).token;
      expect((await reviewer.page.request.post(route + '/complete', {
        headers: { 'X-CSRF-TOKEN': reviewerToken }, data: command,
      })).status()).toBe(409);
      expect(await json(owner.page, '/api/notes/' + queueId)).toEqual(after);
    });
  } finally {
    await reviewer?.context.close();
    await owner.context.close();
  }
});
