import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';

test('administrator creates, renames, disables and reactivates a real counterpart definition', async ({ page }) => {
  test.setTimeout(180000);
  expect(process.env.GITHUB_ACTIONS).toBe('true');
  await page.goto('/?view=admin');
  async function login() {
    await page.getByLabel('اسم المستخدم', {exact:true}).fill('admin');
    await page.getByLabel('كلمة المرور', {exact:true}).fill(process.env.MEMO_CI_CORRECTION_ADMIN_PASSWORD);
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/admin/login' && r.request().method() === 'POST');
    await page.getByRole('button', {name:'تسجيل الدخول',exact:true}).click();
    return response;
  }
  let result=await login();
  if (result.status()===429) {
    const seconds=Number(result.headers()['retry-after']);
    expect(seconds).toBeGreaterThanOrEqual(1); expect(seconds).toBeLessThanOrEqual(60);
    await new Promise(resolve=>setTimeout(resolve,(seconds+1)*1000));
    result=await login();
  }
  expect(result.status()).toBe(200);
  await expect.poll(async()=> (await (await page.request.get('/api/admin/session')).json()).role).toBe('ADMIN');
  const base='/api/master/counterpart-types';
  const list=async(includeInactive=true)=>{
    const response=await page.request.get(base+'?includeInactive='+includeInactive);
    expect(response.status()).toBe(200);
    return response.json();
  };
  const name='CI مياه '+randomUUID().slice(0,8), renamed=name+' صناعية';
  const row=label=>page.getByRole('row').filter({has:page.getByRole('cell',{name:label,exact:true})});
  const dialog=()=>page.getByRole('dialog');
  const save=()=>dialog().getByRole('button',{name:'حفظ نوع المقابل',exact:true}).click();
  const open=async()=>{
    await page.goto('/?view=master');
    await expect(page.getByRole('heading',{name:'إدارة البيانات الأساسية'})).toBeVisible();
    await page.getByRole('button',{name:'أنواع المقابل',exact:true}).click();
    await expect(page.getByRole('button',{name:'إضافة نوع مقابل',exact:true})).toBeEnabled();
  };
  await open();
  await page.getByRole('button',{name:'إضافة نوع مقابل',exact:true}).click();
  await dialog().getByLabel('اسم نوع المقابل').fill(name);
  await save();
  await expect(row(name)).toBeVisible();
  const created=(await list()).find(x=>x.nameAr===name);
  expect(created).toMatchObject({isActive:true,revision:1});
  await row(name).getByRole('button',{name:'تعديل نوع المقابل '+name}).click();
  await dialog().getByLabel('اسم نوع المقابل').fill(renamed);
  await dialog().getByRole('checkbox',{name:'فعال',exact:true}).uncheck();
  await save();
  await expect(row(renamed).getByRole('cell',{name:'معطل',exact:true})).toBeVisible();
  expect((await list()).find(x=>x.id===created.id)).toMatchObject({nameAr:renamed,isActive:false,revision:2});
  expect((await list(false)).some(x=>x.id===created.id)).toBe(false);
  await open();
  await expect(row(renamed).getByRole('cell',{name:'معطل',exact:true})).toBeVisible();
  await row(renamed).getByRole('button',{name:'تعديل نوع المقابل '+renamed}).click();
  await dialog().getByRole('checkbox',{name:'فعال',exact:true}).check();
  await save();
  await expect(row(renamed).getByRole('cell',{name:'فعال',exact:true})).toBeVisible();
  expect((await list(false)).find(x=>x.id===created.id)).toMatchObject({nameAr:renamed,isActive:true,revision:3});
});
