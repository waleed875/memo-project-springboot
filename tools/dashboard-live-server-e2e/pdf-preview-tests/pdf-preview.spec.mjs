import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { memoMultipart, memoFile, memoCommand } from '../memo-create-fixture.mjs';
import { pdf } from '../pdf-fixture.mjs';

const baseURL = 'http://127.0.0.1:8081';
const number = '88064401';

async function json(page, path) {
  const response = await page.request.get(path);
  expect(response.status(), path).toBe(200);
  return response.json();
}

async function post(page, path, data, file) {
  const { token } = await json(page, '/api/admin/csrf');
  const response = await page.request.post(path, {
    headers: { 'X-CSRF-TOKEN': token },
    ...(path === '/api/internal/notes' ? { multipart: memoMultipart(data, file) } : { data }),
  });
  expect(response.status(), path).toBe(200);
  return response.json();
}

async function login(page, username, password, role, rotated) {
  await page.goto('/?view=admin');
  async function submit(secret) {
    await page.getByLabel('اسم المستخدم', { exact: true }).fill(username);
    await page.getByLabel('كلمة المرور', { exact: true }).fill(secret);
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/admin/login' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'تسجيل الدخول', exact: true }).click();
    return response;
  }
  async function respectLimit(response) {
    const retryAfter = response.headers()['retry-after'];
    expect(retryAfter).toMatch(/^\d+$/);
    const seconds = Number(retryAfter);
    expect(seconds).toBeGreaterThanOrEqual(1);
    expect(seconds).toBeLessThanOrEqual(60);
    expect((await json(page, '/api/admin/session')).authenticated).toBe(false);
    await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
  }
  let result = await submit(password);
  if (result.status() === 429) {
    await respectLimit(result);
    result = await submit(password);
  }
  expect(result.status()).toBe(200);
  if (rotated) {
    await expect(page.getByText('يجب عليك تعيين كلمة مرور جديدة لحسابك للمتابعة لأسباب أمنية.')).toBeVisible();
    await page.getByPlaceholder('كلمة مرور من اختيارك').fill(rotated);
    await page.getByPlaceholder('أعد إدخال كلمة المرور').fill(rotated);
    const changed = page.waitForResponse(r => new URL(r.url()).pathname === '/api/auth/change-password' && r.request().method() === 'POST');
    const relogin = page.waitForResponse(r => new URL(r.url()).pathname === '/api/admin/login' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'حفظ والدخول' }).click();
    expect((await changed).status()).toBe(200);
    let afterRotation = await relogin;
    if (afterRotation.status() === 429) {
      await respectLimit(afterRotation);
      await page.goto('/?view=admin');
      afterRotation = await submit(rotated);
    }
    expect(afterRotation.status()).toBe(200);
  }
  await expect.poll(async () => {
    const s = await json(page, '/api/admin/session');
    return s.authenticated ? s.role : null;
  }).toBe(role);
}

async function provision(admin, browser, roles, role) {
  const username = 'pdfpreview.' + role.toLowerCase() + '.' + randomUUID().slice(0, 8);
  const password = 'CI-Only-Initial-' + randomUUID();
  const rotated = 'CI-Only-Rotated-' + randomUUID();
  const roleId = roles.find(r => r.code === role)?.id;
  expect(roleId).toBeTruthy();
  const created = await post(admin, '/api/admin/users', {
    user: { username, fullName: 'CI PDF preview ' + role, roleId, isActive: true, mustChangePassword: true },
    newPassword: password,
  });
  const context = await browser.newContext({ baseURL });
  context.setDefaultTimeout(20000);
  context.setDefaultNavigationTimeout(30000);
  try {
    const page = await context.newPage();
    await login(page, username, password, role, rotated);
    return { context, page, id: created.id };
  } catch (error) {
    await context.close();
    throw error;
  }
}



