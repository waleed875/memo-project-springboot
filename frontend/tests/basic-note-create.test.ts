import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../src/services/api'
import { prepareBasicCreate, basicCreateBody, type BasicCreateInput } from '../src/services/basicNoteCreate'
import { IndicatorValue } from '../src/types/memo'

const defaultFile = new File(['%PDF-1.4'], 'default.pdf', { type: 'application/pdf' })
const input = (): BasicCreateInput => ({
  note: {
    id: 'ignored', noteNumber: '١٢٣', companyId: 'company', companyName: 'company name',
    noteTypeId: 'type', noteTypeName: 'type name', arrivalAt: '2026-11-24',
    writingDate: '2026-11-20', status: 'DRAFT', createdAt: '', updatedAt: '',
    createdBy: 'untrusted-client-actor', notes: 'ملاحظة',
    fieldValues: [{ id: 'ignored-field', noteId: 'ignored', fieldId: 'field', fieldName: 'فحص',
      fieldValue: IndicatorValue.Incorrect, inactiveReason: 'سبب الخطأ' }],
    reviewHistory: [], relatedNoteIds: [],
  },
  saveAsDraft: true, selectedFileCount: 1, selectedFiles: [defaultFile], duplicateDetected: false,
})

afterEach(() => vi.unstubAllGlobals())

