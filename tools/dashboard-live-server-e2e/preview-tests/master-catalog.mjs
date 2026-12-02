import { expect, test } from '@playwright/test';

const root = '/api/master';
async function read(page, path) {
  const response = await page.request.get(root + path);
  expect(response.status(), path).toBe(200);
  return response.json();
}
async function create(page, path, data) {
  const csrf = await page.request.get('/api/admin/csrf');
  expect(csrf.status()).toBe(200);
  const { token } = await csrf.json();
  const response = await page.request.post(root + path, {
    headers: { 'X-CSRF-TOKEN': token }, data,
  });
  expect(response.status(), path).toBe(200);
  return response.json();
}
export async function seedMasterCatalog(admin, company) {
  return test.step('seed real catalog hierarchy in disposable database', async () => {
    const second = await create(admin, '/companies', { name: 'CI Catalog Other Company', isActive: true });
    const factory = await create(admin, '/factories', { name: 'CI Catalog Factory A', companyId: company.id, isActive: true });
    const otherFactory = await create(admin, '/factories', { name: 'CI Catalog Factory B', companyId: second.id, isActive: true });
    const line = await create(admin, '/production-lines', { name: 'CI Catalog Line A', factoryId: factory.id, isActive: true });
    const otherLine = await create(admin, '/production-lines', { name: 'CI Catalog Line B', factoryId: otherFactory.id, isActive: true });
    const types = await read(admin, '/note-types');
    expect(types.length).toBeGreaterThan(1);
    const definitions = {};
    for (const type of types) definitions[type.id] = await read(admin, '/note-types/' + type.id + '/fields');
    expect(Object.values(definitions).some(fields => fields.length > 0), 'seeded field definitions must be nonempty').toBe(true);
    return { company, second, factory, otherFactory, line, otherLine, types, definitions };
  });
}
export async function verifyMasterCatalog(ownerPage, role, fixture) {
  return test.step('catalog read and role boundary: ' + role, async () => {
    const { company, second, factory, otherFactory, line, otherLine, types, definitions } = fixture;
    const page = await ownerPage.context().newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const row = name => page.getByRole('row').filter({ has: page.getByRole('cell', { name, exact: true }) });
    const selectWith = option => page.locator('select').filter({ has: page.locator('option[value="' + option + '"]') });
    try {
      expect(await read(page, '/companies')).toEqual(expect.arrayContaining([company, second]));
      expect(await read(page, '/companies/' + company.id)).toEqual(company);
      const factories = await read(page, '/factories?companyId=' + company.id);
      expect(factories).toEqual([expect.objectContaining({ id: factory.id, companyId: company.id, companyName: company.name })]);
      const lines = await read(page, '/production-lines?factoryId=' + factory.id);
      expect(lines).toEqual([expect.objectContaining({ id: line.id, factoryId: factory.id, companyId: company.id })]);
      expect(await read(page, '/note-types')).toEqual(types);

      if (role !== 'ADMIN') {
        const csrf = await page.request.get('/api/admin/csrf');
        expect(csrf.status()).toBe(200);
        const { token } = await csrf.json();
        const rejectedName = 'CI Forbidden Catalog ' + role;
        const rejected = await page.request.post(root + '/companies', {
          headers: { 'X-CSRF-TOKEN': token }, data: { name: rejectedName, isActive: true },
        });
        expect(rejected.status()).toBe(403);
        expect((await read(page, '/companies')).some(item => item.name === rejectedName)).toBe(false);
      }

      // Direct read screen is currently available to authenticated users.
      // The existing menu intentionally exposes it only to ADMIN/REVIEWER.
      await page.goto('/?view=master');
      await expect(page.getByRole('heading', { name: 'إدارة البيانات الأساسية', exact: true })).toBeVisible();
      await expect(row(company.name)).toBeVisible();
      await expect(row(second.name)).toBeVisible();
      const addCompany = page.getByRole('button', { name: /إضافة شركة جديدة/ });
      if (role === 'ADMIN') await expect(addCompany).toBeVisible();
      else {
        await expect(addCompany).toHaveCount(0);
        await expect(row(company.name).getByRole('button', { name: /نشط/ })).toBeDisabled();
      }
      await page.getByPlaceholder('بحث فوري باسم الشركة...').fill(company.name);
      await expect(row(company.name)).toBeVisible();
      await expect(row(second.name)).toHaveCount(0);

      await page.getByRole('button', { name: /المعامل والمصانع/ }).click();
      await expect(row(factory.name)).toContainText(company.name);
      await expect(row(otherFactory.name)).toContainText(second.name);
      await selectWith(company.id).selectOption(company.id);
      await expect(row(factory.name)).toBeVisible();
      await expect(row(otherFactory.name)).toHaveCount(0);
      if (role !== 'ADMIN') await expect(page.getByRole('button', { name: /إضافة معمل جديد/ })).toHaveCount(0);

      await page.getByRole('button', { name: /خطوط الإنتاج/ }).click();
      await expect(row(line.name)).toContainText(factory.name);
      await expect(row(otherLine.name)).toContainText(otherFactory.name);
      await selectWith(company.id).selectOption(company.id);
      await selectWith(factory.id).selectOption(factory.id);
      await expect(row(line.name)).toBeVisible();
      await expect(row(otherLine.name)).toHaveCount(0);
      if (role !== 'ADMIN') await expect(page.getByRole('button', { name: /إضافة خط إنتاج/ })).toHaveCount(0);

      await page.getByRole('button', { name: /أنواع المذكرات وبنود الفحص/ }).click();
      for (const type of types) {
        const fields = definitions[type.id];
        expect(await read(page, '/note-types/' + type.id + '/fields')).toEqual(fields);
        await page.getByText(type.nameAr, { exact: true }).first().click();
        await expect(page.getByText(new RegExp('عدد البنود: ' + fields.length + '\\)'))).toBeVisible();
        if (fields.length) {
          await expect(page.locator('tbody tr')).toHaveCount(fields.length);
          for (const field of fields) await expect(row(field.fieldNameAr)).toContainText(field.fieldCode);
        } else {
          await expect(page.getByText('لا توجد بنود فحص مخصصة لهذا النوع حتى الآن.')).toBeVisible();
        }
      }
      const addField = page.getByRole('button', { name: /إضافة بند فحص جديد/ });
      if (role === 'ADMIN') await expect(addField).toBeEnabled();
      else await expect(addField).toHaveCount(0);
      await page.getByRole('button', { name: /تحديث البيانات/ }).click();
      await expect(page.getByRole('button', { name: /تحديث البيانات/ })).toBeEnabled();
      expect(errors).toEqual([]);
    } catch (error) {
      const diagnostic = JSON.stringify({ role, url: page.url(), headings: await page.getByRole('heading').allTextContents(), errors });
      console.error('Master catalog browser diagnostics:', diagnostic);
      await test.info().attach('master-catalog-' + role, { body: diagnostic, contentType: 'application/json' });
      throw error;
    } finally {
      await page.close();
    }
  });
}
export async function verifyGuestCatalog(browser, fixture) {
  return test.step('anonymous catalog access denied', async () => {
    const context = await browser.newContext({ baseURL: 'http://127.0.0.1:8081' });
    try {
      for (const path of ['/companies', '/companies/' + fixture.company.id, '/factories', '/production-lines', '/note-types', '/note-types/' + fixture.types[0].id + '/fields']) {
        expect((await context.request.get(root + path)).status(), path).toBe(401);
      }
      const page = await context.newPage();
      await page.goto('/?view=master');
      await expect(page.getByRole('button', { name: 'تسجيل الدخول', exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'إدارة البيانات الأساسية' })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
}
