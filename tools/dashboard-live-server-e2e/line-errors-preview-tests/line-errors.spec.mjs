import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { memoMultipart, memoFile, memoCommand } from '../memo-create-fixture.mjs';
const baseURL='http://127.0.0.1:8081';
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
  const username = 'lineerrors.' + role.toLowerCase() + '.' + randomUUID().slice(0, 8);
  const password = 'CI-Only-Initial-' + randomUUID();
  const rotated = 'CI-Only-Rotated-' + randomUUID();
  const roleId = roles.find(r => r.code === role)?.id;
  expect(roleId).toBeTruthy();
  const created = await post(admin, '/api/admin/users', {
    user: { username, fullName: 'CI line errors ' + role, roleId, isActive: true, mustChangePassword: true },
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


test('live company line error ranking matches persisted field values and filters',async({page,browser})=>{
  test.setTimeout(300000);
  expect(process.env.GITHUB_ACTIONS).toBe('true');
  await login(page,'admin',process.env.MEMO_CI_CORRECTION_ADMIN_PASSWORD,'ADMIN');
  const roles=await json(page,'/api/admin/roles');
  const owner=await provision(page,browser,roles,'DATA_ENTRY');
  try {
    const company=await post(page,'/api/master/companies',{name:'CI Line Errors Company',isActive:true});
    const foreign=await post(page,'/api/master/companies',{name:'CI Line Errors Foreign',isActive:true});
    const factory=async(c,name)=>post(page,'/api/master/factories',{name,companyId:c.id,isActive:true});
    const a=await factory(company,'CI Line Errors A'), b=await factory(company,'CI Line Errors B'), f=await factory(foreign,'CI Line Errors Foreign Factory');
    const line=async(parent,name)=>post(page,'/api/master/production-lines',{name,factoryId:parent.id,isActive:true});
    const first=await line(a,'CI Same Line'),second=await line(b,'CI Same Line'),clean=await line(b,'CI Clean Line'),empty=await line(b,'CI Empty Line'),outside=await line(f,'CI Same Line');
    const type=(await json(page,'/api/master/note-types')).find(t=>t.code==='ENTRY'&&t.isActive);
    const fields=(await json(page,'/api/master/note-types/'+type.id+'/fields')).filter(x=>x.isActive);
    expect(fields.length).toBeGreaterThanOrEqual(2);
    const [weight,pack]=fields;
    async function memo(c,parent,l,number,values){
      const id=randomUUID();
      await post(owner.page,'/api/internal/notes',{
        operationId:randomUUID(),noteId:id,candidate:{noteNumber:number,companyId:c.id,factoryId:parent.id,productionLineId:l.id,noteTypeId:type.id,
        writingDate:'2026-11-20',arrivalAt:'2026-11-24',saveAsDraft:true,markAllIndicatorsCorrect:false,
        fieldValues:fields.map((field,i)=>({fieldId:field.fieldId,value:values[i]??'Correct'}))},
        notes:'CI line error fixture',relatedNoteIds:[],duplicateResolution:null,
      });
      const saved=await json(owner.page,'/api/notes/'+id);
      expect(saved).toMatchObject({companyId:c.id,factoryId:parent.id,productionLineId:l.id});
      expect(saved.fieldValues.find(v=>v.fieldId===weight.fieldId).fieldValue).toBe(values[0]??'Correct');
    }
    await memo(company,a,first,'88064601',['Incorrect','Correct']);
    await memo(company,a,first,'88064602',['Correct','Correct']);
    await memo(company,b,second,'88064603',['Correct','Incorrect']);
    await memo(company,b,clean,'88064604',['Correct','Correct']);
    await memo(foreign,f,outside,'88064605',['Incorrect','Incorrect']);
    const route='/api/internal/dashboard/line-errors';
    const query='?companyId='+company.id+'&dateBasis=ArrivalDate&from=2026-11-24&to=2026-11-24';
    const result=await json(page,route+query);
    const rows=new Map(result.lines.map(x=>[x.lineId,x]));
    expect(rows.size).toBe(4);
    expect(rows.has(outside.id)).toBe(false);
    expect(rows.get(first.id)).toMatchObject({noteCount:2,reviewedItems:2*fields.length,errorItems:1,topErrors:[{fieldId:weight.fieldId,sampleSize:2,errorCount:1,errorRate:50}]});
    expect(rows.get(second.id)).toMatchObject({noteCount:1,reviewedItems:fields.length,errorItems:1,topErrors:[{fieldId:pack.fieldId,sampleSize:1,errorCount:1,errorRate:100}]});
    expect(rows.get(clean.id)).toMatchObject({noteCount:1,errorItems:0,topErrors:[]});
    expect(rows.get(empty.id)).toMatchObject({noteCount:0,reviewedItems:0,errorItems:0,topErrors:[]});
    expect((await owner.page.request.get(route+query)).status()).toBe(403);
    expect((await page.request.get(route)).status()).toBe(400);
    const guest=await browser.newContext({baseURL});
    try {expect((await guest.request.get(route+query)).status()).toBe(401)}finally{await guest.close()}
    await page.goto('/?view=analytics&'+query.slice(1));
    await page.locator('#legacy-tab-workflow').click();
    const panel=page.getByRole('region',{name:'أعلى الأخطاء لكل خط إنتاج'});
    const card=(factoryName,lineName)=>panel.getByRole('article',{name:factoryName+' — '+lineName,exact:true});
    const firstCard=card(a.name,first.name),secondCard=card(b.name,second.name);
    await expect(firstCard.getByRole('rowheader',{name:weight.fieldNameAr,exact:true})).toBeVisible();
    await expect(firstCard.getByRole('cell',{name:'50%',exact:true})).toBeVisible();
    await expect(secondCard.getByRole('rowheader',{name:pack.fieldNameAr,exact:true})).toBeVisible();
    await expect(secondCard.getByRole('cell',{name:'100%',exact:true})).toBeVisible();
    await expect(firstCard.getByRole('rowheader',{name:pack.fieldNameAr,exact:true})).toHaveCount(0);
    await expect(card(b.name,clean.name)).toContainText('لا توجد أخطاء في العينة المراجعة.');
    await expect(card(b.name,empty.name)).toContainText('لا توجد مذكرات في الفترة المحددة.');
    await panel.getByLabel('الحد الأدنى للعينة').selectOption('5');
    await expect(firstCard).toContainText('توجد أخطاء لكن لا يوجد بند يحقق الحد الأدنى للعينة.');
    await page.goto('/?view=central&centralTab=companies&'+query.slice(1));
    await expect(panel.getByRole('article',{name:a.name+' — '+first.name,exact:true})).toBeVisible();
    const monthly=await json(page,'/api/internal/dashboard/company-monthly'+query);
    expect(monthly).toHaveLength(1);
    expect(monthly[0]).toMatchObject({monthStart:'2026-11-01',totalNotes:4,applicableReviewedItems:4*fields.length,errorItems:2,correctItems:4*fields.length-2});
    const canonical=await json(page,'/api/internal/dashboard/company-metrics'+query);
    expect(monthly[0].itemQualityPercentage).toBe(canonical.companyMetrics.itemQualityPercentage);
    const monthlyTable=page.getByRole('table',{name:'الجودة الشهرية حسب الفترة'});
    const month=monthlyTable.getByRole('row').filter({has:page.getByRole('rowheader',{name:'2026/11',exact:true})});
    await expect(month).toContainText(String(monthly[0].itemQualityPercentage)+'%');
    await expect(month).toContainText('50%'); // two clean notes out of four eligible
    const filteredMonthly=await json(page,'/api/internal/dashboard/company-monthly'+query+'&factoryId='+a.id+'&productionLineId='+first.id);
    expect(filteredMonthly[0]).toMatchObject({totalNotes:2,errorItems:1,applicableReviewedItems:2*fields.length});
    expect((await owner.page.request.get('/api/internal/dashboard/company-monthly'+query)).status()).toBe(403);

    await page.goto('/?view=analytics&companyId='+foreign.id+'&dateBasis=ArrivalDate&from=2026-11-24&to=2026-11-24');
    await page.locator('#legacy-tab-workflow').click();
    await expect(card(f.name,outside.name)).toBeVisible();
    await expect(firstCard).toHaveCount(0);
    await expect(panel.getByRole('article')).toHaveCount(1);
  }finally{await owner.context.close()}
});
