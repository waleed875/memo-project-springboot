import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../src/context/AuthContext'
import { OwnerDraftEditor } from '../src/pages/memos/OwnerDraftEditor'
import { api, ApiRequestError } from '../src/services/api'
import { initialDraftFields, ownerDraftBody, canEditOwnDraft } from '../src/services/ownerDraftEdit'
import { IndicatorValue, type NoteModel } from '../src/types/memo'

const fields = [
  { id: 'map-1', fieldId: 'f1', noteTypeId: 'entry', fieldCode: 'F1', fieldNameAr: 'الوزن', sortOrder: 1, isActive: true, isRequired: true },
  { id: 'map-2', fieldId: 'f2', noteTypeId: 'entry', fieldCode: 'F2', fieldNameAr: 'العدد', sortOrder: 2, isActive: true, isRequired: true },
]
const note = (status: NoteModel['status'] = 'DRAFT'): NoteModel => ({
  id: 'memo', noteNumber: '123', companyId: 'company', companyName: 'شركة',
  noteTypeId: 'entry', noteTypeName: 'إدخال', arrivalAt: '2026-11-24',
  status, createdBy: 'owner', createdAt: '2026-11-24T10:00:00',
  updatedAt: '2026-11-24T10:20:30.123456', notes: 'نص المذكرة',
  returnReason: status === 'RETURNED_FOR_CORRECTION' ? 'يرجى تصحيح الوزن' : null,
  isLoot: true, relatedNoteIds: ['existing-link'], attachmentFileName: 'existing.pdf',
  fieldValues: [{ id: 'value', noteId: 'memo', fieldId: 'f1', fieldName: 'الوزن', fieldValue: IndicatorValue.Incorrect, inactiveReason: 'ملاحظة البند السابقة' }],
  reviewHistory: [],
})
const renderEditor = (role = 'DATA_ENTRY', id = 'owner', onSavedForSource?: (noteId: string, noteNumber: string) => void) => {
  const onSaved = vi.fn(), onClose = vi.fn()
  render(<AuthProvider initialSession={{ authenticated: true, role, id }}>
    <OwnerDraftEditor noteId="memo" onSaved={onSaved} onClose={onClose} onSavedForSource={onSavedForSource}/>
  </AuthProvider>)
  return { onSaved, onClose }
}

