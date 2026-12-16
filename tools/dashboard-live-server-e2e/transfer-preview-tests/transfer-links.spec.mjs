import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { memoMultipart, memoFile, captureMemoCreates, readMemoCreates, stopMemoCapture } from '../memo-create-fixture.mjs';

// Real browser acceptance of enabled transfer links in the disposable Docker DB.
const baseURL = 'http://127.0.0.1:8081';
const number = '88064501';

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

async function openNote(page, number) {
  await page.goto('/?view=memos');
  await expect(page.getByRole('heading', { name: 'سجل مذكرات التدقيق' })).toBeVisible();
  await page.getByPlaceholder('بحث بالرقم...').fill(number);
  await page.getByRole('button', { name: number, exact: true }).click();
  await expect(page.getByRole('heading', { name: 'تفاصيل المذكرة رقم ' + number })).toBeVisible();
}

test('create mixed links, edit owner draft, unlink from transfer side in real Docker preview', async ({ browser, page }) => {
  test.setTimeout(300000);
  expect(process.env.GITHUB_ACTIONS).toBe('true');
  await login(page,'admin',process.env.MEMO_CI_CORRECTION_ADMIN_PASSWORD,'ADMIN');
  expect(await json(page,'/api/internal/notes/link-capabilities')).toEqual({transferLinksEnabled:true});
  const roles=await json(page,'/api/admin/roles');
  const owner=await provision(page,browser,roles,'DATA_ENTRY');
  try {
    const company=await post(page,'/api/master/companies',{name:'CI transfer '+randomUUID(),isActive:true});
    const types=await json(page,'/api/master/note-types');
    const entry=types.find(t=>t.code==='ENTRY'&&t.isActive);
    const exit=types.find(t=>t.code==='EXIT'&&t.isActive);
    const transfer=types.find(t=>t.code==='TRANSFER'&&t.isActive);
    expect(entry).toBeTruthy();
    expect(exit).toBeTruthy();
    expect(transfer).toBeTruthy();
    async function fixture(type, noteNumber) {
      const fields=(await json(page,'/api/master/note-types/'+type.id+'/fields')).filter(f=>f.isActive);
      const id=randomUUID();
      await post(owner.page,'/api/internal/notes',{
        operationId:randomUUID(),noteId:id,
        candidate:{noteNumber,companyId:company.id,noteTypeId:type.id,writingDate:'2026-11-20',arrivalAt:'2026-11-24',
          saveAsDraft:true,markAllIndicatorsCorrect:false,fieldValues:fields.map(f=>({fieldId:f.fieldId,value:'Correct'}))},
        notes:'CI transfer fixture',relatedNoteIds:[],duplicateResolution:null,
      });
      return id;
    }
    const x=await fixture(exit,'88064502'), t=await fixture(transfer,'88064503'), t2=await fixture(transfer,'88064504');
    const view=owner.page;
    let createdId;
    await test.step('create entry with EXIT and TRANSFER through actual React controls',async()=>{
      await view.goto('/?view=memos');
      await view.getByRole('button',{name:'إدخال مذكرة جديدة',exact:true}).click();
      await expect(view.getByRole('heading',{name:'إدخال مذكرة تدقيق جديدة'})).toBeVisible();
      const editor=view.locator('fieldset').filter({has:view.getByPlaceholder('أرقام فقط مثال: 1234 أو ٥٦٧٨')});
      const companyOption=editor.locator('select').filter({has:view.locator('option[value="'+company.id+'"]')});
      const typeOption=editor.locator('select').filter({has:view.locator('option[value="'+entry.id+'"]')});
      await companyOption.selectOption(company.id);
      await typeOption.selectOption(entry.id);
      await view.getByPlaceholder('أرقام فقط مثال: 1234 أو ٥٦٧٨').fill(number);
      const dates=editor.locator('input[type="date"]');
      await dates.nth(0).fill('2026-11-20');
      await dates.nth(1).fill('2026-11-24');
      await expect(view.getByText('ربط مذكرة الإدخال بمذكرات الإخراج أو المناقلة لنفس الشركة')).toBeVisible();
      await editor.locator('input[type=file]').setInputFiles(memoFile());
      await view.getByRole('button',{name:'اختيار المذكرات المقابلة',exact:true}).click();
      const picker=view.getByRole('region',{name:'اختيار المذكرات المقابلة',exact:true});
      await expect(view.getByRole('dialog',{name:'إدخال مذكرة تدقيق جديدة'}).getByRole('region',{name:'اختيار المذكرات المقابلة',exact:true})).toBeVisible();
      await expect(view.getByRole('dialog')).toHaveCount(1);
      const search=picker.getByLabel('البحث عن مذكرة مقابلة',{exact:true});
      await expect(search).toHaveValue('');
      for(const number of ['88064502','88064503','88064504']) await expect(picker.getByRole('checkbox',{name:'اختيار مذكرة '+number})).toBeVisible();
      await picker.getByRole('checkbox',{name:'اختيار مذكرة 88064502'}).check();
      await picker.getByRole('button',{name:'معاينة مذكرة 88064502'}).click();
      const preview=view.getByRole('region',{name:'معاينة المذكرة المقابلة'});
      const previewDialog=picker.getByRole('region',{name:'معاينة المذكرة المقابلة رقم 88064502',exact:true});
      await expect(picker.getByRole('checkbox',{name:'اختيار مذكرة 88064502'})).toBeVisible();
      await expect(picker.getByRole('checkbox',{name:'اختيار مذكرة 88064502'})).toBeChecked();
      await expect(view.getByRole('dialog',{name:'معاينة المذكرة المقابلة رقم 88064502'})).toHaveCount(0);
      await expect(previewDialog.getByRole('heading',{name:'معاينة المذكرة المقابلة رقم 88064502'})).toBeVisible();
      await expect(previewDialog.getByText('للقراءة فقط — المذكرة الأساسية رقم '+number,{exact:true})).toBeVisible();
      await expect(preview.getByRole('button',{name:'تعديل المذكرة'})).toHaveCount(0);
      await expect(preview.getByText('CI transfer fixture',{exact:true})).toBeVisible();
      await picker.getByRole('button',{name:'مقارنة المرفقين',exact:true}).click();
      const comparison=picker.getByRole('region',{name:'مرفق المذكرة الأساسية للمقارنة'});
      await expect(comparison).toBeVisible();
      await expect(comparison.locator('canvas[data-pdf-ready="true"]')).toBeVisible({timeout:20000});
      await expect(previewDialog.locator('canvas[data-pdf-ready="true"]')).toBeVisible({timeout:20000});
      await expect(picker.getByRole('checkbox',{name:'اختيار مذكرة 88064502'})).toHaveCount(0);
      await picker.getByRole('button',{name:'العودة إلى قائمة الربط',exact:true}).click();
      await expect(comparison).toHaveCount(0);
      await expect(picker.getByRole('checkbox',{name:'اختيار مذكرة 88064502'})).toBeChecked();
      await previewDialog.getByRole('button',{name:'العودة إلى النافذة السابقة',exact:true}).click();
      await expect(previewDialog).toHaveCount(0);
      await expect(picker.getByRole('checkbox',{name:'اختيار مذكرة 88064502'})).toBeChecked();
      await search.fill('88064503');
      await picker.getByRole('checkbox',{name:'اختيار مذكرة 88064503'}).check();
      await expect(picker.getByRole('button',{name:'إزالة مذكرة 88064502'})).toBeVisible();
      await picker.getByRole('button',{name:'تأكيد الاختيار (2)'}).click();
      await expect(picker).toHaveCount(0);
      await expect(view.getByPlaceholder('أرقام فقط مثال: 1234 أو ٥٦٧٨')).toHaveValue(number);
      const initialPath='/api/internal/notes/create-link-candidates/page?companyId='+company.id+'&noteTypeId='+entry.id+'&pageSize=1';
      const firstPage=await json(page,initialPath);
      const secondPage=await json(page,initialPath+'&page=2');
      expect(firstPage.items).toHaveLength(1);
      expect(firstPage.hasMore).toBe(true);
      expect(secondPage.items).toHaveLength(1);
      expect(firstPage.items[0].noteId).not.toBe(secondPage.items[0].noteId);
      // The actual server commits the note and its links, but the browser loses
      // the response. Retry the identical command, never create another note.
      const routePath='/api/internal/notes';
      const isCreate=request=>new URL(request.url()).pathname===routePath&&request.method()==='POST';
      await captureMemoCreates(view, true);
      const save=view.getByRole('button',{name:'حفظ كمسودة',exact:true});
      try {
        await save.click();
        await expect(view.getByText(/نتيجة العملية غير مؤكدة/)).toBeVisible();
        const firstAttempt = await readMemoCreates(view);
        const { commands, committed } = firstAttempt;
        expect(commands).toHaveLength(1);
        expect(firstAttempt.files[0]).toHaveLength(1);
        expect(committed.id).toBe(commands[0].noteId);
        createdId=committed.id;
        const detailPath='/api/notes/'+createdId;
        const original=await json(view,detailPath);
        expect(original).toMatchObject({id:createdId,status:'DRAFT',createdBy:owner.id});
        expect(original.relatedNoteIds.sort()).toEqual([x,t].sort());
        const replay=view.waitForResponse(r=>isCreate(r.request()));
        await save.click();
        const saved=await replay;
        expect(saved.status(),await saved.text()).toBe(200);
        expect((await saved.json()).id).toBe(createdId);
        await expect(view.getByRole('heading',{name:'إدخال مذكرة تدقيق جديدة'})).toHaveCount(0);
        const retried = await readMemoCreates(view);
        expect(retried.commands).toHaveLength(2);
        expect(retried.commands[1]).toEqual(commands[0]);
        expect(retried.files[1]).toEqual(firstAttempt.files[0]);
        const persisted=await json(view,detailPath);
        expect(persisted.updatedAt).toBe(original.updatedAt);
        expect(persisted.reviewHistory).toEqual(original.reviewHistory);
        expect(persisted.relatedNoteIds.sort()).toEqual([x,t].sort());
        const register=await json(view,'/api/notes?noteNumber='+number+'&pageNumber=1&pageSize=25');
        expect(register.totalCount).toBe(1);
        expect(register.items.map(item=>item.noteId)).toEqual([createdId]);
      } finally {
        await stopMemoCapture(view);
      }
      const source=await json(view,'/api/notes/'+createdId+'/source');
      expect(source.exitReferences.map(r=>r.exitNoteId)).toEqual([x]);
    });
    await test.step('owner adds another transfer and keeps the original links',async()=>{
      await openNote(view,number);
      await view.getByText('تعديل المذكرة',{exact:true}).click();
      await view.getByRole('button',{name:'تعديل روابط المذكرة',exact:true}).click();
      await view.getByRole('button',{name:'اختيار المذكرات المقابلة',exact:true}).click();
      const picker=view.getByRole('dialog',{name:'اختيار المذكرات المقابلة'});
      await picker.getByLabel('البحث عن مذكرة مقابلة').fill('88064504');
      await picker.getByRole('checkbox',{name:'اختيار مذكرة 88064504'}).check();
      await picker.getByRole('button',{name:'تأكيد الاختيار (1)'}).click();
      await expect(picker).toHaveCount(0);
      await view.getByRole('button',{name:'حفظ كمسودة',exact:true}).click();
      await expect.poll(async()=>(await json(view,'/api/notes/'+createdId)).relatedNoteIds.sort()).toEqual([x,t,t2].sort());
      const source=await json(view,'/api/notes/'+createdId+'/source');
      expect(source.exitReferences.map(r=>r.exitNoteId)).toEqual([x]);
    });
    await test.step('admin unlinks from the TRANSFER side without removing EXIT or another TRANSFER',async()=>{
      await openNote(page,'88064503');
      await page.getByRole('button',{name:'🔗 المذكرات المرتبطة',exact:true}).click();
      const row=page.getByRole('row').filter({has:page.getByRole('cell',{name:number,exact:true})});
      await expect(row).toHaveCount(1);
      page.once('dialog',dialog=>dialog.accept());
      await row.getByRole('button',{name:'إلغاء الربط',exact:true}).click();
      await expect.poll(async()=>(await json(page,'/api/notes/'+createdId)).relatedNoteIds.sort()).toEqual([x,t2].sort());
      expect((await json(page,'/api/notes/'+t)).relatedNoteIds).not.toContain(createdId);
      expect((await json(page,'/api/notes/'+createdId+'/source')).exitReferences.map(r=>r.exitNoteId)).toEqual([x]);
      const compact=await json(page,'/api/internal/notes/'+createdId+'/link-snapshot?includeCandidates=false');
      expect(compact.candidates).toEqual([]);
      expect(compact.linked.map(c=>c.noteId).sort()).toEqual([x,t2].sort());
      const path='/api/internal/notes/'+createdId+'/link-candidates/page';
      const available=await json(page,path+'?type=TRANSFER&pageSize=1');
      expect(available.items.map(c=>c.noteId)).toEqual([t]);
      expect(available.hasMore).toBe(false);
      expect((await view.request.get(path)).status()).toBe(403);
      expect((await page.request.get(path+'?pageSize=51')).status()).toBe(400);
      const filtered=await json(page,path+'?search=88064503&type=TRANSFER');
      expect(filtered.items.map(c=>c.noteId)).toEqual([t]);
      expect((await json(page,path+'?search=88064504')).items).toEqual([]);
    });
    await test.step('administrator deletion respects ownership, revision, confirmation and remaining links', async () => {
      const target = '88064504';
      const route = '/api/notes/' + t2;
      const stamp = (await json(page, route)).updatedAt;
      const url = route + '?expectedUpdatedAt=' + encodeURIComponent(stamp);
      const ownerToken = (await json(view, '/api/admin/csrf')).token;
      expect((await view.request.delete(url, { headers: { 'X-CSRF-TOKEN': ownerToken } })).status()).toBe(403);
      const adminToken = (await json(page, '/api/admin/csrf')).token;
      const stale = route + '?expectedUpdatedAt=2000-01-01T00%3A00%3A00';
      expect((await page.request.delete(stale, { headers: { 'X-CSRF-TOKEN': adminToken } })).status()).toBe(409);
      expect((await json(page, '/api/notes/' + createdId)).relatedNoteIds.sort()).toEqual([x,t2].sort());

      await view.goto('/?view=memos');
      await view.getByPlaceholder('بحث بالرقم...').fill(target);
      const ownerRow = view.getByRole('row').filter({ has: view.getByRole('button', { name: target, exact: true }) });
      await expect(ownerRow).toBeVisible();
      await expect(ownerRow.getByTitle('حذف المذكرة (مدير النظام)')).toHaveCount(0);

      await page.goto('/?view=memos');
      await page.getByPlaceholder('بحث بالرقم...').fill(target);
      const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: target, exact: true }) });
      const remove = row.getByTitle('حذف المذكرة (مدير النظام)');
      await expect(remove).toBeVisible();
      page.once('dialog', dialog => dialog.dismiss());
      await remove.click();
      await expect(row).toBeVisible();
      expect((await json(page, route)).updatedAt).toBe(stamp);

      page.once('dialog', dialog => dialog.accept());
      const response = page.waitForResponse(r => new URL(r.url()).pathname === route && r.request().method() === 'DELETE');
      await remove.click();
      expect((await response).status()).toBe(200);
      await expect(row).toHaveCount(0);
      expect((await page.request.get(route)).status()).toBe(404);
      expect((await view.request.get(route)).status()).toBe(404);
      expect((await json(view, '/api/notes/' + createdId)).relatedNoteIds).toEqual([x]);
      expect((await json(view, '/api/notes/' + createdId + '/source')).exitReferences.map(r=>r.exitNoteId)).toEqual([x]);
      expect((await json(page, '/api/notes/' + x)).relatedNoteIds).toContain(createdId);
    });
    await test.step('all three duplicate decisions preserve the correct memo and audit counts', async () => {
      const duplicateNumber = '88064511';
      const originalId = await fixture(entry, duplicateNumber);
      const original = await json(view, '/api/notes/' + originalId);
      const register = () => json(view, '/api/notes?noteNumber=' + duplicateNumber + '&pageNumber=1&pageSize=25');
      const audit = () => json(page, '/api/admin/audit-logs?companyId=' + company.id + '&noteNumber=' + duplicateNumber + '&pageSize=100');
      const auditCount = (log, classification) => log.items.filter(item => item.actionType === classification && item.userId === owner.id).length;
      expect((await register()).totalCount).toBe(1);
      const beforeAudit = await audit();

      async function choose(label) {
        await view.goto('/?view=memos');
        await view.getByRole('button', { name: 'إدخال مذكرة جديدة', exact: true }).click();
        const numberInput = view.getByPlaceholder('أرقام فقط مثال: 1234 أو ٥٦٧٨');
        const editor = view.locator('fieldset').filter({ has: numberInput });
        await editor.locator('select').filter({ has: view.locator('option[value="' + company.id + '"]') }).selectOption(company.id);
        await editor.locator('select').filter({ has: view.locator('option[value="' + entry.id + '"]') }).selectOption(entry.id);
        await numberInput.fill(duplicateNumber);
        await editor.locator('input[type=date]').nth(0).fill('2026-11-20');
        await editor.locator('input[type=date]').nth(1).fill('2026-11-24');
        await expect(view.getByText(/اختر مقارنة المذكرات لتسجيل قرار التكرار/)).toBeVisible();
        await view.getByRole('button', { name: /مقارنة المذكرات المتطابقة/ }).click();
        await expect(view.locator('input[name=duplicateMatch]')).toHaveCount(1);
        await view.getByText(label, { exact: true }).click();
      }
      for (const [classification, label] of [
        ['COMPANY_RESEND', 'أعادت الشركة إرسال المذكرة نفسها'],
        ['DATA_ENTRY_DUPLICATE_ATTEMPT', 'محاولة إدخال مكرر من قِبل مدخل البيانات'],
      ]) {
        await choose(label);
        const decision = view.waitForResponse(r => new URL(r.url()).pathname === '/api/internal/notes/duplicates/decision' && r.request().method() === 'POST');
        view.once('dialog', dialog => dialog.accept());
        await view.getByRole('button', { name: 'اعتماد القرار المختار' }).click();
        const response = await decision;
        expect(response.status(), await response.text()).toBe(200);
        expect(response.request().postDataJSON()).toMatchObject({ classification, matchedNoteId: originalId });
        expect(await response.json()).toMatchObject({ noteSaved: false });
        await expect(view.getByRole('heading', { name: 'إدخال مذكرة تدقيق جديدة' })).toHaveCount(0);
        expect((await register()).items.map(item => item.noteId)).toEqual([originalId]);
        expect(auditCount(await audit(), classification)).toBe(auditCount(beforeAudit, classification) + 1);
      }

      await choose('مذكرتان مختلفتان برقم واحد (خطأ تكرار من الشركة)');
      await view.getByRole('button', { name: 'اعتماد القرار المختار' }).click();
      await expect(view.getByText(/تم اختيار حفظ مذكرة مستقلة/)).toBeVisible();
      expect((await register()).totalCount).toBe(1);
      await view.locator('fieldset').filter({has:view.getByPlaceholder('أرقام فقط مثال: 1234 أو ٥٦٧٨')}).locator('input[type=file]').setInputFiles(memoFile());
      await captureMemoCreates(view);
      const create = view.waitForResponse(r => new URL(r.url()).pathname === '/api/internal/notes' && r.request().method() === 'POST');
      await view.getByRole('button', { name: 'حفظ كمسودة', exact: true }).click();
      const response = await create;
      expect(response.status(), await response.text()).toBe(200);
      const captured = await readMemoCreates(view);
      await stopMemoCapture(view);
      expect(captured.commands).toHaveLength(1);
      expect(captured.commands[0]).toMatchObject({ duplicateResolution: { classification: 'COMPANY_DUPLICATE_NUMBER', matchedNoteId: originalId } });
      const distinctId = (await response.json()).id;
      expect(distinctId).not.toBe(originalId);
      await expect(view.getByRole('heading', { name: 'إدخال مذكرة تدقيق جديدة' })).toHaveCount(0);
      const after = await register();
      expect(after.totalCount).toBe(2);
      expect(after.items.map(item => item.noteId).sort()).toEqual([originalId, distinctId].sort());
      expect(await json(view, '/api/notes/' + distinctId)).toMatchObject({ status: 'DRAFT', createdBy: owner.id });
      const unchanged = await json(view, '/api/notes/' + originalId);
      expect(unchanged.updatedAt).toBe(original.updatedAt);
      expect(unchanged.reviewHistory).toEqual(original.reviewHistory);
      // Company incidents and operator mistakes have different report semantics.
      const filter = { companyId: company.id, dateBasis: 'ArrivalDate',
        from: '2026-11-24', to: '2026-11-24' };
      for (const actorPage of [page, view]) {
        const report = await post(actorPage, '/api/reports/Duplicates/data', filter);
        expect(report.rowCount).toBe(2);
        expect(report.rows.map(row => row.incident_classification).sort())
          .toEqual(['COMPANY_DUPLICATE_NUMBER', 'COMPANY_RESEND']);
        const resend = report.rows.find(row => row.incident_classification === 'COMPANY_RESEND');
        const distinct = report.rows.find(row => row.incident_classification === 'COMPANY_DUPLICATE_NUMBER');
        expect(resend).toMatchObject({ affected_note_id: originalId, matched_note_id: originalId, created_note_id: null });
        expect(distinct).toMatchObject({ affected_note_id: distinctId, matched_note_id: originalId, created_note_id: distinctId });
        if (actorPage === view) {
          expect(report.rows.every(row => row.incident_metadata === null)).toBe(true);
        }
      }
      const finalAudit = await audit();
      for (const classification of ['COMPANY_RESEND', 'DATA_ENTRY_DUPLICATE_ATTEMPT']) {
        expect(auditCount(finalAudit, classification)).toBe(auditCount(beforeAudit, classification) + 1);
      }
    });
  } finally { await owner.context.close(); }
});
