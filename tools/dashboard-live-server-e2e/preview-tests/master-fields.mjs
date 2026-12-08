import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { memoMultipart } from '../memo-create-fixture.mjs';

export async function verifyMasterFields(admin, fixture) {
  await test.step('real dynamic field definition, impact preview and historical values', async () => {
    const page=await admin.context().newPage();
    const suffix=randomUUID().slice(0,8).toUpperCase();
    const code='CI_FIELD_'+suffix, name='CI field '+suffix, renamed=name+' edited';
    const type=fixture.types.find(t=>t.code==='ENTRY'&&t.isActive);
    expect(type).toBeTruthy();
    const fieldsPath='/api/master/note-types/'+type.id+'/fields';
    const root='/api/master/note-types/fields';
    const row=label=>page.getByRole('row').filter({has:page.getByRole('cell',{name:label,exact:true})});
    const form=page.locator('form').filter({has:page.getByPlaceholder('مثال: VISUAL_DEFECTS')});
    const get=async path=>{
      const res=await page.request.get(path);
      expect(res.status(),path).toBe(200);
      return res.json();
    };
    const fields=()=>get(fieldsPath);
    const field=async()=> (await fields()).find(f=>f.fieldCode===code);
    async function preview() {
      const response=page.waitForResponse(r=>new URL(r.url()).pathname===root+'/preview'&&r.request().method()==='POST');
      await form.getByRole('button',{name:/متابعة ومعاينة الأثر/}).click();
      const res=await response;
      expect(res.status()).toBe(200);
      const data=await res.json();
      await expect(page.getByRole('heading',{name:'معاينة أثر التغيير على المذكرات التاريخية'})).toBeVisible();
      await expect(page.getByText('مذكرات بقيم مفقودة أو غير مراجعة:',{exact:true})).toBeVisible();
      return data;
    }
    async function confirm() {
      const response=page.waitForResponse(r=>new URL(r.url()).pathname===root&&r.request().method()==='POST');
      await page.getByRole('button',{name:'تأكيد الحفظ والاعتماد',exact:true}).click();
      expect((await response).status()).toBe(200);
      await expect(page.getByRole('heading',{name:'معاينة أثر التغيير على المذكرات التاريخية'})).toHaveCount(0);
    }
    try {
      await page.goto('/?view=master');
      await page.getByRole('button',{name:/أنواع المذكرات وبنود الفحص/}).click();
      await page.getByText(type.nameAr,{exact:true}).first().click();
      await page.getByRole('button',{name:/إضافة بند فحص جديد/}).click();
      await form.getByPlaceholder('مثال: VISUAL_DEFECTS').fill(code);
      await form.getByPlaceholder('مثال: سلامة التغليف الخارجي واللصاقة').fill(name);
      await form.locator('input[type=number]').fill('9000');
      await form.getByLabel('البند إلزامي عند إدخال المذكرة').uncheck();
      const initial=await preview();
      expect(initial.existingValueCount).toBe(0);
      expect(await field()).toBeUndefined();
      await page.getByRole('button',{name:'تراجع',exact:true}).click();
      expect(await field()).toBeUndefined();
      await preview();
      await confirm();
      await expect(row(name)).toContainText('9000');
      const saved=await field();
      expect(saved).toMatchObject({fieldCode:code,fieldNameAr:name,sortOrder:9000,isActive:true,isRequired:false});

      // Create a dedicated historical memo carrying a real field value.
      const noteId=randomUUID();
      const noteNumber=String(88070000+parseInt(suffix.slice(0,5),16));
      const csrf=await get('/api/admin/csrf');
      const res=await page.request.post('/api/internal/notes',{headers:{'X-CSRF-TOKEN':csrf.token},multipart:memoMultipart({
        operationId:randomUUID(),noteId,candidate:{noteNumber,companyId:fixture.company.id,noteTypeId:type.id,
          writingDate:'2026-11-20',arrivalAt:'2026-11-24',saveAsDraft:true,markAllIndicatorsCorrect:false,
          fieldValues:[{fieldId:saved.fieldId,value:'Incorrect',inactiveReason:'CI historical field reason'}]},
        notes:'CI dynamic definition fixture',relatedNoteIds:[],duplicateResolution:null,
      })});
      expect(res.status(),await res.text()).toBe(200);
      const details=()=>get('/api/notes/'+noteId);
      const recorded=(await details()).fieldValues.find(f=>f.fieldId===saved.fieldId);
      expect(recorded).toMatchObject({fieldId:saved.fieldId,fieldValue:'Incorrect',inactiveReason:'CI historical field reason'});
      const assertHistory=async()=>{
        const actual=(await details()).fieldValues.find(f=>f.fieldId===saved.fieldId);
        expect(actual).toMatchObject({fieldId:recorded.fieldId,fieldValue:recorded.fieldValue,inactiveReason:recorded.inactiveReason});
      };

      await row(name).getByRole('button',{name:'تعديل',exact:true}).click();
      await expect(form.getByPlaceholder('مثال: VISUAL_DEFECTS')).toBeDisabled();
      await form.getByPlaceholder('مثال: سلامة التغليف الخارجي واللصاقة').fill(renamed);
      await form.locator('input[type=number]').fill('9001');
      await form.getByLabel('البند إلزامي عند إدخال المذكرة').check();
      expect((await preview()).existingValueCount).toBeGreaterThanOrEqual(1);
      await confirm();
      await expect(row(renamed)).toContainText('9001');
      expect(await field()).toMatchObject({id:saved.id,fieldId:saved.fieldId,isRequired:true,sortOrder:9001});
      await assertHistory();

      page.once('dialog',dialog=>dialog.accept());
      const deactivation=page.waitForResponse(r=>new URL(r.url()).pathname===root+'/'+saved.id&&r.request().method()==='DELETE');
      await row(renamed).getByRole('button',{name:'تعطيل',exact:true}).click();
      expect((await deactivation).status()).toBe(200);
      await expect(row(renamed)).toContainText('معطل');
      expect(await field()).toMatchObject({id:saved.id,fieldId:saved.fieldId,isActive:false});
      await assertHistory();

      await row(renamed).getByRole('button',{name:'تعديل',exact:true}).click();
      await form.getByLabel('البند فعال').check();
      await preview();
      await confirm();
      await expect(row(renamed).getByRole('button',{name:'تعطيل',exact:true})).toBeVisible();
      expect(await field()).toMatchObject({id:saved.id,fieldId:saved.fieldId,isActive:true});
      await assertHistory();

      // Leave the test-only definition inactive so other fixtures are unaffected.
      page.once('dialog',dialog=>dialog.accept());
      await row(renamed).getByRole('button',{name:'تعطيل',exact:true}).click();
      await expect(row(renamed)).toContainText('معطل');
      await assertHistory();
    } finally { await page.close(); }
  });
}
