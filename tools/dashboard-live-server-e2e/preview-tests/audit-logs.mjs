import { expect, test } from '@playwright/test';

export async function verifyAuditLogs(admin,entry,browser,fixtures){
  await test.step('real admin audit trail and role isolation',async()=>{
    expect(process.env.GITHUB_ACTIONS).toBe('true');
    const page=await admin.context().newPage();
    const guest=await browser.newContext({baseURL:'http://127.0.0.1:8081'});
    const route='/api/admin/audit-logs';
    const scope='?companyId='+fixtures.company.id+'&noteNumber='+fixtures.own.number;
    try{
      for(const path of [route,'/api/admin/audit-actions']){
        expect((await guest.request.get(path)).status()).toBe(401);
        expect((await entry.request.get(path)).status()).toBe(403);
      }
      const response=await page.request.get(route+scope+'&pageSize=1');
      expect(response.status()).toBe(200);
      const audit=await response.json();
      expect(audit.totalCount).toBeGreaterThan(0);
      expect(audit.items).toHaveLength(1);
      expect(audit.items[0]).toMatchObject({noteNumber:fixtures.own.number,userId:fixtures.own.owner});
      expect(audit.items[0].oldValue).toBeUndefined();
      expect(audit.items[0].newValue).toBeUndefined();
      const actionsResponse=await page.request.get('/api/admin/audit-actions');
      expect(actionsResponse.status()).toBe(200);
      const actions=await actionsResponse.json();
      expect(actions).toContain(audit.items[0].actionType);
      await page.goto('/?view=admin');
      await page.getByRole('button',{name:/سجل التدقيق والرقابة/}).click();
      await page.getByLabel('شركة سجل التدقيق',{exact:true}).selectOption(fixtures.company.id);
      await page.getByLabel('رقم المذكرة',{exact:true}).fill(fixtures.own.number);
      await page.getByLabel('المستخدم',{exact:true}).selectOption(fixtures.own.owner);
      const table=page.getByRole('table',{name:'سجل التدقيق والرقابة'});
      await expect(table.getByText('المذكرة: '+fixtures.own.number+' — '+fixtures.company.name,{exact:true}).first()).toBeVisible();
      await expect(table.getByText(new RegExp(fixtures.other.number))).toHaveCount(0);
      await page.getByLabel('رقم المذكرة',{exact:true}).fill('999999999999999999');
      await expect(table.getByText('لا توجد سجلات مطابقة.',{exact:true})).toBeVisible();
      const after=await page.request.get(route+scope+'&pageSize=1');
      expect((await after.json()).totalCount).toBe(audit.totalCount);
    }finally{await page.close();await guest.close();}
  });
}
