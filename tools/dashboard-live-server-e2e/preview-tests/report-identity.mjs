import { expect, test } from '@playwright/test';
const path='/api/reports/identity-settings';
async function json(page,url) {
  const res=await page.request.get(url);
  expect(res.status(),url).toBe(200);
  return res.json();
}
export async function verifyReportIdentity(admin,entry,browser) {
  await test.step('report catalog and bilingual identity through real React',async()=>{
    expect(process.env.GITHUB_ACTIONS).toBe('true');
    const page=await admin.context().newPage();
    const guest=await browser.newContext({baseURL:'http://127.0.0.1:8081'});
    try {
      expect((await guest.request.get('/api/reports')).status()).toBe(401);
      expect((await guest.request.get(path)).status()).toBe(401);
      expect((await json(entry,'/api/reports')).map(r=>r.key)).toEqual(['CompanyDetailed','MemoLogExport','Duplicates']);
      const original=await json(page,path);
      const {token}=await json(entry,'/api/admin/csrf');
      expect((await entry.request.put(path,{headers:{'X-CSRF-TOKEN':token},data:{...original,defaultCity:'forbidden'}})).status()).toBe(403);
      await page.goto('/?view=reports');
      await expect(page.getByRole('heading',{name:/مركز التقارير الرسمي الموحد/})).toBeVisible();
      for(const report of await json(page,'/api/reports'))
        await expect(page.getByRole('button').filter({has:page.getByRole('heading',{name:report.title,exact:true})})).toBeVisible();
      const settings=page.getByRole('button',{name:/إعدادات قالب التقرير والهوية/});
      await settings.click();
      await expect(page.getByLabel('المدينة الافتراضية',{exact:true})).toHaveValue(original.defaultCity);
      await page.getByLabel('المدينة الافتراضية',{exact:true}).fill('CI دمشق');
      await page.getByLabel('المستوى الإداري الثالث بالعربية',{exact:true}).fill('CI إدارة ثالثة');
      await page.getByLabel('Administrative Level 3 (English)',{exact:true}).fill('CI Level Three');
      await page.getByLabel('الجهة المصدرة',{exact:true}).fill('CI جهة الإصدار');
      const save=page.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()==='PUT');
      await page.getByRole('button',{name:'حفظ إعدادات الهوية',exact:true}).click();
      expect((await save).status()).toBe(200);
      await expect(page.getByRole('heading',{name:'إعدادات قالب التقرير والهوية الرسمية'})).toHaveCount(0);
      const updated=await json(page,path);
      expect(updated).toMatchObject({defaultCity:'CI دمشق',administrativeLevelThree:'CI إدارة ثالثة',administrativeLevelThreeEnglish:'CI Level Three',issuingEntityName:'CI جهة الإصدار'});
      expect(updated.updatedAt).not.toBe(original.updatedAt);
      expect(updated.updatedBy).toBe((await json(page,'/api/admin/session')).id);
      expect(await json(entry,path)).toEqual(updated);
      const adminCsrf=await json(page,'/api/admin/csrf');
      expect((await page.request.put(path,{headers:{'X-CSRF-TOKEN':adminCsrf.token},data:original})).status()).toBe(409);
      await page.reload();
      await settings.click();
      await expect(page.getByLabel('المدينة الافتراضية',{exact:true})).toHaveValue('CI دمشق');
      await expect(page.getByLabel('الجهة المصدرة',{exact:true})).toHaveValue('CI جهة الإصدار');
      expect((await page.request.put(path,{headers:{'X-CSRF-TOKEN':adminCsrf.token},data:{...original,updatedAt:updated.updatedAt}})).status()).toBe(200);
      expect((await json(page,path)).defaultCity).toBe(original.defaultCity);
    }finally{await guest.close();await page.close()}
  });
}
