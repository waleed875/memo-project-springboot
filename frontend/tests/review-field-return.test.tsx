import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../src/context/AuthContext'
import { MemoViewModal } from '../src/pages/memos/MemoViewModal'
import { api } from '../src/services/api'
import type { NoteModel } from '../src/types/memo'

const original: NoteModel = {
  id: 'memo', noteNumber: '123', noteTypeId: 'entry', noteTypeName: 'إدخال',
  companyId: 'company', companyName: 'شركة', arrivalAt: '2026-11-24',
  createdBy: 'entry-user', createdAt: '2026-11-24T10:00:00',
  updatedAt: '2026-11-24T11:00:00.123456', status: 'UNDER_REVIEW',
  reviewerId: 'reviewer', fieldValues: [], reviewHistory: [],
}
const fields = [
  { id: 'm1', fieldId: 'weight', noteTypeId: 'entry', fieldCode: 'W', fieldNameAr: 'الوزن', sortOrder: 1, isRequired: true, isActive: true },
  { id: 'm2', fieldId: 'qty', noteTypeId: 'entry', fieldCode: 'Q', fieldNameAr: 'الكمية', sortOrder: 2, isRequired: false, isActive: true },
  { id: 'm3', fieldId: 'old', noteTypeId: 'entry', fieldCode: 'O', fieldNameAr: 'بند قديم', sortOrder: 3, isRequired: false, isActive: false },
]
const show = (role = 'REVIEWER', id = 'reviewer') => render(
  <AuthProvider initialSession={{ authenticated: true, role, id }}>
    <MemoViewModal isOpen noteId="memo" onClose={() => {}} />
  </AuthProvider>
)
const open = async () => {
  show()
  fireEvent.click(await screen.findByRole('button', { name: 'إعادة للتصحيح', exact: true }))
  await screen.findByRole('checkbox', { name: 'الوزن', exact: true })
}
beforeEach(() => {
  vi.stubEnv('VITE_MEMO_BACKEND', 'spring')
  vi.spyOn(api, 'getNote').mockResolvedValue(original)
  vi.spyOn(api, 'getNoteAttachments').mockResolvedValue([])
  vi.spyOn(api, 'getNoteTypeFields').mockResolvedValue(fields)
  vi.spyOn(api, 'returnNote').mockResolvedValue(undefined)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

describe('review field correction return', () => {
  it('reuses memo details in counterpart read-only mode without review or admin mutation controls', async () => {
    render(<AuthProvider initialSession={{ authenticated: true, role: 'ADMIN', id: 'reviewer' }}>
      <MemoViewModal isOpen noteId="memo" readOnly onClose={() => {}} onEditNote={() => {}} />
    </AuthProvider>)
    expect(await screen.findByRole('heading', {name:'تفاصيل المذكرة رقم 123'})).toBeVisible()
    expect(screen.getByRole('region', {name:'معاينة المذكرة المقابلة'})).toBeVisible()
    expect(screen.queryByRole('button', {name:'إعادة للتصحيح', exact:true})).not.toBeInTheDocument()
    expect(screen.queryByRole('button', {name:'اعتماد المذكرة', exact:true})).not.toBeInTheDocument()
    expect(screen.queryByRole('button', {name:'تعديل المذكرة', exact:true})).not.toBeInTheDocument()
    expect(screen.getByRole('button', {name:'إغلاق معاينة المذكرة'})).toBeVisible()
  })
  it('inherits the general remark and permits specific overrides on the original revision', async () => {
    await open()
    expect(screen.queryByRole('checkbox', { name: 'بند قديم' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('سبب الإعادة (ملاحظة عامة)'), { target: { value: '  تصحيح البيانات  ' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'الوزن', exact: true }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'الكمية', exact: true }))
    const submit = screen.getByRole('button', { name: 'تأكيد الإعادة' })
    expect(submit).toBeEnabled()
    fireEvent.change(screen.getByLabelText('ملاحظة التصحيح — الوزن'), { target: { value: '  خطأ الوزن  ' } })
    expect(submit).toBeEnabled()
    fireEvent.change(screen.getByLabelText('ملاحظة التصحيح — الكمية'), { target: { value: 'خطأ العدد' } })
    expect(submit).toBeEnabled()
    fireEvent.click(submit)
    await waitFor(() => expect(api.returnNote).toHaveBeenCalledWith('memo', 'تصحيح البيانات', original.updatedAt, [
      { fieldId: 'weight', remark: 'خطأ الوزن' }, { fieldId: 'qty', remark: 'خطأ العدد' },
    ]))
  })
  it('writes one shared remark for selected fields without requiring duplicates', async () => {
    await open()
    fireEvent.change(screen.getByLabelText('سبب الإعادة (ملاحظة عامة)'), { target: { value: 'غير موجودة' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'الوزن', exact: true }))
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الإعادة' }))
    await waitFor(() => expect(api.returnNote).toHaveBeenCalledWith('memo', 'غير موجودة', original.updatedAt, [
      { fieldId: 'weight', remark: 'غير موجودة' },
    ]))
  })
  it('permits field-only guidance and rejects blank selected fields', async () => {
    await open()
    fireEvent.click(screen.getByRole('checkbox', { name: 'الوزن', exact: true }))
    const submit = screen.getByRole('button', { name: 'تأكيد الإعادة' })
    expect(submit).toBeDisabled()
    fireEvent.change(screen.getByLabelText('ملاحظة التصحيح — الوزن'), { target: { value: 'غير موجودة' } })
    fireEvent.click(submit)
    await waitFor(() => expect(api.returnNote).toHaveBeenCalledWith('memo', 'يرجى تصحيح البنود المحددة وفق الملاحظات المرفقة.', original.updatedAt, [
      { fieldId: 'weight', remark: 'غير موجودة' },
    ]))
  })
  it('keeps the general-reason-only request compatible and removes deselected remarks', async () => {
    await open()
    fireEvent.change(screen.getByLabelText('سبب الإعادة (ملاحظة عامة)'), { target: { value: 'سبب عام' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'الوزن', exact: true }))
    fireEvent.change(screen.getByLabelText('ملاحظة التصحيح — الوزن'), { target: { value: 'ملاحظة' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'الوزن', exact: true }))
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الإعادة' }))
    await waitFor(() => expect(api.returnNote).toHaveBeenCalledWith('memo', 'سبب عام', original.updatedAt))
  })
  it('does not silently submit if the field catalog fails and permits retry', async () => {
    vi.mocked(api.getNoteTypeFields).mockRejectedValueOnce(new Error('offline'))
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'إعادة للتصحيح', exact: true }))
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذر تحميل بنود الفحص')
    fireEvent.change(screen.getByLabelText('سبب الإعادة (ملاحظة عامة)'), { target: { value: 'سبب' } })
    expect(screen.getByRole('button', { name: 'تأكيد الإعادة' })).toBeDisabled()
    expect(api.returnNote).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }))
    await screen.findByRole('checkbox', { name: 'الوزن', exact: true })
    expect(screen.getByRole('button', { name: 'تأكيد الإعادة' })).toBeEnabled()
  })
  it('retains selected remarks and displays the server error in the dialog', async () => {
    vi.mocked(api.returnNote).mockRejectedValueOnce(new Error('الترحيل غير متاح'))
    await open()
    fireEvent.change(screen.getByLabelText('سبب الإعادة (ملاحظة عامة)'), { target: { value: 'سبب' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'الوزن', exact: true }))
    fireEvent.change(screen.getByLabelText('ملاحظة التصحيح — الوزن'), { target: { value: 'ملاحظة الوزن' } })
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الإعادة' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('الترحيل غير متاح')
    expect(screen.getByLabelText('ملاحظة التصحيح — الوزن')).toHaveValue('ملاحظة الوزن')
  })
  it('does not offer return to a different reviewer or a data-entry user', async () => {
    show('REVIEWER', 'other')
    await screen.findByText('تفاصيل المذكرة رقم 123')
    expect(screen.queryByRole('button', { name: 'إعادة للتصحيح', exact: true })).not.toBeInTheDocument()
    cleanup()
    show('DATA_ENTRY', 'entry-user')
    await screen.findByText('تفاصيل المذكرة رقم 123')
    expect(screen.queryByRole('button', { name: 'إعادة للتصحيح', exact: true })).not.toBeInTheDocument()
    expect(api.getNoteTypeFields).not.toHaveBeenCalled()
  })
})