beforeEach(() => {
  vi.spyOn(api, 'getNoteLinkCapabilities').mockResolvedValue({transferLinksEnabled:false})
  vi.spyOn(api, 'getNote').mockResolvedValue(note())
  vi.spyOn(api, 'getNoteTypeFields').mockResolvedValue(fields)
  vi.spyOn(api, 'editOwnerDraft').mockResolvedValue({ id: 'memo', status: 'DRAFT', updatedAt: '2026-11-24T11:00:00', message: 'saved' })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('owner correction editor', () => {
  it('opens counterpart source only after successful temporary save, without submitting for review', async () => {
    const openSource = vi.fn()
    vi.mocked(api.getNote).mockResolvedValue({...note('RETURNED_FOR_CORRECTION'),isLoot:false,relatedNoteIds:[]})
    const callbacks = renderEditor('DATA_ENTRY','owner',openSource)
    await screen.findByRole('heading', {name:'تعديل مذكرة التدقيق (123)'})
    fireEvent.change(screen.getByLabelText('ملاحظات المذكرة'), {target:{value:'تصحيح محفوظ'}})
    fireEvent.click(screen.getByRole('button',{name:'حفظ مؤقت وتحديد المقابل'}))
    await waitFor(()=>expect(openSource).toHaveBeenCalledWith('memo','123'))
    expect(api.editOwnerDraft).toHaveBeenCalledWith('memo',expect.objectContaining({saveAsDraft:true,notes:'تصحيح محفوظ'}))
    expect(callbacks.onSaved).toHaveBeenCalledTimes(1)
    expect(callbacks.onClose).toHaveBeenCalledTimes(1)
  })
  it('does not navigate to source when temporary saving fails', async () => {
    const openSource = vi.fn()
    vi.mocked(api.getNote).mockResolvedValue({...note(),isLoot:false,relatedNoteIds:[]})
    vi.mocked(api.editOwnerDraft).mockRejectedValueOnce(new Error('تعذر الحفظ'))
    const callbacks = renderEditor('DATA_ENTRY','owner',openSource)
    fireEvent.click(await screen.findByRole('button',{name:'حفظ مؤقت وتحديد المقابل'}))
    await screen.findByText(/تعذر الحفظ/)
    expect(openSource).not.toHaveBeenCalled()
    expect(callbacks.onClose).not.toHaveBeenCalled()
  })

  it('preserves exact revision and comments, does not assume missing indicators are correct', async () => {
    const callbacks = renderEditor()
    await screen.findByRole('heading', { name: 'تعديل مذكرة التدقيق (123)' })
    expect(screen.getByLabelText(/العدد \*/)).toHaveValue('0')
    fireEvent.change(screen.getByLabelText(/الوزن \*/), { target: { value: '1' } })
    expect(screen.getByLabelText('ملاحظة البند — الوزن')).toHaveValue('ملاحظة البند السابقة')
    fireEvent.click(screen.getByRole('button', { name: 'حفظ كمسودة' }))
    await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(api.editOwnerDraft).toHaveBeenCalledWith('memo', {
      expectedUpdatedAt: '2026-11-24T10:20:30.123456', notes: 'نص المذكرة',
      saveAsDraft: true, markAllIndicatorsCorrect: false,
      fieldValues: [
        { fieldId: 'f1', value: 'Correct', inactiveReason: 'ملاحظة البند السابقة' },
        { fieldId: 'f2', value: 'Unreviewed', inactiveReason: null },
      ],
    })
    expect(callbacks.onClose).toHaveBeenCalledTimes(1)
  })
  it('submits the selected correction files in order after removing a staged file', async () => {
    vi.mocked(api.getNote).mockResolvedValue(note('RETURNED_FOR_CORRECTION'))
    renderEditor()
    await screen.findByText('يرجى تصحيح الوزن')
    const first = new File(['first'], 'first.pdf', { type: 'application/pdf' })
    const removed = new File(['removed'], 'removed.pdf', { type: 'application/pdf' })
    const last = new File(['last'], 'last.pdf', { type: 'application/pdf' })
    const input = screen.getByLabelText('إضافة مرفقات للتصحيح')
    fireEvent.change(input, { target: { files: [first, removed] } })
    fireEvent.change(input, { target: { files: [last] } })
    fireEvent.click(screen.getAllByRole('button', { name: 'إلغاء المرفق' })[1])
    expect(screen.queryByText('removed.pdf')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التصحيحات مؤقتاً' }))
    await waitFor(() => expect(api.editOwnerDraft).toHaveBeenCalledWith('memo',
      expect.objectContaining({ saveAsDraft: true }), [first, last]))
  })
  it('preserves the complete original set and saves transfer link changes with correction', async () => {
    const original={...note('RETURNED_FOR_CORRECTION'),isLoot:false}
    vi.mocked(api.getNote).mockResolvedValue(original)
    vi.mocked(api.getNoteLinkCapabilities).mockResolvedValue({transferLinksEnabled:true})
    vi.spyOn(api,'getNoteLinkSnapshot').mockResolvedValue({
      updatedAt:original.updatedAt,sourceTypeCode:'ENTRY',canChange:false,linked:[],candidates:[],
    })
    vi.spyOn(api,'getFactories').mockResolvedValue([])
    vi.spyOn(api,'getCreateLinkCandidatePage').mockResolvedValue({items:[{
      noteId:'transfer',noteNumber:'81002',companyName:'شركة',noteTypeName:'مناقلة',
      arrivalAt:'2026-11-24',status:'COMPLETE',isLinked:false,isInvoice:false,
    }],page:1,pageSize:10,hasMore:false})
    renderEditor()
    fireEvent.click(await screen.findByRole('button',{name:'تعديل روابط المذكرة'}))
    await screen.findByText('رابط محفوظ existing')
    fireEvent.click(screen.getByRole('button',{name:'اختيار المذكرات المقابلة'}))
    fireEvent.click(await screen.findByRole('checkbox',{name:'اختيار مذكرة 81002'}))
    expect(api.editOwnerDraft).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button',{name:'تأكيد الاختيار (1)'}))
    fireEvent.click(screen.getByRole('button',{name:'حفظ التصحيحات مؤقتاً'}))
    await waitFor(()=>expect(api.editOwnerDraft).toHaveBeenCalledWith('memo',expect.objectContaining({
      expectedRelatedNoteIds:['existing-link'],relatedNoteIds:['existing-link','transfer'],saveAsDraft:true,
    })))
  })

  it('shows the saved return reason and permits resubmission', async () => {
    vi.mocked(api.getNote).mockResolvedValue(note('RETURNED_FOR_CORRECTION'))
    renderEditor()
    await screen.findByText('يرجى تصحيح الوزن')
    expect(screen.getByRole('button', { name: 'حفظ التصحيحات مؤقتاً' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'حفظ كمسودة' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/الوزن \*/), { target: { value: '1' } })
    fireEvent.change(screen.getByLabelText(/العدد \*/), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: 'إرسال للمراجعة' }))
    await waitFor(() => expect(api.editOwnerDraft).toHaveBeenCalledWith('memo', expect.objectContaining({ saveAsDraft: false })))
  })
  it('saves returned correction progress and displays the same reason after reopening', async () => {
    const original = note('RETURNED_FOR_CORRECTION')
    vi.mocked(api.getNote).mockResolvedValue(original)
    vi.mocked(api.editOwnerDraft).mockResolvedValue({
      id: 'memo', status: 'RETURNED_FOR_CORRECTION', updatedAt: '2026-11-24T11:00:00', message: 'saved',
    })
    const callbacks = renderEditor()
    await screen.findByText('يرجى تصحيح الوزن')
    fireEvent.change(screen.getByLabelText(/الوزن \*/), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التصحيحات مؤقتاً' }))
    await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(api.editOwnerDraft).toHaveBeenCalledWith('memo', expect.objectContaining({ saveAsDraft: true }))
    cleanup()
    vi.mocked(api.getNote).mockResolvedValue({ ...original, updatedAt: '2026-11-24T11:00:00' })
    renderEditor()
    expect(await screen.findByText('يرجى تصحيح الوزن')).toBeVisible()
  })
  it('shows current reviewer guidance after temporary save without mixing older cycles or entry comments', async () => {
    const original = { ...note('RETURNED_FOR_CORRECTION'), reviewHistory: [
      { action: 'SAVE_DRAFT', createdAt: '2026-11-24T11:00:00' },
      { action: 'RETURN_FOR_CORRECTION', reason: 'يرجى تصحيح الوزن', createdAt: '2026-11-24T10:30:00',
        fieldCorrections: [
          { fieldId: 'f1', fieldName: 'الوزن', remark: 'ملاحظة المدقق الحالية' },
          { fieldId: 'removed', fieldName: 'بند تاريخي', remark: 'ملاحظة بند غير متاح' },
        ] },
      { action: 'RETURN_FOR_CORRECTION', createdAt: '2026-11-23T10:00:00',
        fieldCorrections: [{ fieldId: 'f2', fieldName: 'العدد', remark: 'ملاحظة دورة سابقة' }] },
    ] }
    vi.mocked(api.getNote).mockResolvedValue(original)
    renderEditor()
    expect(await screen.findByText('ملاحظة المدقق الحالية')).toBeVisible()
    expect(screen.getByText('ملاحظة بند غير متاح')).toBeVisible()
    expect(screen.queryByText('ملاحظة دورة سابقة')).not.toBeInTheDocument()
    expect(screen.getByLabelText('ملاحظة البند — الوزن')).toHaveValue('ملاحظة البند السابقة')
    fireEvent.change(screen.getByLabelText(/الوزن \*/), { target: { value: '1' } })
    expect(screen.getByText('ملاحظة المدقق الحالية')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التصحيحات مؤقتاً' }))
    await waitFor(() => expect(api.editOwnerDraft).toHaveBeenCalledWith('memo',
      expect.objectContaining({ saveAsDraft: true, fieldValues: [
        { fieldId: 'f1', value: 'Correct', inactiveReason: 'ملاحظة البند السابقة' },
        { fieldId: 'f2', value: 'Unreviewed', inactiveReason: null },
      ] })))
    cleanup()
    renderEditor()
    expect(await screen.findByText('ملاحظة المدقق الحالية')).toBeVisible()
  })
  it('does not revive prior corrections when the latest return has only a general reason', async () => {
    vi.mocked(api.getNote).mockResolvedValue({ ...note('RETURNED_FOR_CORRECTION'), reviewHistory: [
      { action: 'RETURN_FOR_CORRECTION', createdAt: '2026-11-24T11:00:00', fieldCorrections: [] },
      { action: 'RETURN_FOR_CORRECTION', createdAt: '2026-11-23T11:00:00',
        fieldCorrections: [{ fieldId: 'f1', fieldName: 'الوزن', remark: 'ملاحظة قديمة' }] },
    ] })
    renderEditor()
    await screen.findByText('يرجى تصحيح الوزن')
    expect(screen.queryByText('ملاحظة قديمة')).not.toBeInTheDocument()
    expect(screen.queryByText('مطلوب التصحيح — ملاحظة المدقق')).not.toBeInTheDocument()
  })
  it('submits changed number and dates with an unchanged catalog snapshot', async () => {
    const original = { ...note(), factoryId: 'factory', productionLineId: 'line', writingDate: '2026-11-20' }
    vi.mocked(api.getNote).mockResolvedValue(original)
    const callbacks = renderEditor()
    await screen.findByRole('heading', { name: 'تعديل مذكرة التدقيق (123)' })
    fireEvent.change(screen.getByLabelText('رقم المذكرة', { exact: true }), { target: { value: '٨١٢٣' } })
    fireEvent.change(screen.getByLabelText('تاريخ التحرير', { exact: true }), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('تاريخ الورود', { exact: true }), { target: { value: '2026-11-25' } })
    fireEvent.click(screen.getByRole('button', { name: 'حفظ كمسودة' }))
    await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(api.editOwnerDraft).toHaveBeenCalledWith('memo', expect.objectContaining({
      expectedUpdatedAt: original.updatedAt,
      metadata: {
        noteNumber: '٨١٢٣', companyId: 'company', noteTypeId: 'entry',
        factoryId: 'factory', productionLineId: 'line', writingDate: null, arrivalAt: '2026-11-25',
      },
    }))
    expect(vi.mocked(api.editOwnerDraft).mock.calls[0][1]).not.toHaveProperty('relatedNoteIds')
    expect(vi.mocked(api.editOwnerDraft).mock.calls[0][1]).not.toHaveProperty('attachmentFileName')
  })
  it('blocks an invalid date locally but allows correction without reloading', async () => {
    const callbacks = renderEditor()
    await screen.findByRole('heading', { name: 'تعديل مذكرة التدقيق (123)' })
    const writing = screen.getByLabelText('تاريخ التحرير', { exact: true })
    fireEvent.change(writing, { target: { value: '2026-11-25' } })
    fireEvent.click(screen.getByRole('button', { name: 'حفظ كمسودة' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('تاريخ التحرير لا يمكن أن يكون بعد تاريخ الورود')
    expect(api.editOwnerDraft).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'حفظ كمسودة' })).toBeEnabled()
    fireEvent.change(writing, { target: { value: '2026-11-20' } })
    fireEvent.click(screen.getByRole('button', { name: 'حفظ كمسودة' }))
    await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
  })
  function mockFacilities() {
    vi.spyOn(api, 'getCompanies').mockResolvedValue([
      { id: 'company', name: 'الشركة الأولى', isActive: true },
      { id: 'other', name: 'الشركة الثانية', isActive: true },
      { id: 'inactive', name: 'شركة غير فعالة', isActive: false },
    ])
    vi.spyOn(api, 'getFactories').mockResolvedValue([
      { id: 'factory1', name: 'المعمل الأول', companyId: 'company', isActive: true },
      { id: 'factory2', name: 'المعمل الثاني', companyId: 'other', isActive: true },
    ])
    vi.spyOn(api, 'getProductionLines').mockResolvedValue([
      { id: 'line1', name: 'الخط الأول', factoryId: 'factory1', factoryName: 'المعمل الأول', isActive: true },
      { id: 'line2', name: 'الخط الثاني', factoryId: 'factory2', factoryName: 'المعمل الثاني', isActive: true },
    ])
  }
  it('scopes company, factory and line selections and preserves note type and remarks', async () => {
    mockFacilities()
    vi.mocked(api.getNote).mockResolvedValue({ ...note(), relatedNoteIds: [],
      factoryId: 'factory1', productionLineId: 'line1' })
    const callbacks = renderEditor()
    await screen.findByRole('heading', { name: 'تعديل مذكرة التدقيق (123)' })
    fireEvent.click(screen.getByRole('button', { name: 'تغيير الشركة والمعمل والخط' }))
    const company = await screen.findByLabelText('الشركة الجديدة')
    expect(screen.queryByRole('option', { name: 'شركة غير فعالة' })).not.toBeInTheDocument()
    fireEvent.change(company, { target: { value: 'other' } })
    expect(screen.getByLabelText('المعمل الجديد')).toHaveValue('')
    expect(screen.getByLabelText('خط الإنتاج الجديد')).toHaveValue('')
    expect(screen.queryByRole('option', { name: 'المعمل الأول' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('المعمل الجديد'), { target: { value: 'factory2' } })
    expect(screen.queryByRole('option', { name: 'الخط الأول' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('خط الإنتاج الجديد'), { target: { value: 'line2' } })
    fireEvent.click(screen.getByRole('button', { name: 'حفظ كمسودة' }))
    await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(api.editOwnerDraft).toHaveBeenCalledWith('memo', expect.objectContaining({
      metadata: expect.objectContaining({ companyId: 'other', factoryId: 'factory2',
        productionLineId: 'line2', noteTypeId: 'entry', changeFacility: true }),
      fieldValues: expect.arrayContaining([expect.objectContaining({
        fieldId: 'f1', inactiveReason: 'ملاحظة البند السابقة',
      })]),
    }))
  })
  it('blocks linked company changes and permits cancelling failed facility lookup', async () => {
    mockFacilities()
    vi.mocked(api.getCompanies).mockRejectedValueOnce(new Error('unavailable'))
    renderEditor()
    await screen.findByRole('heading', { name: 'تعديل مذكرة التدقيق (123)' })
    fireEvent.click(screen.getByRole('button', { name: 'تغيير الشركة والمعمل والخط' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذر تحميل بيانات المنشأة')
    expect(screen.getByRole('button', { name: 'حفظ كمسودة' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'إعادة تحميل المنشآت' }))
    expect(await screen.findByLabelText('الشركة الجديدة')).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء تغيير المنشأة' }))
    expect(screen.getByRole('button', { name: 'حفظ كمسودة' })).toBeEnabled()
    expect(api.editOwnerDraft).not.toHaveBeenCalled()
  })
  it('changes a compatible draft type while preserving comments and leaving new fields unreviewed', async () => {
    const original = { ...note(), isLoot: false, relatedNoteIds: [] }
    vi.mocked(api.getNote).mockResolvedValue(original)
    vi.mocked(api.getNoteTypeFields).mockImplementation(async id => id === 'entry' ? fields : [
      { ...fields[0], noteTypeId: 'other' },
      { ...fields[1], id: 'map-3', fieldId: 'f3', noteTypeId: 'other', fieldNameAr: 'بند جديد' },
    ])
    vi.spyOn(api, 'getNoteTypes').mockResolvedValue([
      { id: 'entry', code: 'ENTRY', nameAr: 'إدخال', isActive: true },
      { id: 'other', code: 'OTHER', nameAr: 'نوع جديد', isActive: true },
    ])
    const callbacks = renderEditor()
    await screen.findByRole('heading', { name: 'تعديل مذكرة التدقيق (123)' })
    fireEvent.click(screen.getByRole('button', { name: 'تغيير نوع المذكرة' }))
    fireEvent.change(await screen.findByLabelText('نوع المذكرة الجديد'), { target: { value: 'other' } })
    expect(await screen.findByLabelText(/بند جديد \*/)).toHaveValue('0')
    expect(screen.getByLabelText('ملاحظة البند — الوزن')).toHaveValue('ملاحظة البند السابقة')
    expect(screen.getByRole('button', { name: 'تغيير الشركة والمعمل والخط' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'حفظ كمسودة' }))
    await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(api.editOwnerDraft).toHaveBeenCalledWith('memo', expect.objectContaining({
      metadata: expect.objectContaining({ noteTypeId: 'other', companyId: 'company', changeType: true }),
      fieldValues: [
        { fieldId: 'f1', value: 'Incorrect', inactiveReason: 'ملاحظة البند السابقة' },
        { fieldId: 'f3', value: 'Unreviewed', inactiveReason: null },
      ],
    }))
  })
  it('keeps the original type and data when a new type omits a stored field', async () => {
    vi.mocked(api.getNote).mockResolvedValue({ ...note(), isLoot: false, relatedNoteIds: [] })
    vi.mocked(api.getNoteTypeFields).mockImplementation(async id => id === 'entry' ? fields : [])
    vi.spyOn(api, 'getNoteTypes').mockResolvedValue([
      { id: 'entry', code: 'ENTRY', nameAr: 'إدخال', isActive: true },
      { id: 'other', code: 'OTHER', nameAr: 'نوع مختلف', isActive: true },
    ])
    renderEditor()
    await screen.findByRole('heading', { name: 'تعديل مذكرة التدقيق (123)' })
    fireEvent.click(screen.getByRole('button', { name: 'تغيير نوع المذكرة' }))
    const select = await screen.findByLabelText('نوع المذكرة الجديد')
    fireEvent.change(select, { target: { value: 'other' } })
    expect(await screen.findByRole('alert')).toHaveTextContent('لا يمكن تغيير النوع دون فقد')
    expect(select).toHaveValue('entry')
    expect(screen.getByLabelText('ملاحظة البند — الوزن')).toHaveValue('ملاحظة البند السابقة')
    expect(api.editOwnerDraft).not.toHaveBeenCalled()
  })
  it('blocks edits to another owner and denies approved status', async () => {
    renderEditor('DATA_ENTRY', 'other-owner')
    expect(await screen.findByRole('alert')).toHaveTextContent('لا تملك صلاحية')
    expect(api.getNoteTypeFields).not.toHaveBeenCalled()
    expect(api.editOwnerDraft).not.toHaveBeenCalled()
    expect(canEditOwnDraft('DATA_ENTRY', 'owner', note('APPROVED'))).toBe(false)
    expect(canEditOwnDraft('ADMIN', 'owner', note())).toBe(false)
  })
  it('blocks save after a conflicting revision until explicit reload', async () => {
    vi.mocked(api.editOwnerDraft).mockRejectedValueOnce(new ApiRequestError('تغيرت المذكرة', 409, null, null))
    renderEditor()
    await screen.findByRole('heading', { name: 'تعديل مذكرة التدقيق (123)' })
    fireEvent.click(screen.getByRole('button', { name: 'حفظ كمسودة' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('تحقق من النسخة المحفوظة')
    expect(screen.getByRole('button', { name: 'حفظ كمسودة' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'إعادة تحميل المذكرة' })).toBeEnabled()
  })
  it('does not expose a save action if current fields cannot be loaded', async () => {
    vi.mocked(api.getNoteTypeFields).mockRejectedValueOnce(new Error('تعذر تحميل البنود'))
    renderEditor()
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذر تحميل البنود')
    expect(screen.queryByRole('button', { name: 'حفظ كمسودة' })).not.toBeInTheDocument()
  })
  it('blocks the editor when active definitions belong to a different memo type', async () => {
    vi.mocked(api.getNoteTypeFields).mockResolvedValue(fields.map(field => ({ ...field, noteTypeId: 'other' })))
    renderEditor()
    expect(await screen.findByRole('alert')).toHaveTextContent('تغيرت تعريفات')
    expect(screen.queryByRole('button', { name: 'حفظ كمسودة' })).not.toBeInTheDocument()
    expect(api.editOwnerDraft).not.toHaveBeenCalled()
  })
  it('rejects duplicate stored values rather than discarding one of their remarks', () => {
    const original = note()
    expect(() => initialDraftFields({
      ...original, fieldValues: [...original.fieldValues, {
        ...original.fieldValues[0], id: 'duplicate-value', inactiveReason: 'different remark',
      }],
    }, fields)).toThrow('تغيرت تعريفات')
  })
  it('rejects obsolete values and timezone-bearing revisions before write', () => {
    expect(() => initialDraftFields(note(), [fields[1]])).toThrow('تغيرت تعريفات')
    expect(() => ownerDraftBody({ ...note(), updatedAt: '2026-11-24T10:20:30Z' }, {}, null, true)).toThrow('نسخة المذكرة')
    expect(ownerDraftBody(note('RETURNED_FOR_CORRECTION'), {}, null, true).saveAsDraft).toBe(true)
  })
})
