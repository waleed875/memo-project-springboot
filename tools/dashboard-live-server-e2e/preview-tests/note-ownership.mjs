import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { memoMultipart, memoFile, memoCommand } from '../memo-create-fixture.mjs';

// Fixtures are created only by the existing authorized HTTP commands in the
// disposable full-stack preview, with real session cookies and CSRF.
const prefix = '880641';
async function getJson(page, path) {
  const response = await page.request.get(path);
  expect(response.status(), path).toBe(200);
  return response.json();
}
async function postJson(page, path, data) {
  const { token } = await getJson(page, '/api/admin/csrf');
  expect(token).toBeTruthy();
  const response = await page.request.post(path, {
    headers: { 'X-CSRF-TOKEN': token },
    ...(path === '/api/internal/notes' ? { multipart: memoMultipart(data) } : { data }),
  });
  expect(response.status(), path + ': ' + await response.text()).toBe(200);
  return response.json();
}
async function createDraft(page, companyId, noteTypeId, number, label) {
  const note = {
    id: randomUUID(),
    number,
    label,
    owner: (await getJson(page, '/api/admin/session')).id,
  };
  const response = await postJson(page, '/api/internal/notes', {
    operationId: randomUUID(), noteId: note.id,
    candidate: {
      noteNumber: number, companyId, noteTypeId,
      factoryId: null, productionLineId: null, writingDate: '2026-11-20',
      arrivalAt: '2026-11-24', saveAsDraft: true,
      markAllIndicatorsCorrect: false, fieldValues: [],
    },
    notes: label, relatedNoteIds: [], duplicateResolution: null,
  });
  expect(response.id).toBe(note.id);
  return note;
}
export async function seedOwnership(admin, entry) {
  return test.step('seed two real drafts owned by different authenticated actors', async () => {
    const company = await postJson(admin, '/api/master/companies', {
      name: 'CI Browser Ownership Company', isActive: true,
    });
    const types = await getJson(admin, '/api/master/note-types');
    const type = types.find(item => item.code === 'ENTRY' && item.isActive);
    expect(type, 'active ENTRY note type').toBeTruthy();
    const other = await createDraft(admin, company.id, type.id, prefix + '01', 'CI Admin Owned Note');
    const own = await createDraft(entry, company.id, type.id, prefix + '02', 'CI Entry Owned Note');
    expect(own.owner).toBeTruthy();
    expect(other.owner).toBeTruthy();
    expect(own.owner).not.toBe(other.owner);
    return { company, own, other };
  });
}
function ids(items) {
  return items.map(item => item.noteId).sort();
}
export async function verifyOwnership(ownerPage, role, fixtures) {
  await test.step('memo read ownership: ' + role, async () => {
    const { company, own, other } = fixtures;
    const visible = role === 'DATA_ENTRY' ? [own] : [own, other];
    const expectedIds = visible.map(note => note.id).sort();
    const page = await ownerPage.context().newPage();
    const browserErrors = [];
    page.on('pageerror', error => browserErrors.push(error.message));
    try {
      const query = '/api/notes?companyId=' + company.id + '&noteNumber=' + prefix;
      const result = await getJson(page, query + '&pageNumber=1&pageSize=25');
      expect(ids(result.items)).toEqual(expectedIds);
      expect(result.totalCount).toBe(visible.length);
      // Ensure pagination isn't silently ignored.
      const first = await getJson(page, query + '&pageNumber=1&pageSize=1');
      expect(first.items).toHaveLength(1);
      expect(first.totalCount).toBe(visible.length);
      if (visible.length === 2) {
        const second = await getJson(page, query + '&pageNumber=2&pageSize=1');
        expect(second.items).toHaveLength(1);
        expect(ids([...first.items, ...second.items])).toEqual(expectedIds);
      } else {
        // A DATA_ENTRY caller must not override the server's own-note scope.
        const tampered = await getJson(page, query + '&createdBy=' + other.owner);
        expect(ids(tampered.items)).toEqual([own.id]);
        const forbidden = await page.request.get('/api/notes/' + other.id);
        expect(forbidden.status()).toBe(403);
      }
      await page.goto('/?view=memos');
      await expect(page).toHaveURL(/\?view=memos$/);
      await expect(page.getByRole('heading', { name: 'سجل مذكرات التدقيق' })).toBeVisible();
      const input = page.getByPlaceholder('بحث بالرقم...');
      await input.fill(prefix);
      const matches = page.getByRole('button', { name: /^8806410[12]$/ });
      await expect(matches).toHaveCount(visible.length);
      for (const note of visible) {
        const detail = await getJson(page, '/api/notes/' + note.id);
        expect(detail).toMatchObject({
          id: note.id, noteNumber: note.number, createdBy: note.owner,
          notes: note.label, status: 'DRAFT',
        });
        await page.getByRole('button', { name: note.number, exact: true }).click();
        await expect(page.getByRole('heading', { name: 'تفاصيل المذكرة رقم ' + note.number })).toBeVisible();
        await expect(page.getByText(note.label, { exact: true })).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('heading', { name: 'تفاصيل المذكرة رقم ' + note.number })).toHaveCount(0);
      }
      if (role === 'DATA_ENTRY') {
        await expect(page.getByRole('button', { name: other.number, exact: true })).toHaveCount(0);
        await input.fill(other.number);
        await expect(page.getByText('لا توجد مذكرات مطابقة لشروط البحث الحالية.')).toBeVisible();
      }
      if (role !== 'ADMIN') {
        await expect(page.getByText('كافة المدخلين', { exact: true })).toHaveCount(0);
      }
      expect(browserErrors, 'uncaught browser exceptions').toEqual([]);
    } catch (error) {
      // Synthetic fixture only: do not log cookies, credentials or request bodies.
      const headings = await page.getByRole('heading').allTextContents();
      const diagnostic = JSON.stringify({ role, url: page.url(), headings, browserErrors });
      console.error('Memo ownership browser diagnostics:', diagnostic);
      await test.info().attach('memo-browser-diagnostics-' + role, { body: diagnostic, contentType: 'application/json' });
      throw error;
    } finally {
      await page.close();
    }
  });
}
export async function verifyGuestOwnership(browser, fixtures) {
  await test.step('guest denied actual persisted notes', async () => {
    const context = await browser.newContext({ baseURL: 'http://127.0.0.1:8081' });
    try {
      expect((await context.request.get('/api/notes?companyId=' + fixtures.company.id)).status()).toBe(401);
      for (const note of [fixtures.own, fixtures.other]) {
        expect((await context.request.get('/api/notes/' + note.id)).status()).toBe(401);
      }
      const page = await context.newPage();
      await page.goto('/?view=memos');
      await expect(page.getByRole('button', { name: 'تسجيل الدخول', exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'سجل مذكرات التدقيق' })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
}