test('real Docker PDF preview: authorized bytes, switching, no automatic download and access denial', async ({ browser, page }) => {
  test.setTimeout(420000);
  expect(process.env.GITHUB_ACTIONS).toBe('true');
  const adminPassword = process.env.MEMO_CI_CORRECTION_ADMIN_PASSWORD;
  expect(Boolean(adminPassword)).toBe(true);
  await login(page, 'admin', adminPassword, 'ADMIN');
  const roles = await json(page, '/api/admin/roles');
  const contexts = [];
  let testFailure;
  try {
    const owner = await provision(page, browser, roles, 'DATA_ENTRY');
    contexts.push(owner.context);
    const foreign = await provision(page, browser, roles, 'DATA_ENTRY');
    contexts.push(foreign.context);
    const reviewer = await provision(page, browser, roles, 'REVIEWER');
    contexts.push(reviewer.context);
    const guest = await browser.newContext({ baseURL });
    guest.setDefaultTimeout(20000);
    contexts.push(guest);
    const company = await post(page, '/api/master/companies', { name: 'CI PDF ' + randomUUID(), isActive: true });
    const type = (await json(page, '/api/master/note-types')).find(t => t.code === 'ENTRY' && t.isActive);
    expect(type).toBeTruthy();
    const fields = (await json(page, '/api/master/note-types/' + type.id + '/fields')).filter(f => f.isActive);
    const id = randomUUID();
    const firstBytes = pdf('First synthetic document', 'Second page of first document');
    await post(owner.page, '/api/internal/notes', {
      operationId: randomUUID(), noteId: id,
      candidate: {
        noteNumber: number, companyId: company.id, noteTypeId: type.id,
        writingDate: '2026-11-20', arrivalAt: '2026-11-24',
        saveAsDraft: false, markAllIndicatorsCorrect: true,
        fieldValues: fields.map(f => ({ fieldId: f.fieldId, value: 'Correct' })),
      },
      notes: 'CI PDF fixture', relatedNoteIds: [], duplicateResolution: null,
    }, memoFile('first.pdf', firstBytes));
    const base = '/api/internal/notes/' + id + '/attachments';
    const files = [
      { name: 'first.pdf', bytes: firstBytes, id: (await json(owner.page, base)).find(f => f.fileName === 'first.pdf').id },
      { name: 'second.pdf', bytes: pdf('Second synthetic document') },
    ];
    for (const file of files.slice(1)) {
      const detail = await json(page, '/api/notes/' + id);
      const { token } = await json(page, '/api/admin/csrf');
      const response = await page.request.post('/api/internal/notes/' + id + '/admin/attachments', {
        headers: { 'X-CSRF-TOKEN': token },
        multipart: { expectedUpdatedAt: detail.updatedAt, file: { name: file.name, mimeType: 'application/pdf', buffer: file.bytes } },
      });
      expect(response.status()).toBe(200);
      file.id = (await response.json()).id;
    }
    const listed = await json(owner.page, base);
    expect(listed.map(f => f.fileName).sort()).toEqual(files.map(f => f.name).sort());
    expect(listed).toHaveLength(2);
    for (const actor of [owner.page, reviewer.page]) {
      for (const file of files) {
        const response = await actor.request.get(base + '/' + file.id + '?preview=true');
        expect(response.status()).toBe(200);
        expect(response.headers()['content-type']).toContain('application/pdf');
        expect(await response.body()).toEqual(file.bytes);
      }
    }
    for (const path of [base, ...files.map(f => base + '/' + f.id + '?preview=true'), base + '/primary?preview=true']) {
      expect((await guest.request.get(path)).status()).toBe(401);
      expect((await foreign.page.request.get(path)).status()).toBe(404);
    }
    const downloads = [];
    owner.page.on('download', download => downloads.push(download.suggestedFilename()));
    await owner.page.goto('/?view=memos');
    await owner.page.getByPlaceholder('بحث بالرقم...').fill(number);
    await owner.page.getByRole('button', { name: number, exact: true }).click();
    await owner.page.getByRole('button', { name: 'معاينة مباشرة في الموقع' }).click();

    // Inspect actual rendered pixels, not the browser's native PDF viewer.
    async function assertPreview(file, target = owner.page) {
      const canvas = target.getByRole('img', { name: file.name, exact: true });
      try {
        await expect(canvas).toHaveAttribute('data-pdf-ready', 'true');
      } catch (error) {
        // Include the visible preview failure, if any, in CI instead of
        // reporting only a missing canvas after a timeout.
        const alerts = await target.getByRole('alert').allTextContents();
        throw new Error('PDF preview not ready for ' + file.name +
          '; visible alerts: ' + JSON.stringify(alerts), { cause: error });
      }
      const painted = await canvas.evaluate(c => {
        const context = c.getContext('2d');
        const pixels = context.getImageData(0, 0, c.width, c.height).data;
        let dark = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i + 3] > 0 && pixels[i] < 100 && pixels[i+1] < 100 && pixels[i+2] < 100) dark++;
        }
        return { dark, image: c.toDataURL() };
      });
      expect(painted.dark, 'PDF text must be drawn onto the canvas').toBeGreaterThan(30);
      return painted.image;
    }
    const first = files.find(f => f.name === listed[0].fileName);
    const second = files.find(f => f.name !== first.name);
    const firstImage = await assertPreview(first);
    await test.info().attach('first-pdf-preview', { body: await owner.page.getByRole('img', { name: first.name, exact: true }).screenshot(), contentType: 'image/png' });
    await owner.page.getByRole('button', { name: new RegExp(second.name.replace('.', '\\.')) }).click();
    const secondImage = await assertPreview(second);
    expect(secondImage).not.toEqual(firstImage);
    await expect(owner.page.getByRole('img', { name: first.name, exact: true })).toHaveCount(0);
    await owner.page.getByRole('button', { name: 'إغلاق المعاينة' }).click();
    await expect(owner.page.getByRole('img', { name: second.name, exact: true })).toHaveCount(0);
    expect(downloads).toEqual([]);

    await test.step('real multipage navigation and zoom', async () => {
      const multi = files.find(file => file.name === 'first.pdf');
      await owner.page.getByRole('button', { name: 'معاينة مباشرة في الموقع' }).click();
      if (first.name !== multi.name) await owner.page.getByRole('button', { name: /first\.pdf/ }).click();
      const original = await assertPreview(multi);
      const canvas = owner.page.getByRole('img', { name: multi.name, exact: true });
      await expect(owner.page.getByText('صفحة 1 من 2', { exact: true })).toBeVisible();
      await expect(owner.page.getByRole('button', { name: 'الصفحة السابقة' })).toBeDisabled();
      await owner.page.getByRole('button', { name: 'الصفحة التالية' }).click();
      await expect(owner.page.getByText('صفحة 2 من 2', { exact: true })).toBeVisible();
      expect(await assertPreview(multi)).not.toEqual(original);
      await expect(owner.page.getByRole('button', { name: 'الصفحة التالية' })).toBeDisabled();
      const before = await canvas.evaluate(c => c.width);
      await owner.page.getByRole('button', { name: 'تكبير', exact: true }).click();
      await expect.poll(() => canvas.evaluate(c => c.width)).toBeGreaterThan(before);
      await assertPreview(multi);
      await owner.page.getByRole('button', { name: 'تصغير', exact: true }).click();
      await expect.poll(() => canvas.evaluate(c => c.width)).toBe(before);
      await assertPreview(multi);
      await owner.page.getByRole('button', { name: 'الصفحة السابقة' }).click();
      await expect(owner.page.getByText('صفحة 1 من 2', { exact: true })).toBeVisible();
      expect(await assertPreview(multi)).toEqual(original);
      await owner.page.getByRole('button', { name: 'إغلاق المعاينة' }).click();
      await expect(canvas).toHaveCount(0);
      expect(downloads).toEqual([]);
    });

    // Deliberately abort only the next preview request to test the visible
    // network-error state. All successful byte checks use the real server.
    const firstPath = base + '/' + first.id + '?preview=true';
    const matchPreview = url => url.pathname + url.search === firstPath;
    const failOnce = route => route.abort('failed');
    await owner.page.route(matchPreview, failOnce);
    try {
      await owner.page.getByRole('button', { name: 'معاينة مباشرة في الموقع' }).click();
      const retry = owner.page.getByRole('button', { name: 'إعادة محاولة المعاينة' });
      await expect(retry).toBeVisible();
      await expect(owner.page.getByRole('img', { name: first.name, exact: true })).toHaveCount(0);
      await owner.page.unroute(matchPreview, failOnce);
      await retry.click();
      await assertPreview(first);
      await owner.page.getByRole('button', { name: 'إغلاق المعاينة' }).click();
    } finally {
      await owner.page.unroute(matchPreview, failOnce);
    }
    expect(downloads).toEqual([]);
    await test.step('real raster image preview uses authorized bytes and supports rotation and zoom',async()=>{
      const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAADAAAAAgCAIAAADbtmxLAAAAP0lEQVR4nO3OIQHAIAAAQSDeKqDpX2F+5iUTdwlu7vOMP1m3A19CRagIFaEiVISKUBEqQkWoCBWhIlSEilB5ASqYAUrDe5aOAAAAAElFTkSuQmCC','base64');
      const detail=await json(page,'/api/notes/'+id);
      const {token}=await json(page,'/api/admin/csrf');
      const upload=await page.request.post('/api/internal/notes/'+id+'/admin/attachments',{
        headers:{'X-CSRF-TOKEN':token},
        multipart:{expectedUpdatedAt:detail.updatedAt,file:{name:'scan.png',mimeType:'image/png',buffer:png}},
      });
      expect(upload.status()).toBe(200);
      const imageId=(await upload.json()).id;
      const path=base+'/'+imageId+'?preview=true';
      const imageResponse=await owner.page.request.get(path);
      expect(imageResponse.status()).toBe(200);
      expect(imageResponse.headers()['content-type']).toContain('image/png');
      expect(await imageResponse.body()).toEqual(png);
      expect((await guest.request.get(path)).status()).toBe(401);
      expect((await foreign.page.request.get(path)).status()).toBe(404);
      await owner.page.goto('/?view=memos');
      await owner.page.getByPlaceholder('بحث بالرقم...').fill(number);
      await owner.page.getByRole('button',{name:number,exact:true}).click();
      await owner.page.getByRole('button',{name:'معاينة مباشرة في الموقع'}).click();
      const image=owner.page.getByRole('img',{name:'scan.png',exact:true});
      await owner.page.getByRole('button',{name:/scan\.png/}).click();
      await expect(image).toHaveAttribute('data-image-ready','true');
      expect(await image.evaluate(el=>[el.naturalWidth,el.naturalHeight])).toEqual([48,32]);
      await owner.page.getByRole('button',{name:'تكبير',exact:true}).click();
      await expect.poll(()=>image.evaluate(el=>el.width)).toBe(60);
      await owner.page.getByRole('button',{name:'تدوير الصورة',exact:true}).click();
      await expect.poll(()=>image.evaluate(el=>el.style.transform)).toContain('rotate(90deg)');
      await test.info().attach('raster-preview',{body:await image.screenshot(),contentType:'image/png'});
      await owner.page.getByRole('button',{name:/first\.pdf/}).click();
      await expect(image).toHaveCount(0);
      await assertPreview(files[0]);
      await owner.page.getByRole('button',{name:'إغلاق المعاينة'}).click();
      expect(downloads).toEqual([]);
    });
    await test.step('historical-only attachment through the same protected preview', async () => {
      const legacyId = '88064402-0000-4000-8000-000000000001';
      const historical = pdf('Historical synthetic document');
      const legacyBase = '/api/internal/notes/' + legacyId + '/attachments';
      const metadata = await json(page, legacyBase);
      expect(metadata).toHaveLength(1);
      expect(metadata[0]).toMatchObject({ id: 'primary', fileName: 'historical.pdf', fileSize: historical.length });
      const response = await page.request.get(legacyBase + '/primary?preview=true');
      expect(response.status()).toBe(200);
      expect(response.headers()['content-type']).toContain('application/pdf');
      expect(await response.body()).toEqual(historical);
      expect((await guest.request.get(legacyBase + '/primary?preview=true')).status()).toBe(401);
      expect((await foreign.page.request.get(legacyBase + '/primary?preview=true')).status()).toBe(404);
      await page.goto('/?view=memos');
      await page.getByPlaceholder('بحث بالرقم...').fill('88064402');
      await page.getByRole('button', { name: '88064402', exact: true }).click();
      await page.getByRole('button', { name: 'معاينة مباشرة في الموقع' }).click();
      await assertPreview({ name: 'historical.pdf' }, page);
      const canvas = page.getByRole('img', { name: 'historical.pdf', exact: true });
      await test.info().attach('historical-pdf-preview', { body: await canvas.screenshot(), contentType: 'image/png' });
      await page.getByRole('button', { name: 'إغلاق المعاينة' }).click();
      await expect(canvas).toHaveCount(0);
    });
    await test.step('reviewer opens comprehensive detail from review queue and renders PDF', async () => {
      const reviewerDownloads = [];
      reviewer.page.on('download', download => reviewerDownloads.push(download.suggestedFilename()));
      await reviewer.page.goto('/?view=review');
      const row = reviewer.page.getByRole('row').filter({
        has: reviewer.page.getByRole('cell', { name: number, exact: true }),
      });
      // Clicking the row only opens the compact detail panel. Use its actual
      // comprehensive-view button to open MemoViewModal and the PDF viewer.
      await row.getByTitle('عرض شامل للمذكرة', { exact: true }).click();
      await expect(reviewer.page.getByRole('heading', { name: 'تفاصيل المذكرة رقم ' + number })).toBeVisible();
      await expect(reviewer.page.getByRole('region', { name: 'إدارة مرفقات المذكرة' })).toHaveCount(0);
      await reviewer.page.getByRole('button', { name: 'معاينة مباشرة في الموقع' }).click();
      await reviewer.page.getByRole('button',{name:new RegExp(first.name.replace('.','\\.'))}).click();
      await assertPreview(first, reviewer.page);
      await reviewer.page.getByRole('button', { name: 'إغلاق المعاينة' }).click();
      await expect(reviewer.page.getByRole('img', { name: first.name, exact: true })).toHaveCount(0);
      expect(reviewerDownloads).toEqual([]);
    });
    await test.step('approved entry source is editable by admin but read-only for owner and reviewer', async () => {
      const detail = () => json(page, '/api/notes/' + id);
      await post(reviewer.page, '/api/notes/' + id + '/start-review', { expectedUpdatedAt: (await detail()).updatedAt });
      await post(reviewer.page, '/api/notes/' + id + '/approve', { expectedUpdatedAt: (await detail()).updatedAt });
      const approved = await detail();
      expect(approved.status).toBe('APPROVED');
      const route = '/api/notes/' + id + '/source';
      const open = async actor => {
        await actor.goto('/?view=memos');
        await actor.getByPlaceholder('بحث بالرقم...').fill(number);
        await actor.getByRole('button', { name: number, exact: true }).click();
        await actor.getByRole('button', { name: /مصدر المذكرة/ }).click();
        await expect(actor.getByRole('heading', { name: 'مصدر مذكرة الإدخال (' + number + ')' })).toBeVisible();
      };
      await open(page);
      await page.getByRole('button', { name: 'مصدر آخر', exact: true }).click();
      await page.getByPlaceholder(/أدخل وصف وبيانات المصدر/).fill('CI admin approved source');
      const saved = page.waitForResponse(r => new URL(r.url()).pathname === route && r.request().method() === 'POST');
      await page.getByRole('button', { name: 'حفظ المصدر', exact: true }).click();
      expect((await saved).status()).toBe(200);
      await expect(page.getByRole('button', { name: 'إزالة المصدر', exact: true })).toBeEnabled();
      const persisted = await json(page, route + '?versioned=true');
      expect(persisted).toMatchObject({ sourceType: 'Other', otherDescription: 'CI admin approved source' });
      for (const [actor, status] of [[owner.page, 409], [reviewer.page, 403]]) {
        await open(actor);
        await expect(actor.getByPlaceholder(/أدخل وصف وبيانات المصدر/)).toHaveValue('CI admin approved source');
        await expect(actor.getByPlaceholder(/أدخل وصف وبيانات المصدر/)).toBeDisabled();
        await expect(actor.getByRole('button', { name: 'حفظ المصدر', exact: true })).toHaveCount(0);
        const { token } = await json(actor, '/api/admin/csrf');
        const response = await actor.request.post(route, { headers: { 'X-CSRF-TOKEN': token },
          data: { sourceType: 'Other', otherDescription: 'forbidden change', expectedSourceVersion: persisted.id + ':' + persisted.updatedAt, exitReferences: [], invoices: [] } });
        expect(response.status()).toBe(status);
      }
      expect(await json(page, route + '?versioned=true')).toEqual(persisted);
      const after = await detail();
      expect(after).toMatchObject({ status: 'APPROVED', approvedAt: approved.approvedAt, approvedBy: approved.approvedBy });
      expect(after.reviewHistory).toEqual(approved.reviewHistory);
      expect(after.fieldValues).toEqual(approved.fieldValues);
      for (const file of files) {
        expect(await (await page.request.get(base + '/' + file.id + '?preview=true')).body()).toEqual(file.bytes);
      }
    });
    await test.step('owner saves invoice PDF, preserves existing bytes, changes source and removes it through React', async () => {
      const sourceNoteId = randomUUID();
      const sourceNumber = '88064403';
      const sourceRoute = '/api/notes/' + sourceNoteId + '/source';
      const invoiceRoute = invoiceId => '/api/internal/notes/' + sourceNoteId + '/source/invoices/' + invoiceId + '/attachment?preview=true';
      const source = () => json(owner.page, sourceRoute + '?versioned=true');
      const detail = () => json(owner.page, '/api/notes/' + sourceNoteId);
      const attachment = { name: 'invoice-source.pdf', bytes: pdf('Invoice source document') };
      await post(owner.page, '/api/internal/notes', {
        operationId: randomUUID(), noteId: sourceNoteId,
        candidate: {
          noteNumber: sourceNumber, companyId: company.id, noteTypeId: type.id,
          writingDate: '2026-11-20', arrivalAt: '2026-11-24',
          saveAsDraft: true, markAllIndicatorsCorrect: true,
          fieldValues: fields.map(f => ({ fieldId: f.fieldId, value: 'Correct' })),
        },
        notes: 'CI source lifecycle fixture', relatedNoteIds: [], duplicateResolution: null,
      });
      expect((await owner.page.request.get(sourceRoute + '?versioned=true')).status()).toBe(204);
      const openSource = async () => {
        await owner.page.goto('/?view=memos');
        await owner.page.getByPlaceholder('بحث بالرقم...').fill(sourceNumber);
        await owner.page.getByRole('button', { name: sourceNumber, exact: true }).click();
        await owner.page.getByRole('button', { name: /مصدر المذكرة/ }).click();
        await expect(owner.page.getByRole('heading', { name: 'مصدر مذكرة الإدخال (' + sourceNumber + ')' })).toBeVisible();
        await expect(owner.page.getByRole('button', { name: 'حفظ المصدر', exact: true })).toBeEnabled();
      };
      const save = async () => {
        const response = owner.page.waitForResponse(r => new URL(r.url()).pathname === sourceRoute && r.request().method() === 'POST');
        await owner.page.getByRole('button', { name: 'حفظ المصدر', exact: true }).click();
        expect((await response).status()).toBe(200);
        await expect(owner.page.getByRole('button', { name: 'حفظ المصدر', exact: true })).toBeEnabled();
      };
      await openSource();
      await owner.page.getByRole('button', { name: 'فواتير', exact: true }).click();
      await owner.page.getByPlaceholder('مثال: INV-1049').fill('CI-INV-1');
      await owner.page.getByPlaceholder('اسم الجهة أو المستودع').fill('CI warehouse');
      await owner.page.getByLabel('مرفق الفاتورة', { exact: true }).setInputFiles({
        name: attachment.name, mimeType: 'application/pdf', buffer: attachment.bytes,
      });
      const add = owner.page.getByRole('button', { name: /إضافة الفاتورة للقائمة/ });
      await expect(add).toBeEnabled();
      await add.click();
      await save();
      const first = await source();
      expect(first.sourceType).toBe('Invoice');
      expect(first.invoices).toHaveLength(1);
      expect(first.invoices[0]).toMatchObject({ invoiceNumber: 'CI-INV-1', destination: 'CI warehouse',
        attachmentFileName: attachment.name, hasAttachment: true });
      const invoiceId = first.invoices[0].id;
      expect((await detail()).isLoot).toBe(false);
      await openSource();
      await owner.page.getByRole('button', { name: 'معاينة PDF', exact: true }).click();
      await assertPreview(attachment);
      await owner.page.getByRole('button', { name: 'إغلاق المعاينة', exact: true }).click();
      expect(downloads).toEqual([]);
      await owner.page.getByPlaceholder('مثال: INV-1049').fill('CI-INV-2');
      await add.click();
      await save();
      const second = await source();
      expect(second.invoices.map(i => i.invoiceNumber).sort()).toEqual(['CI-INV-1', 'CI-INV-2']);
      expect(second.invoices.find(i => i.id === invoiceId)).toMatchObject(first.invoices[0]);
      for (const actor of [owner.page, reviewer.page]) {
        const response = await actor.request.get(invoiceRoute(invoiceId));
        expect(response.status()).toBe(200);
        expect(response.headers()['content-type']).toContain('application/pdf');
        expect(await response.body()).toEqual(attachment.bytes);
      }
      expect((await guest.request.get(invoiceRoute(invoiceId))).status()).toBe(401);
      expect((await foreign.page.request.get(invoiceRoute(invoiceId))).status()).toBe(404);
      expect((await foreign.page.request.get(sourceRoute)).status()).toBe(403);
      const staleToken = first.id + ':' + first.updatedAt;
      const token = (await json(owner.page, '/api/admin/csrf')).token;
      const stale = await owner.page.request.post(sourceRoute, {
        headers: { 'X-CSRF-TOKEN': token },
        data: { sourceType: 'Loot', lootDescription: 'stale write', expectedSourceVersion: staleToken, exitReferences: [], invoices: [] },
      });
      expect(stale.status()).toBe(409);
      expect(await source()).toEqual(second);
      await openSource();
      const invoiceRow = owner.page.getByRole('row').filter({ has: owner.page.getByRole('cell', { name: 'CI-INV-2', exact: true }) });
      await invoiceRow.getByRole('button', { name: 'حذف', exact: true }).click();
      await save();
      expect((await source()).invoices.map(i => i.id)).toEqual([invoiceId]);
      expect(await (await owner.page.request.get(invoiceRoute(invoiceId))).body()).toEqual(attachment.bytes);
      await owner.page.getByRole('button', { name: 'غنائم / مضبوطات', exact: true }).click();
      await owner.page.getByPlaceholder(/أدخل تفاصيل الغنائم/).fill('CI synthetic loot description');
      await save();
      expect(await source()).toMatchObject({ sourceType: 'Loot', lootDescription: 'CI synthetic loot description', invoices: [], exitReferences: [] });
      expect((await detail()).isLoot).toBe(true);
      expect((await owner.page.request.get(invoiceRoute(invoiceId))).status()).toBe(404);
      await openSource();
      await expect(owner.page.getByPlaceholder(/أدخل تفاصيل الغنائم/)).toHaveValue('CI synthetic loot description');
      await owner.page.getByRole('button', { name: 'مصدر آخر', exact: true }).click();
      await owner.page.getByPlaceholder(/أدخل وصف وبيانات المصدر/).fill('CI synthetic other source');
      await save();
      expect(await source()).toMatchObject({ sourceType: 'Other', otherDescription: 'CI synthetic other source', invoices: [] });
      expect((await detail()).isLoot).toBe(false);
      await openSource();
      await expect(owner.page.getByPlaceholder(/أدخل وصف وبيانات المصدر/)).toHaveValue('CI synthetic other source');
      owner.page.once('dialog', dialog => dialog.accept());
      const removal = owner.page.waitForResponse(r => new URL(r.url()).pathname === sourceRoute && r.request().method() === 'DELETE');
      await owner.page.getByRole('button', { name: 'إزالة المصدر', exact: true }).click();
      expect((await removal).status()).toBe(200);
      await expect(owner.page.getByRole('button', { name: 'إزالة المصدر', exact: true })).toHaveCount(0);
      expect((await owner.page.request.get(sourceRoute + '?versioned=true')).status()).toBe(204);
      expect((await detail()).isLoot).toBe(false);
    });
  } catch (error) {
    testFailure = error;
    throw error;
  } finally {
    // Attempt all context closures. Preserve a primary assertion/timeout
    // failure rather than masking it with a secondary cleanup failure.
    const failures = (await Promise.allSettled(contexts.reverse().map(context => context.close())))
      .filter(result => result.status === 'rejected');
    if (failures.length) {
      if (!testFailure) throw new AggregateError(failures.map(result => result.reason), 'Browser context cleanup failed');
      console.warn('Browser context cleanup also failed:', failures.length);
    }
  }
});
