import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../src/context/AuthContext'
import { MemoViewModal } from '../src/pages/memos/MemoViewModal'
import { CounterpartReadOnlyPreview } from '../src/pages/memos/CounterpartReadOnlyPreview'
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
  vi.spyOn(api, 'getNoteSource').mockResolvedValue(null)
  vi.spyOn(api, 'getNoteTypeFields').mockResolvedValue(fields)
  vi.spyOn(api, 'returnNote').mockResolvedValue(undefined)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

describe('review field correction return', () => {
  it('shows the saved historical counterpart in read-only memo details', async () => {
    vi.mocked(api.getNoteSource).mockResolvedValue({
      id:'source',noteId:'memo',sourceType:'Other',counterpartTypeId:'historical',
      otherDescription:'مياه تاريخية',updatedAt:original.updatedAt!,
      exitReferences:[],invoices:[],
    })
    render(<AuthProvider initialSession={{ authenticated:true,role:'ADMIN',id:'reviewer' }}>
      <MemoViewModal isOpen noteId="memo" readOnly onClose={() => {}} />
    </AuthProvider>)
    expect(await screen.findByRole('region',{name:'المقابل البديل المسجل'})).toBeVisible()
    expect(screen.getByText('مياه تاريخية',{exact:true})).toBeVisible()
    expect(api.getNoteSource).toHaveBeenCalledWith('memo')
  })

  it('reuses memo details in counterpart read-only mode without review or admin mutation controls', async () => {
    render(<AuthProvider initialSession={{ authenticated: true, role: 'ADMIN', id: 'reviewer' }}>
      <MemoViewModal isOpen noteId="memo" readOnly onClose={() => {}} onEditNote={() => {}} />
    </AuthProvider>)
    expect(await screen.findByRole('heading', {name:'معاينة المذكرة المقابلة رقم 123'})).toBeVisible()
    expect(screen.getByRole('region', {name:'معاينة المذكرة المقابلة'})).toBeVisible()
    expect(screen.queryByRole('button', {name:'إعادة للتصحيح', exact:true})).not.toBeInTheDocument()
    expect(screen.queryByRole('button', {name:'اعتماد المذكرة', exact:true})).not.toBeInTheDocument()
    expect(screen.queryByRole('button', {name:'تعديل المذكرة', exact:true})).not.toBeInTheDocument()
    expect(screen.getByRole('button', {name:'إغلاق معاينة المذكرة'})).toBeVisible()
  })
  it('distinguishes a persisted counterpart in the dialog header, retains origin and closes only the preview', async () => {
    const close = vi.fn()
    render(<AuthProvider initialSession={{ authenticated:true,role:'ADMIN',id:'reviewer' }}>
      <CounterpartReadOnlyPreview candidate={{noteId:'memo',noteNumber:'123',noteTypeName:'إدخال',companyName:'شركة',arrivalAt:'2026-11-24',status:'UNDER_REVIEW',isLinked:true,isInvoice:false}}
        linked sourceNumber="456" onClose={close}/>
    </AuthProvider>)
    const heading = await screen.findByRole('heading',{name:'معاينة المذكرة المرتبطة رقم 123'})
    expect(heading.closest('[data-header-variant]')).toHaveAttribute('data-header-variant','counterpart')
    expect(screen.getByText('للقراءة فقط — المذكرة الأساسية رقم 456')).toBeVisible()
    expect(await screen.findByRole('region',{name:'معاينة المذكرة المقابلة'})).toBeVisible()
    fireEvent.click(screen.getByRole('button',{name:'العودة إلى النافذة السابقة',exact:true}))
    expect(close).toHaveBeenCalledTimes(1)
  })
  it('renders embedded counterpart details without opening another dialog', async () => {
    const close=vi.fn()
    render(<AuthProvider initialSession={{authenticated:true,role:'ADMIN',id:'reviewer'}}>
      <CounterpartReadOnlyPreview embedded candidate={{noteId:'memo',noteNumber:'123',noteTypeName:'إدخال',companyName:'شركة',arrivalAt:'2026-11-24',status:'UNDER_REVIEW',isLinked:true,isInvoice:false}}
        linked sourceNumber="456" onClose={close}/>
    </AuthProvider>)
    const region=await screen.findByRole('region',{name:'معاينة المذكرة المرتبطة رقم 123',exact:true})
    expect(region).toBeVisible()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('button',{name:'اعتماد المذكرة',exact:true})).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button',{name:'العودة إلى النافذة السابقة',exact:true}))
    expect(close).toHaveBeenCalledTimes(1)
  })
  it('keeps the regular memo heading and default header variant', async () => {
    show()
    const heading=await screen.findByRole('heading',{name:'تفاصيل المذكرة رقم 123'})
    expect(heading.closest('[data-header-variant]')).toHaveAttribute('data-header-variant','default')
    expect(screen.queryByText(/للقراءة فقط — المذكرة الأساسية/)).not.toBeInTheDocument()
  })
  it('inherits the general remark and permits specific overrides on the original revision', async () => {
    await open()
    expect(screen.getByLabelText('سبب الإعادة (ملاحظة عامة)').tagName).toBe('SELECT')
    expect(screen.getByRole('option',{name:'المرفق غير واضح'})).toBeInTheDocument()
    expect(screen.queryByRole('textbox', {name:'سبب الإعادة (ملاحظة عامة)'})).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'بند قديم' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('سبب الإعادة (ملاحظة عامة)'), { target: { value: 'بيانات غير صحيحة' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'الوزن', exact: true }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'الكمية', exact: true }))
    const submit = screen.getByRole('button', { name: 'تأكيد الإعادة' })
    expect(submit).toBeEnabled()
    fireEvent.change(screen.getByLabelText('ملاحظة التصحيح — الوزن'), { target: { value: 'خطأ في الوزن' } })
    expect(submit).toBeEnabled()
    fireEvent.change(screen.getByLabelText('ملاحظة التصحيح — الكمية'), { target: { value: 'خطأ في الكمية' } })
    expect(submit).toBeEnabled()
    fireEvent.click(submit)
    await waitFor(() => expect(api.returnNote).toHaveBeenCalledWith('memo', 'بيانات غير صحيحة', original.updatedAt, [
      { fieldId: 'weight', remark: 'خطأ في الوزن' }, { fieldId: 'qty', remark: 'خطأ في الكمية' },
    ]))
  })
  it('writes one shared remark for selected fields without requiring duplicates', async () => {
    await open()
    fireEvent.change(screen.getByLabelText('سبب الإعادة (ملاحظة عامة)'), { target: { value: 'البند غير موجود' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'الوزن', exact: true }))
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الإعادة' }))
    await waitFor(() => expect(api.returnNote).toHaveBeenCalledWith('memo', 'البند غير موجود', original.updatedAt, [
      { fieldId: 'weight', remark: 'البند غير موجود' },
    ]))
  })
  it('permits field-only guidance and rejects blank selected fields', async () => {
    await open()
    fireEvent.click(screen.getByRole('checkbox', { name: 'الوزن', exact: true }))
    const submit = screen.getByRole('button', { name: 'تأكيد الإعادة' })
    expect(submit).toBeDisabled()
    fireEvent.change(screen.getByLabelText('ملاحظة التصحيح — الوزن'), { target: { value: 'البند غير موجود' } })
    fireEvent.click(submit)
    await waitFor(() => expect(api.returnNote).toHaveBeenCalledWith('memo', 'يرجى تصحيح البنود المحددة وفق الملاحظات المرفقة.', original.updatedAt, [
      { fieldId: 'weight', remark: 'البند غير موجود' },
    ]))
  })
  it('keeps the general-reason-only request compatible and removes deselected remarks', async () => {
    await open()
    fireEvent.change(screen.getByLabelText('سبب الإعادة (ملاحظة عامة)'), { target: { value: 'بيانات ناقصة' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'الوزن', exact: true }))
    fireEvent.change(screen.getByLabelText('ملاحظة التصحيح — الوزن'), { target: { value: 'البند غير مكتمل' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'الوزن', exact: true }))
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الإعادة' }))
    await waitFor(() => expect(api.returnNote).toHaveBeenCalledWith('memo', 'بيانات ناقصة', original.updatedAt))
  })
  it('does not silently submit if the field catalog fails and permits retry', async () => {
    vi.mocked(api.getNoteTypeFields).mockRejectedValueOnce(new Error('offline'))
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'إعادة للتصحيح', exact: true }))
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذر تحميل بنود الفحص')
    fireEvent.change(screen.getByLabelText('سبب الإعادة (ملاحظة عامة)'), { target: { value: 'بيانات غير صحيحة' } })
    expect(screen.getByRole('button', { name: 'تأكيد الإعادة' })).toBeDisabled()
    expect(api.returnNote).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }))
    await screen.findByRole('checkbox', { name: 'الوزن', exact: true })
    expect(screen.getByRole('button', { name: 'تأكيد الإعادة' })).toBeEnabled()
  })
  it('retains selected remarks and displays the server error in the dialog', async () => {
    vi.mocked(api.returnNote).mockRejectedValueOnce(new Error('الترحيل غير متاح'))
    await open()
    fireEvent.change(screen.getByLabelText('سبب الإعادة (ملاحظة عامة)'), { target: { value: 'بيانات غير صحيحة' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'الوزن', exact: true }))
    fireEvent.change(screen.getByLabelText('ملاحظة التصحيح — الوزن'), { target: { value: 'خطأ في الوزن' } })
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الإعادة' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('الترحيل غير متاح')
    expect(screen.getByLabelText('ملاحظة التصحيح — الوزن')).toHaveValue('خطأ في الوزن')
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
