import { afterEach, describe, expect, it, vi } from 'vitest'
import { IndicatorValue } from '../src/types/memo'
import { decodeIndicatorValue, encodeIndicatorValue } from '../src/services/indicatorValues'
import { api, ApiRequestError } from '../src/services/api'

const names = ['Unreviewed', 'Correct', 'Incorrect', 'Missing', 'Unclear', 'Incomplete', 'NotApplicable'] as const
const fields = names.map((name, index) => ({
  id: 'value-' + index,
  noteId: 'memo-id',
  fieldId: 'field-' + index,
  fieldName: 'بند ' + index,
  fieldValue: name,
  inactiveReason: index === 2 ? 'ملاحظة عربية' : null,
}))
const note = {
  id: 'memo-id', noteNumber: '123', updatedAt: '2026-11-24T10:20:30.123456',
  status: 'RETURNED_FOR_CORRECTION', returnReason: 'تصحيح البند',
  fieldValues: fields, relatedNoteIds: ['linked-id'], reviewHistory: [],
}

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('indicator wire compatibility', () => {
  it.each(names.map((name, index) => [name, index] as const))('maps %s and legacy numeric %i without changing UI semantics', (name, index) => {
    expect(decodeIndicatorValue(name)).toBe(index)
    expect(decodeIndicatorValue(index)).toBe(index)
    expect(encodeIndicatorValue(index as IndicatorValue)).toBe(name)
  })

  it.each([null, undefined, '', '1', 'correct', 'Unknown', -1, 7, 1.5, true, {}, []])('rejects an invalid value %j instead of guessing its state', value => {
    expect(() => decodeIndicatorValue(value)).toThrow('غير معروفة')
  })

  it('normalizes actual getNote JSON while preserving reasons, history and exact timestamp', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(note), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await api.getNote('memo-id')
    expect(fetchMock).toHaveBeenCalledWith('/api/notes/memo-id', expect.objectContaining({ credentials: 'same-origin' }))
    expect(result).toEqual({ ...note, fieldValues: fields.map((field, index) => ({ ...field, fieldValue: index })) })
    expect(result.fieldValues[2].fieldValue).toBe(IndicatorValue.Incorrect)
  })

  it('requests metadata only in Spring and leaves protected downloads separate', async () => {
    vi.stubEnv('VITE_MEMO_BACKEND', 'spring')
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ...note, attachmentData: null }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await api.getNote('memo-id')
    expect(fetchMock).toHaveBeenCalledWith('/api/notes/memo-id?includeAttachmentData=false', expect.objectContaining({ credentials: 'same-origin' }))
  })

  it('accepts numeric legacy getNoteById values as well', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      ...note, fieldValues: fields.map((field, index) => ({ ...field, fieldValue: index })),
    }), { status: 200 })))
    const result = await api.getNoteById('memo-id')
    expect(result.fieldValues.map(field => field.fieldValue)).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it('fails the whole read rather than silently defaulting an unknown indicator to correct', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      ...note, fieldValues: [{ ...fields[0], fieldValue: 'Unsupported' }],
    }), { status: 200 })))
    await expect(api.getNote('memo-id')).rejects.toMatchObject({
      name: 'ApiRequestError', code: 'invalid_indicator_value', kind: 'invalid-response',
    })
  })

  it('rejects a missing field list and preserves a genuine empty draft', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...note, fieldValues: undefined }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...note, fieldValues: [] }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(api.getNote('memo-id')).rejects.toBeInstanceOf(ApiRequestError)
    expect((await api.getNote('memo-id')).fieldValues).toEqual([])
  })
})
