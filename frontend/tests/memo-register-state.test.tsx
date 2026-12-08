import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../src/context/AuthContext'
import { MemosPage } from '../src/pages/memos/MemosPage'
import { MemoViewModal } from '../src/pages/memos/MemoViewModal'
import type { NoteModel } from '../src/types/memo'
import { api } from '../src/services/api'

const empty = { items: [], totalCount: 0, totalPages: 1, pageNumber: 1, pageSize: 25 }
const renderRole = (role: string) => render(
  <AuthProvider initialSession={{ authenticated: true, id: 'test-user', role }}>
    <MemosPage />
  </AuthProvider>,
)

beforeEach(() => {
  vi.spyOn(api, 'getCompanies').mockResolvedValue([])
  vi.spyOn(api, 'getNoteTypes').mockResolvedValue([])
  vi.spyOn(api, 'getUsers').mockResolvedValue([])
  vi.spyOn(api, 'searchNotes').mockResolvedValue(empty)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('memo register read-state', () => {
  it.each(['DATA_ENTRY', 'REVIEWER', 'VIEWER'])('does not request the administrative user list for %s', async role => {
    renderRole(role)
    await screen.findByText('لا توجد مذكرات مطابقة لشروط البحث الحالية.')
    expect(api.getUsers).not.toHaveBeenCalled()
    expect(screen.queryByText('كافة المدخلين')).not.toBeInTheDocument()
    expect(api.searchNotes).toHaveBeenCalledWith(expect.objectContaining({ createdBy: undefined }))
  })

  it('renders actual creator and attachment presence for a data-entry user without an admin lookup', async () => {
    vi.stubEnv('VITE_MEMO_BACKEND', 'spring')
    const row = { noteId: 'memo', noteNumber: '123', noteTypeName: 'إدخال',
      companyName: 'شركة', arrivalAt: '2026-11-24', status: 'COMPLETE' as const,
      createdBy: 'test-user', createdByName: 'خالد أحمد', createdAt: '2026-11-24T10:00:00',
      updatedAt: '2026-11-24T10:00:00', totalFields: 1, activeCount: 1, inactiveCount: 0,
      unknownCount: 0, accuracyPercentage: 100, errorPercentage: 0, imagePath: null }
    vi.mocked(api.searchNotes).mockResolvedValue({ ...empty, totalCount: 2, items: [
      { ...row, hasAttachment: true }, { ...row, noteId: 'old', noteNumber: '124', hasAttachment: false },
    ] })
    renderRole('DATA_ENTRY')
    expect(await screen.findByRole('columnheader', { name: 'مدخل البيانات' })).toBeVisible()
    expect(await screen.findAllByRole('cell', { name: 'خالد أحمد' })).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'معاينة', exact: true })).toHaveClass('memo-register-action')
    expect(screen.getByText('بلا مرفق')).toBeVisible()
    expect(api.getUsers).not.toHaveBeenCalled()
  })

  it('opens the actual stored return reason from the owner register only for returned memos', async () => {
    const row = { noteId: 'returned', noteNumber: '123', noteTypeName: 'إدخال',
      companyName: 'شركة', arrivalAt: '2026-11-24', status: 'RETURNED_FOR_CORRECTION' as const,
      createdBy: 'test-user', createdAt: '2026-11-24T10:00:00', updatedAt: '2026-11-24T11:00:00',
      totalFields: 1, activeCount: 0, inactiveCount: 1, unknownCount: 0,
      accuracyPercentage: 0, errorPercentage: 100 }
    vi.mocked(api.searchNotes).mockResolvedValue({ ...empty, totalCount: 3, items: [
      row, { ...row, noteId: 'other', noteNumber: '124', createdBy: 'other-user' },
      { ...row, noteId: 'draft', noteNumber: '125', status: 'DRAFT' },
    ] })
    vi.spyOn(api, 'getNoteAttachments').mockResolvedValue([])
    vi.spyOn(api, 'getNote').mockResolvedValue({
      id: row.noteId, noteNumber: row.noteNumber, noteTypeId: 'entry', noteTypeName: row.noteTypeName,
      companyId: 'company', companyName: row.companyName, arrivalAt: row.arrivalAt, status: row.status,
      createdBy: row.createdBy, createdAt: row.createdAt, updatedAt: row.updatedAt,
      returnReason: 'يرجى تصحيح الوزن', fieldValues: [], reviewHistory: [],
    })
    renderRole('DATA_ENTRY')
    const action = await screen.findByRole('button', { name: 'عرض سبب إرجاع المذكرة 123' })
    expect(screen.queryByRole('button', { name: 'عرض سبب إرجاع المذكرة 124' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'عرض سبب إرجاع المذكرة 125' })).not.toBeInTheDocument()
    expect(api.getNote).not.toHaveBeenCalled()
    fireEvent.click(action)
    expect(await screen.findByText('يرجى تصحيح الوزن')).toBeVisible()
    expect(api.getNote).toHaveBeenCalledWith('returned')
  })

  it('does not show a previous memo return reason when its request finishes after switching memos', async () => {
    const details = (id: string, reason: string): NoteModel => ({
      id, noteNumber: id, noteTypeId: 'entry', noteTypeName: 'إدخال',
      companyId: 'company', companyName: 'شركة', arrivalAt: '2026-11-24',
      status: 'RETURNED_FOR_CORRECTION', createdBy: 'test-user',
      createdAt: '2026-11-24T10:00:00', updatedAt: '2026-11-24T11:00:00',
      returnReason: reason, fieldValues: [], reviewHistory: [],
    })
    let finishOld!: (value: NoteModel) => void
    vi.spyOn(api, 'getNote').mockImplementation(id => id === '123'
      ? new Promise(resolve => { finishOld = resolve })
      : Promise.resolve(details(id, 'سبب الإرجاع الثاني')))
    vi.spyOn(api, 'getNoteAttachments').mockResolvedValue([])
    const view = (id: string) => (
      <AuthProvider initialSession={{ authenticated: true, id: 'test-user', role: 'DATA_ENTRY' }}>
        <MemoViewModal isOpen noteId={id} onClose={() => {}} />
      </AuthProvider>
    )
    const mounted = render(view('123'))
    await waitFor(() => expect(api.getNote).toHaveBeenCalledWith('123'))
    mounted.rerender(view('124'))
    expect(await screen.findByText('سبب الإرجاع الثاني')).toBeVisible()
    await act(async () => { finishOld(details('123', 'سبب الإرجاع الأول')) })
    expect(screen.getByText('سبب الإرجاع الثاني')).toBeVisible()
    expect(screen.queryByText('سبب الإرجاع الأول')).not.toBeInTheDocument()
    expect(screen.getByText('تفاصيل المذكرة رقم 124')).toBeVisible()
  })

  it('separates current return guidance from the historical return events in memo details', async () => {
    const returned: NoteModel = {
      id: 'memo', noteNumber: '123', noteTypeId: 'entry', noteTypeName: 'إدخال',
      companyId: 'company', companyName: 'شركة', arrivalAt: '2026-11-24',
      createdBy: 'test-user', createdAt: '2026-11-24T10:00:00',
      updatedAt: '2026-11-24T11:00:00', status: 'RETURNED_FOR_CORRECTION',
      returnReason: 'سبب حالي', fieldValues: [], reviewHistory: [
        { action: 'RETURN_FOR_CORRECTION', reason: 'سبب حالي', createdAt: '2026-11-24T11:00:00',
          fieldCorrections: [{ fieldId: 'missing', fieldName: 'بند غير مسجل', remark: 'ملاحظة جديدة' }] },
        { action: 'RETURN_FOR_CORRECTION', reason: 'سبب سابق', createdAt: '2026-11-23T11:00:00',
          fieldCorrections: [{ fieldId: 'old', fieldName: 'بند سابق', remark: 'ملاحظة قديمة' }] },
      ],
    }
    vi.spyOn(api, 'getNoteAttachments').mockResolvedValue([])
    vi.spyOn(api, 'getNote').mockResolvedValue(returned)
    const view = () => (
      <AuthProvider initialSession={{ authenticated: true, id: 'test-user', role: 'DATA_ENTRY' }}>
        <MemoViewModal isOpen noteId="memo" onClose={() => {}} />
      </AuthProvider>
    )
    render(view())
    const current = await screen.findByRole('region', { name: 'بنود التصحيح الحالية' })
    expect(current).toHaveTextContent('ملاحظة جديدة')
    expect(current).not.toHaveTextContent('ملاحظة قديمة')
    expect(screen.getByText('ملاحظة قديمة', { exact: false })).toBeVisible()
    cleanup()
    vi.mocked(api.getNote).mockResolvedValue({ ...returned, status: 'COMPLETE', returnReason: null })
    render(view())
    await screen.findByText('تفاصيل المذكرة رقم 123')
    expect(screen.queryByRole('region', { name: 'بنود التصحيح الحالية' })).not.toBeInTheDocument()
    expect(screen.getByText('ملاحظة قديمة', { exact: false })).toBeVisible()
  })

  it.each([
    ['DATA_ENTRY', 'DRAFT', 'test-user', true],
    ['DATA_ENTRY', 'RETURNED_FOR_CORRECTION', 'test-user', true],
    ['DATA_ENTRY', 'COMPLETE', 'test-user', false],
    ['DATA_ENTRY', 'UNDER_REVIEW', 'test-user', false],
    ['DATA_ENTRY', 'APPROVED', 'test-user', false],
    ['DATA_ENTRY', 'DRAFT', 'other-user', false],
    ['REVIEWER', 'DRAFT', 'test-user', false],
    ['VIEWER', 'DRAFT', 'test-user', false],
    ['ADMIN', 'APPROVED', 'other-user', true],
  ] as const)('source editor matches write access for %s / %s / %s', async (role, status, owner, writable) => {
    vi.stubEnv('VITE_MEMO_BACKEND', 'spring')
    vi.spyOn(api, 'getNoteSource').mockResolvedValue(null)
    vi.mocked(api.searchNotes).mockResolvedValue({ ...empty, totalCount: 1, items: [{
      noteId: 'source', noteNumber: '123', noteTypeName: 'إدخال', companyName: 'شركة',
      arrivalAt: '2026-11-24', status, createdBy: owner, createdAt: '2026-11-24T10:00:00',
      updatedAt: '2026-11-24T11:00:00', totalFields: 1, activeCount: 1, inactiveCount: 0,
      unknownCount: 0, accuracyPercentage: 100, errorPercentage: 0,
    }] })
    renderRole(role)
    await screen.findByRole('button', { name: '123', exact: true })
    fireEvent.click(screen.getByTitle('مصدر مذكرة الإدخال (فواتير/إخراج/غنائم)'))
    await screen.findByRole('heading', { name: 'مصدر مذكرة الإدخال (123)' })
    await waitFor(() => expect(api.getNoteSource).toHaveBeenCalledWith('source'))
    const save = screen.queryByRole('button', { name: 'حفظ المصدر', exact: true })
    if (writable) await waitFor(() => expect(save).toBeEnabled())
    else expect(save).not.toBeInTheDocument()
  })

  it('loads the quick-search memo number and sends the selected page size', async () => {
    const original = window.location.pathname + window.location.search + window.location.hash
    try {
      window.history.replaceState(null, '', '/?view=memos&noteNumber=543561')
      renderRole('VIEWER')
      await screen.findByText('لا توجد مذكرات مطابقة لشروط البحث الحالية.')
      expect(screen.getByPlaceholderText('بحث بالرقم...')).toHaveValue('543561')
      expect(api.searchNotes).toHaveBeenCalledWith(expect.objectContaining({noteNumber:'543561',pageSize:25}))
      fireEvent.change(screen.getByLabelText('عدد السجلات'), {target:{value:'10'}})
      await waitFor(() => expect(api.searchNotes).toHaveBeenLastCalledWith(expect.objectContaining({noteNumber:'543561',pageSize:10,pageNumber:1})))
      fireEvent.click(screen.getByRole('button',{name:'إعادة ضبط',exact:true}))
      await waitFor(() => expect(api.searchNotes).toHaveBeenLastCalledWith(expect.objectContaining({noteNumber:undefined,pageSize:10})))
      expect(new URLSearchParams(window.location.search).has('noteNumber')).toBe(false)
    } finally {
      window.history.replaceState(null,'',original)
    }
  })

  it('retains the creator filter for an administrator', async () => {
    renderRole('ADMIN')
    await screen.findByText('لا توجد مذكرات مطابقة لشروط البحث الحالية.')
    expect(api.getUsers).toHaveBeenCalledTimes(1)
    expect(screen.getByText('كافة المدخلين')).toBeInTheDocument()
  })

  it('distinguishes failed search from successful empty search, then allows retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(api.searchNotes).mockRejectedValueOnce(new Error('network unavailable'))
    renderRole('VIEWER')
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذر تحميل سجل المذكرات')
    expect(screen.queryByText('لا توجد مذكرات مطابقة لشروط البحث الحالية.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'بحث وتصفية' }))
    await screen.findByText('لا توجد مذكرات مطابقة لشروط البحث الحالية.')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('ignores an earlier response that arrives after the latest search', async () => {
    let finishOld!: (value: typeof empty) => void
    vi.mocked(api.searchNotes).mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve }))
    renderRole('VIEWER')
    fireEvent.change(screen.getByPlaceholderText('بحث بالرقم...'), { target: { value: '123' } })
    await screen.findByText('لا توجد مذكرات مطابقة لشروط البحث الحالية.')
    await act(async () => { finishOld({ ...empty, totalCount: 99, totalPages: 4 }) })
    await waitFor(() => expect(screen.getByText('إجمالي النتائج:', { exact: false })).toHaveTextContent('0'))
    expect(screen.queryByText('99', { exact: true })).not.toBeInTheDocument()
  })
})
