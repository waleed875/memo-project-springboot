import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

export async function verifyMasterCrud(admin) {
  await test.step('real catalog create, rename, toggle, dependency guard and delete', async () => {
    const page = await admin.context().newPage();
    const suffix = randomUUID().slice(0,8);
    const row = name => page.getByRole('row').filter({has:page.getByRole('cell',{name,exact:true})});
    const form = page.locator('form').filter({has:page.getByRole('button',{name:'حفظ البيانات',exact:true})});
    const save = () => form.getByRole('button',{name:'حفظ البيانات',exact:true}).click();
    const list = async resource => {
      const response=await page.request.get('/api/master/'+resource);
      expect(response.status()).toBe(200);
      return response.json();
    };
    async function find(resource,name) {
      await expect.poll(async()=>(await list(resource)).some(item=>item.name===name)).toBe(true);
      return (await list(resource)).find(item=>item.name===name);
    }
    async function edit(resource,oldName,newName,placeholder) {
      await row(oldName).getByRole('button',{name:'تعديل',exact:true}).click();
      await form.getByPlaceholder(placeholder).fill(newName);
      await save();
      await expect(row(newName)).toBeVisible();
      return find(resource,newName);
    }
    async function toggle(resource,name) {
      await row(name).getByRole('button',{name:'● نشط',exact:true}).click();
      await expect(row(name).getByRole('button',{name:'○ معطل',exact:true})).toBeVisible();
      expect((await find(resource,name)).isActive).toBe(false);
      await row(name).getByRole('button',{name:'○ معطل',exact:true}).click();
      await expect(row(name).getByRole('button',{name:'● نشط',exact:true})).toBeVisible();
      expect((await find(resource,name)).isActive).toBe(true);
    }
    async function remove(resource,name,id,status) {
      page.once('dialog',dialog=>dialog.accept());
      const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/master/'+resource+'/'+id&&r.request().method()==='DELETE');
      await row(name).getByRole('button',{name:'حذف',exact:true}).click();
      expect((await response).status()).toBe(status);
      if(status===200) {
        await expect(row(name)).toHaveCount(0);
        expect((await list(resource)).some(item=>item.id===id)).toBe(false);
      } else {
        await expect(row(name)).toBeVisible();
        expect((await find(resource,name)).id).toBe(id);
      }
    }
    const companyName='CI CRUD company '+suffix, factoryName='CI CRUD factory '+suffix, lineName='CI CRUD line '+suffix;
    const companyLabel=companyName+' edited', factoryLabel=factoryName+' edited', lineLabel=lineName+' edited';
    const companyInput='مثال: الشركة العامة للزيوت', factoryInput='مثال: معمل سكر دمشق', lineInput='مثال: خط تعبئة العبوات 1 لتر';
    try {
      await page.goto('/?view=master');
      await expect(page.getByRole('heading',{name:'إدارة البيانات الأساسية',exact:true})).toBeVisible();
      await page.getByRole('button',{name:/إضافة شركة جديدة/}).click();
      await form.getByPlaceholder(companyInput).fill(companyName);
      await save();
      const company=await find('companies',companyName);
      expect((await edit('companies',companyName,companyLabel,companyInput)).id).toBe(company.id);
      await toggle('companies',companyLabel);
      await page.getByRole('button',{name:/المعامل والمصانع/}).click();
      await page.getByRole('button',{name:/إضافة معمل جديد/}).click();
      await form.locator('select').selectOption(company.id);
      await form.getByPlaceholder(factoryInput).fill(factoryName);
      await save();
      const factory=await find('factories',factoryName);
      expect(factory.companyId).toBe(company.id);
      expect((await edit('factories',factoryName,factoryLabel,factoryInput)).id).toBe(factory.id);
      await toggle('factories',factoryLabel);
      await page.getByRole('button',{name:/خطوط الإنتاج/}).click();
      await page.getByRole('button',{name:/إضافة خط إنتاج/}).click();
      await form.locator('select').nth(0).selectOption(company.id);
      await form.locator('select').nth(1).selectOption(factory.id);
      await form.getByPlaceholder(lineInput).fill(lineName);
      await save();
      const line=await find('production-lines',lineName);
      expect(line.factoryId).toBe(factory.id);
      expect((await edit('production-lines',lineName,lineLabel,lineInput)).id).toBe(line.id);
      await toggle('production-lines',lineLabel);
      // Parent deletion must fail while active children are present.
      await page.getByRole('button',{name:/المعامل والمصانع/}).click();
      await remove('factories',factoryLabel,factory.id,400);
      await page.getByRole('button',{name:/الشركات/}).click();
      await remove('companies',companyLabel,company.id,400);
      // Delete in dependency order and verify persisted visibility after reload.
      await page.getByRole('button',{name:/خطوط الإنتاج/}).click();
      await remove('production-lines',lineLabel,line.id,200);
      await page.getByRole('button',{name:/المعامل والمصانع/}).click();
      await remove('factories',factoryLabel,factory.id,200);
      await page.getByRole('button',{name:/الشركات/}).click();
      await remove('companies',companyLabel,company.id,200);
      await page.reload();
      await expect(page.getByRole('heading',{name:'إدارة البيانات الأساسية',exact:true})).toBeVisible();
      expect((await list('companies')).some(item=>item.id===company.id)).toBe(false);
      expect((await list('factories')).some(item=>item.id===factory.id)).toBe(false);
      expect((await list('production-lines')).some(item=>item.id===line.id)).toBe(false);
    } finally { await page.close(); }
  });
}