describe('restricted basic note create', () => {
  it('rejects a new memo with no attachments', () => {
    expect(() => prepareBasicCreate({ ...input(), selectedFiles: [], selectedFileCount: 0 }, null)).toThrow('يجب إرفاق')
  })
  it('maps only supported data and preserves indicator comments', () => {
    expect(basicCreateBody(input())).toEqual({
      candidate: {
        noteNumber: '١٢٣', companyId: 'company', noteTypeId: 'type',
        factoryId: null, productionLineId: null, writingDate: '2026-11-20', arrivalAt: '2026-11-24',
        saveAsDraft: true, markAllIndicatorsCorrect: false,
        fieldValues: [{ fieldId: 'field', value: 'Incorrect', inactiveReason: 'سبب الخطأ' }],
      },
      notes: 'ملاحظة', relatedNoteIds: [], duplicateResolution: null,
    })
  })
  it('uses the same two UUIDs for identical retries even if the duplicate lookup now sees the memo', () => {
    const first = prepareBasicCreate(input(), null)
    expect(first.command.operationId).toMatch(/^[0-9a-f-]{36}$/)
    expect(first.command.noteId).not.toBe(first.command.operationId)
    expect(prepareBasicCreate({ ...input(), duplicateDetected: true }, first)).toBe(first)
    expect(prepareBasicCreate(input(), null).command.noteId).not.toBe(first.command.noteId)
  })
  it('blocks changes after an uncertain response', () => {
    const first = prepareBasicCreate(input(), null)
    const changed = input()
    changed.note.fieldValues[0].inactiveReason = 'تعديل'
    expect(() => prepareBasicCreate(changed, first)).toThrow('غير مؤكدة')
    expect(() => prepareBasicCreate({ ...input(), saveAsDraft: false }, first)).toThrow('غير مؤكدة')
  })
  it.each([
    { duplicateReason: 'سبب' }, { attachmentFileName: 'example.pdf' },
  ])('rejects unsupported input %j before creating a command', flags => {
    const current = input()
    Object.assign(current.note, flags)
    expect(() => prepareBasicCreate(current, null)).toThrow('غير متاح')
  })
  it('retains multiple selected links and prevents changed retries', () => {
    const current = input()
    current.note.relatedNoteIds = ['one','two']
    const attempt = prepareBasicCreate(current, null)
    expect(attempt.command.relatedNoteIds).toEqual(['one','two'])
    expect(prepareBasicCreate(current, attempt)).toBe(attempt)
    current.note.relatedNoteIds = ['one']
    expect(() => prepareBasicCreate(current, attempt)).toThrow('غير مؤكدة')
  })
  it('rejects duplicate links and loot links', () => {
    const current = input()
    current.note.relatedNoteIds = ['one','one']
    expect(() => basicCreateBody(current)).toThrow('غير صالحة')
    current.note.relatedNoteIds = ['one']
    current.note.isLoot = true
    expect(() => basicCreateBody(current)).toThrow('لا يمكن ربط')
  })
  it.each(['isLoot','isInvoice'] as const)('preserves %s and protects retry identity', flag => {
    const current = input()
    current.note[flag] = true
    const attempt = prepareBasicCreate(current, null)
    expect(attempt.command[flag]).toBe(true)
    expect(prepareBasicCreate(current, attempt)).toBe(attempt)
    expect(() => prepareBasicCreate(input(), attempt)).toThrow('غير مؤكدة')
  })
  it('rejects mutually exclusive flags', () => {
    const current = input()
    current.note.isLoot = true
    current.note.isInvoice = true
    expect(() => basicCreateBody(current)).toThrow('لا يمكن جمع')
  })
  it('rejects pending media and known duplicates rather than silently dropping them', () => {
    expect(() => prepareBasicCreate({ ...input(), selectedFileCount: 2 }, null)).toThrow('المرفقات')
    expect(() => prepareBasicCreate({ ...input(), duplicateDetected: true }, null)).toThrow('مكرر')
  })
  it('retains exactly the original immutable file across uncertain retries', () => {
    const file = new File(['%PDF-1.4'], 'scan.pdf', { type: 'application/pdf' })
    const current = { ...input(), selectedFileCount: 1, selectedFiles: [file] }
    const attempt = prepareBasicCreate(current, null)
    expect(attempt.attachments).toEqual([file])
    expect(prepareBasicCreate(current, attempt)).toBe(attempt)
    expect(() => prepareBasicCreate({ ...current, selectedFiles: [new File(['different'], 'scan.pdf')] }, attempt)).toThrow('غير مؤكدة')
    expect(() => prepareBasicCreate({ ...input(), selectedFileCount: 2, selectedFile: file }, null)).toThrow('المرفقات')
    expect(() => prepareBasicCreate({ ...input(), selectedFileCount: 1, selectedFiles: [new File([], 'empty.pdf')] }, null)).toThrow('فارغ')
  })
  it('protects attachment ordering and aggregate size on retries', () => {
    const a = new File(['a'], 'a.pdf')
    const b = new File(['b'], 'b.pdf')
    const current = { ...input(), selectedFileCount: 2, selectedFiles: [a, b] }
    const attempt = prepareBasicCreate(current, null)
    expect(prepareBasicCreate(current, attempt)).toBe(attempt)
    expect(() => prepareBasicCreate({ ...current, selectedFiles: [b, a] }, attempt)).toThrow('غير مؤكدة')
    expect(() => prepareBasicCreate({ ...current, selectedFiles: [a, new File([new Uint8Array(10 * 1024 * 1024)], 'big.pdf')] }, null)).toThrow('إجمالي')
  })
  it('sends command and binary file together without setting a multipart boundary manually', async () => {
    const file = new File(['%PDF-1.4'], 'scan.pdf', { type: 'application/pdf' })
    const second = new File(['GIF89a'], 'second.gif')
    const { command } = prepareBasicCreate({ ...input(), selectedFileCount: 2, selectedFiles: [file, second] }, null)
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url === '/api/admin/csrf') return new Response(JSON.stringify({ token: 'test-csrf' }))
      return new Response(JSON.stringify({ id: command.noteId, message: 'saved' }))
    })
    vi.stubGlobal('fetch', fetchMock)
    expect((await api.createBasicNote(command, [file, second])).id).toBe(command.noteId)
    const call = fetchMock.mock.calls.find(([url]) => url === '/api/internal/notes')
    expect(call).toBeDefined()
    const init = call![1] as RequestInit
    const form = init.body as FormData
    expect(form.getAll('file')).toEqual([file, second])
    expect((form.get('command') as Blob).type).toBe('application/json')
    expect(new Headers(init.headers).has('Content-Type')).toBe(false)
    expect(new Headers(init.headers).get('X-CSRF-TOKEN')).toBe('test-csrf')
  })
  it.each(['<html>413 Request Entity Too Large</html>', '{"message":"Payload Too Large"}'])('recognizes a definitive upload size rejection without a dashboard error', async body => {
    const { command } = prepareBasicCreate(input(), null)
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url: string) => {
      if (url === '/api/admin/csrf') return new Response(JSON.stringify({ token: 'test-csrf' }))
      return new Response(body, { status: 413 })
    }))
    await expect(api.createBasicNote(command, [defaultFile])).rejects.toMatchObject({
      status: 413, kind: 'http', code: 'request_too_large',
    })
  })
  it('retains ambiguity and reports HTTP status for an HTML gateway failure', async () => {
    const { command } = prepareBasicCreate(input(), null)
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url: string) => {
      if (url === '/api/admin/csrf') return new Response(JSON.stringify({ token: 'test-csrf' }))
      return new Response('<html>Bad Gateway</html>', { status: 502 })
    }))
    await expect(api.createBasicNote(command, [defaultFile])).rejects.toMatchObject({
      status: 502, kind: 'invalid-json', message: expect.stringContaining('502'),
    })
  })
  it('uses the authenticated CSRF-protected internal route and validates returned identity', async () => {
    const { command } = prepareBasicCreate(input(), null)
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url === '/api/admin/csrf') return new Response(JSON.stringify({ token: 'test-csrf' }))
      return new Response(JSON.stringify({ id: command.noteId, message: 'saved' }))
    })
    vi.stubGlobal('fetch', fetchMock)
    expect((await api.createBasicNote(command, [defaultFile])).id).toBe(command.noteId)
    const call = fetchMock.mock.calls.find(([url]) => url === '/api/internal/notes')
    expect(call).toBeDefined()
    const init = call![1] as RequestInit
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('same-origin')
    expect(new Headers(init.headers).get('X-CSRF-TOKEN')).toBe('test-csrf')
    const part = (init.body as FormData).get('command') as Blob
    const encoded = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsText(part)
    })
    expect(JSON.parse(encoded)).toEqual(command)
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ id: 'wrong' })))
    await expect(api.createBasicNote(command, [defaultFile])).rejects.toMatchObject({ code: 'invalid_create_result' })
  })
})
