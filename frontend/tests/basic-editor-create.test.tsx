import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoEditorModal } from '../src/pages/memos/MemoEditorModal'
import { api, ApiRequestError } from '../src/services/api'

const field = { id: 'mapping', fieldId: 'indicator', noteTypeId: 'entry', fieldCode: 'TEST',
  fieldNameAr: 'بند تجريبي', sortOrder: 1, isActive: true, isRequired: true }

beforeEach(() => {
  vi.stubEnv('VITE_MEMO_BACKEND', 'spring')
  vi.spyOn(api, 'getNoteLinkCapabilities').mockResolvedValue({transferLinksEnabled:false})
  vi.spyOn(api, 'getCompanies').mockResolvedValue([{ id: 'company', name: 'شركة تجريبية', isActive: true }])
  vi.spyOn(api, 'getNoteTypes').mockResolvedValue([{ id: 'entry', code: 'ENTRY', nameAr: 'إدخال تجريبي', isActive: true }])
  vi.spyOn(api, 'getFactories').mockResolvedValue([])
  vi.spyOn(api, 'getProductionLines').mockResolvedValue([])
  vi.spyOn(api, 'getNoteTypeFields').mockResolvedValue([field])
  vi.spyOn(api, 'getAvailableLinkCandidates').mockResolvedValue([])
  vi.spyOn(api, 'getCreateLinkCandidatePage').mockImplementation(async (_company,_type,_filters,page,pageSize)=>({items:[],page,pageSize,hasMore:false}))
  vi.spyOn(api, 'checkDuplicates').mockResolvedValue([])
  vi.spyOn(api, 'saveNote')
  vi.spyOn(api, 'createBasicNote').mockImplementation(async command => ({ id: command.noteId, message: 'saved' }))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

async function openEditor(withAttachment = true) {
  const onSaved = vi.fn(), onClose = vi.fn()
  const { container } = render(<MemoEditorModal isOpen onSaved={onSaved} onClose={onClose} />)
  const company = await screen.findByRole('option', { name: 'شركة تجريبية' })
  const type = await screen.findByRole('option', { name: 'إدخال تجريبي' })
  fireEvent.change(company.closest('select')!, { target: { value: 'company' } })
  fireEvent.change(type.closest('select')!, { target: { value: 'entry' } })
  fireEvent.change(screen.getByPlaceholderText('أرقام فقط مثال: 1234 أو ٥٦٧٨'), { target: { value: '12345' } })
  if (withAttachment) fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File(['%PDF-1.4'], 'scan.pdf')] } })
  return { onSaved, onClose }
}
const draftButton = () => screen.getByRole('button', { name: 'حفظ كمسودة' })

describe('basic Spring editor creation', () => {
  it('chooses an active alternative counterpart and sends identity plus revision in the same create', async () => {
    const lookup = vi.spyOn(api, 'getCounterpartTypes').mockResolvedValue([
      { id: 'water', nameAr: 'مياه', isActive: true, revision: 3 },
    ])
    await openEditor()
    await screen.findByText('بند تجريبي')
    fireEvent.click(screen.getByRole('button', { name: 'اختيار نوع مقابل بديل' }))
    await screen.findByRole('option', { name: 'مياه' })
    expect(lookup).toHaveBeenCalledWith(false, expect.any(AbortSignal))
    fireEvent.click(draftButton())
    await screen.findByText('اختر نوع المقابل البديل أو ألغِ هذا الاختيار قبل الحفظ.')
    expect(api.createBasicNote).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('نوع المقابل البديل'), { target: { value: 'water' } })
    expect(screen.getByRole('button', { name: 'اختيار المذكرات المقابلة', exact: true })).toBeDisabled()
    fireEvent.click(draftButton())
    await waitFor(() => expect(api.createBasicNote).toHaveBeenCalledWith(expect.objectContaining({
      alternativeCounterpart: { id: 'water', revision: 3 }, relatedNoteIds: [],
    }), [expect.any(File)]))
  })

  it('does not silently drop a requested alternative if the lookup fails', async () => {
    vi.spyOn(api, 'getCounterpartTypes').mockRejectedValueOnce(new Error('تعذر تحميل المقابل'))
    await openEditor()
    await screen.findByText('بند تجريبي')
    fireEvent.click(screen.getByRole('button', { name: 'اختيار نوع مقابل بديل' }))
    await screen.findByText('تعذر تحميل المقابل')
    fireEvent.click(draftButton())
    await screen.findByText('اختر نوع المقابل البديل أو ألغِ هذا الاختيار قبل الحفظ.')
    expect(api.createBasicNote).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء اختيار المقابل البديل' }))
    fireEvent.click(draftButton())
    await waitFor(() => expect(api.createBasicNote).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.createBasicNote).mock.calls[0][0]).not.toHaveProperty('alternativeCounterpart')
  })

  it('keeps the save bar outside the scrolling form and surfaces validation beside it', async () => {
    await openEditor(false)
    await screen.findByText('بند تجريبي')
    const bar=screen.getByRole('group',{name:'إجراءات حفظ المذكرة'})
    const form=screen.getByRole('group',{name:'بيانات المذكرة'})
    expect(bar.closest('.memo-modal-footer')).not.toBeNull()
    expect(form).not.toContainElement(draftButton())
    expect(bar).toContainElement(draftButton())
    fireEvent.click(draftButton())
    const error=await screen.findByRole('alert',{name:'خطأ الحفظ'})
    expect(error).toHaveTextContent('يجب إرفاق صورة أو ملف PDF')
    expect(bar.parentElement).toContainElement(error)
    expect(api.createBasicNote).not.toHaveBeenCalled()
  })
  it('blocks a draft without any attachment', async () => {
    await openEditor(false)
    await screen.findByText('بند تجريبي')
    fireEvent.click(draftButton())
    await screen.findByText(/يجب إرفاق صورة أو ملف PDF/)
    expect(api.createBasicNote).not.toHaveBeenCalled()
  })
  it('saves a real indicator comment via the restricted route, not the legacy method', async () => {
    const callbacks = await openEditor()
    await screen.findByText('بند تجريبي')
    fireEvent.click(screen.getByRole('button', { name: 'غير صحيح', exact: true }))
    fireEvent.change(screen.getByPlaceholderText('أدخل سبب عدم الصلاحية أو الملاحظة (اختياري)...'), { target: { value: 'خلل في الوزن' } })
    fireEvent.click(draftButton())
    await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(api.createBasicNote).toHaveBeenCalledWith(expect.objectContaining({
      candidate: expect.objectContaining({ noteNumber: '12345', saveAsDraft: true,
        fieldValues: [{ fieldId: 'indicator', value: 'Incorrect', inactiveReason: 'خلل في الوزن' }] }),
    }), [expect.any(File)])
    expect(api.saveNote).not.toHaveBeenCalled()
    expect(api.getAvailableLinkCandidates).not.toHaveBeenCalled()
    expect(callbacks.onClose).toHaveBeenCalledTimes(1)
  })

  it('does not save when field definitions fail, and allows a successful retry', async () => {
    vi.mocked(api.getNoteTypeFields).mockRejectedValueOnce(new Error('unavailable'))
    await openEditor()
    await screen.findByText(/تعذر تحميل بنود الفحص/)
    expect(draftButton()).toBeDisabled()
    fireEvent.click(draftButton())
    expect(api.createBasicNote).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'إعادة تحميل البنود' }))
    await screen.findByText('بند تجريبي')
    expect(draftButton()).toBeEnabled()
  })

  it.each([
    ['أعادت الشركة إرسال المذكرة نفسها', 'COMPANY_RESEND'],
    ['محاولة إدخال مكرر من قِبل مدخل البيانات', 'DATA_ENTRY_DUPLICATE_ATTEMPT'],
  ] as const)('records %s without creating a memo', async (label, classification) => {
    vi.mocked(api.checkDuplicates).mockResolvedValue([{
      noteId: 'existing', noteNumber: '12345', companyId: 'company', companyName: 'شركة تجريبية',
      noteTypeId: 'entry', noteTypeName: 'إدخال تجريبي', arrivalAt: '2026-11-24',
      createdAt: '2026-11-24T10:00:00',
    }])
    const record = vi.spyOn(api, 'recordDuplicateDecision').mockResolvedValue({ noteSaved: false, message: 'تم تسجيل القرار' })
    vi.spyOn(window, 'alert').mockImplementation(() => {})
    const callbacks = await openEditor()
    await screen.findByText(/اختر مقارنة المذكرات لتسجيل قرار التكرار/)
    fireEvent.click(screen.getByRole('button', { name: /مقارنة المذكرات المتطابقة/ }))
    fireEvent.click(screen.getByText(label, { exact: true }))
    fireEvent.click(screen.getByRole('button', { name: 'اعتماد القرار المختار' }))
    await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ classification, matchedNoteId: 'existing', noteNumber: '12345' }))
    expect(api.createBasicNote).not.toHaveBeenCalled()
    expect(api.saveNote).not.toHaveBeenCalled()
    expect(callbacks.onClose).toHaveBeenCalledTimes(1)
  })

  async function chooseCompanyDuplicate() {
    vi.mocked(api.checkDuplicates).mockResolvedValue([{
      noteId: 'existing', noteNumber: '12345', companyId: 'company', companyName: 'شركة تجريبية',
      noteTypeId: 'entry', noteTypeName: 'إدخال تجريبي', arrivalAt: '2026-11-24',
      createdAt: '2026-11-24T10:00:00',
    }])
    const callbacks = await openEditor()
    await screen.findByText(/اختر مقارنة المذكرات لتسجيل قرار التكرار/)
    fireEvent.click(screen.getByRole('button', { name: /مقارنة المذكرات المتطابقة/ }))
    fireEvent.click(screen.getByText('مذكرتان مختلفتان برقم واحد (خطأ تكرار من الشركة)', { exact: true }))
    fireEvent.click(screen.getByRole('button', { name: 'اعتماد القرار المختار' }))
    await screen.findByText(/تم اختيار حفظ مذكرة مستقلة/)
    return callbacks
  }

  const candidate = (id:string,number:string,noteTypeName='إخراج') => ({
    noteId:id,noteNumber:number,companyName:'شركة تجريبية',noteTypeName,arrivalAt:'2026-11-24',
    status:'COMPLETE' as const,isLinked:false,isInvoice:false,
  })
  const openPicker=()=>fireEvent.click(screen.getByRole('button',{name:'اختيار المذكرات المقابلة'}))
  const confirm=(count:number)=>fireEvent.click(screen.getByRole('button',{name:'تأكيد الاختيار ('+count+')'}))

  it('lists eligible counterparts without a number and stages before saving', async () => {
    vi.mocked(api.getCreateLinkCandidatePage).mockResolvedValue({items:[candidate('exit-initial','81003')],page:1,pageSize:10,hasMore:false})
    const callbacks=await openEditor()
    await screen.findByText('بند تجريبي')
    fireEvent.click(screen.getByRole('button',{name:'غير صحيح',exact:true}))
    fireEvent.change(screen.getByPlaceholderText('أدخل سبب عدم الصلاحية أو الملاحظة (اختياري)...'),{target:{value:'ملاحظة محفوظة أثناء الربط'}})
    openPicker()
    const workspace=screen.getByRole('region',{name:'اختيار المذكرات المقابلة',exact:true})
    expect(screen.getByRole('dialog',{name:'إدخال مذكرة تدقيق جديدة'})).toContainElement(workspace)
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.getByRole('textbox',{name:'البحث عن مذكرة مقابلة'})).toHaveFocus()
    expect(screen.queryByRole('button',{name:'حفظ كمسودة'})).not.toBeInTheDocument()
    fireEvent.click(await screen.findByRole('checkbox',{name:'اختيار مذكرة 81003'}))
    expect(api.getCreateLinkCandidatePage).toHaveBeenCalledWith('company','entry',expect.objectContaining({noteNumberSearch:''}),1,10,expect.any(AbortSignal))
    expect(api.createBasicNote).not.toHaveBeenCalled()
    confirm(1)
    expect(screen.getByPlaceholderText('أرقام فقط مثال: 1234 أو ٥٦٧٨')).toHaveValue('12345')
    fireEvent.click(draftButton())
    await waitFor(()=>expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(api.createBasicNote).toHaveBeenCalledWith(expect.objectContaining({relatedNoteIds:['exit-initial'],candidate:expect.objectContaining({fieldValues:[{fieldId:'indicator',value:'Incorrect',inactiveReason:'ملاحظة محفوظة أثناء الربط'}]})}), [expect.any(File)])
  })

  it('retains selections across server pages and searches, and saves both atomically',async()=>{
    vi.mocked(api.getCreateLinkCandidatePage).mockImplementation(async(_company,_type,filters,page,pageSize)=>({
      items:filters.noteNumberSearch==='81002'||page===2?[candidate('exit-two','81002')]:[candidate('exit-one','81001')],
      page,pageSize,hasMore:page===1&&!filters.noteNumberSearch,
    }))
    const callbacks=await openEditor()
    openPicker()
    fireEvent.click(await screen.findByRole('checkbox',{name:'اختيار مذكرة 81001'}))
    fireEvent.click(screen.getByRole('button',{name:'التالي',exact:true}))
    fireEvent.click(await screen.findByRole('checkbox',{name:'اختيار مذكرة 81002'}))
    fireEvent.change(screen.getByRole('textbox',{name:'البحث عن مذكرة مقابلة'}),{target:{value:'81002'}})
    expect(await screen.findByRole('checkbox',{name:'اختيار مذكرة 81002'})).toBeChecked()
    expect(screen.getByRole('button',{name:'إزالة مذكرة 81001'})).toBeVisible()
    confirm(2)
    fireEvent.click(draftButton())
    await waitFor(()=>expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(api.createBasicNote).toHaveBeenCalledWith(expect.objectContaining({relatedNoteIds:['exit-one','exit-two']}), [expect.any(File)])
  })

  it('selects exit and transfer together when capability enabled; Escape cancels only picker',async()=>{
    vi.mocked(api.getNoteLinkCapabilities).mockResolvedValue({transferLinksEnabled:true})
    vi.mocked(api.getCreateLinkCandidatePage).mockResolvedValue({items:[candidate('exit-one','81001'),candidate('transfer-one','81002','مناقلة')],page:1,pageSize:10,hasMore:false})
    const callbacks=await openEditor()
    await screen.findByText('ربط مذكرة الإدخال بمذكرات الإخراج أو المناقلة لنفس الشركة')
    openPicker()
    fireEvent.click(await screen.findByRole('checkbox',{name:'اختيار مذكرة 81001'}))
    fireEvent.keyDown(window,{key:'Escape'})
    expect(callbacks.onClose).not.toHaveBeenCalled()
    expect(screen.queryByRole('region',{name:'اختيار المذكرات المقابلة',exact:true})).not.toBeInTheDocument()
    expect(screen.getByRole('button',{name:'اختيار المذكرات المقابلة'})).toHaveFocus()
    openPicker()
    const first=await screen.findByRole('checkbox',{name:'اختيار مذكرة 81001'})
    expect(first).not.toBeChecked()
    fireEvent.click(first)
    fireEvent.click(screen.getByRole('checkbox',{name:'اختيار مذكرة 81002'}))
    confirm(2)
    fireEvent.click(draftButton())
    await waitFor(()=>expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(api.createBasicNote).toHaveBeenCalledWith(expect.objectContaining({relatedNoteIds:['exit-one','transfer-one']}), [expect.any(File)])
  })

  it('shows denied detail preview without requesting attachments or links',async()=>{
    vi.mocked(api.getCreateLinkCandidatePage).mockResolvedValue({items:[candidate('other','81004')],page:1,pageSize:10,hasMore:false})
    vi.spyOn(api,'getNote').mockRejectedValue(new ApiRequestError('forbidden',403,null,null))
    const attachments=vi.spyOn(api,'getNoteAttachments')
    const links=vi.spyOn(api,'getNoteLinkSnapshot')
    await openEditor()
    openPicker()
    fireEvent.click(await screen.findByRole('button',{name:'معاينة مذكرة 81004'}))
    await screen.findByText(/لا تملك صلاحية قراءة التفاصيل/)
    expect(attachments).not.toHaveBeenCalled()
    expect(links).not.toHaveBeenCalled()
    expect(api.createBasicNote).not.toHaveBeenCalled()
    expect(screen.getByRole('region',{name:'اختيار المذكرات المقابلة',exact:true})).toContainElement(screen.getByRole('region',{name:'معاينة المذكرة المقابلة رقم 81004',exact:true}))
    fireEvent.click(screen.getByRole('checkbox',{name:'اختيار مذكرة 81004'}))
    fireEvent.click(screen.getByRole('button',{name:'مقارنة المرفقين',exact:true}))
    const local=screen.getByRole('region',{name:'مرفق المذكرة الأساسية للمقارنة'})
    expect(local).toBeVisible()
    expect(screen.getByLabelText('المرفق الأساسي')).toHaveValue('0')
    expect(screen.getByRole('option',{name:'1. scan.pdf'})).toBeInTheDocument()
    expect(screen.queryByRole('checkbox',{name:'اختيار مذكرة 81004'})).not.toBeInTheDocument()
    expect(attachments).not.toHaveBeenCalled()
    expect(api.createBasicNote).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button',{name:'العودة إلى قائمة الربط',exact:true}))
    expect(screen.getByRole('checkbox',{name:'اختيار مذكرة 81004'})).toBeChecked()
    expect(local).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox',{name:'اختيار مذكرة 81004'}))
    fireEvent.click(screen.getByRole('button',{name:'العودة إلى النافذة السابقة',exact:true}))
    fireEvent.click(screen.getByRole('checkbox',{name:'اختيار مذكرة 81004'}))
    confirm(1)
    fireEvent.click(screen.getByRole('button',{name:'معاينة المقابل المحدد 81004'}))
    await screen.findByText(/لا تملك صلاحية قراءة التفاصيل/)
    expect(await screen.findByRole('checkbox',{name:'اختيار مذكرة 81004'})).toBeChecked()
    expect(screen.getByPlaceholderText('أرقام فقط مثال: 1234 أو ٥٦٧٨')).toHaveValue('12345')
    expect(attachments).not.toHaveBeenCalled()
    expect(api.createBasicNote).not.toHaveBeenCalled()
  })

  it('creates a distinct memo only after explicit selection and save', async () => {
    const callbacks = await chooseCompanyDuplicate()
    expect(api.createBasicNote).not.toHaveBeenCalled()
    fireEvent.click(draftButton())
    await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(api.createBasicNote).toHaveBeenCalledWith(expect.objectContaining({
      duplicateResolution: { classification: 'COMPANY_DUPLICATE_NUMBER', matchedNoteId: 'existing' },
      candidate: expect.objectContaining({ noteNumber: '12345', saveAsDraft: true }),
    }), [expect.any(File)])
  })

  it('invalidates the decision when the memo number changes', async () => {
    await chooseCompanyDuplicate()
    fireEvent.change(screen.getByPlaceholderText('أرقام فقط مثال: 1234 أو ٥٦٧٨'), {target: {value: '54321'}})
    expect(screen.queryByText(/تم اختيار حفظ مذكرة مستقلة/)).not.toBeInTheDocument()
    await screen.findByText(/اختر مقارنة المذكرات لتسجيل قرار التكرار/)
    fireEvent.click(draftButton())
    await screen.findByText(/اختر تصنيف التكرار والمذكرة المطابقة/)
    expect(api.createBasicNote).not.toHaveBeenCalled()
  })

  it('keeps the exact duplicate decision and command on uncertain retry', async () => {
    vi.mocked(api.createBasicNote).mockRejectedValueOnce(new ApiRequestError('network', null, 'network_error', null, 'network'))
    const callbacks = await chooseCompanyDuplicate()
    fireEvent.click(draftButton())
    await screen.findByText(/نتيجة العملية غير مؤكدة/)
    fireEvent.click(draftButton())
    await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.createBasicNote).mock.calls[1][0]).toEqual(vi.mocked(api.createBasicNote).mock.calls[0][0])
  })

  it('allows correction after an initial definitive 413 rejection', async () => {
    vi.mocked(api.createBasicNote).mockRejectedValueOnce(new ApiRequestError('حجم الطلب يتجاوز الحد', 413, 'request_too_large', null))
    const callbacks = await openEditor()
    await screen.findByText('بند تجريبي')
    fireEvent.click(draftButton())
    await screen.findByText('حجم الطلب يتجاوز الحد')
    expect(screen.queryByText(/نتيجة العملية غير مؤكدة/)).not.toBeInTheDocument()
    expect(document.querySelector('input[type="file"]')).not.toBeDisabled()
    fireEvent.click(draftButton())
    await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.createBasicNote).mock.calls[1][0].operationId).not.toBe(vi.mocked(api.createBasicNote).mock.calls[0][0].operationId)
  })

  it('preserves uncertain operation identity even if a later retry receives 413', async () => {
    vi.mocked(api.createBasicNote)
      .mockRejectedValueOnce(new ApiRequestError('network', null, 'network_error', null, 'network'))
      .mockRejectedValueOnce(new ApiRequestError('حجم الطلب يتجاوز الحد', 413, 'request_too_large', null))
    const callbacks = await openEditor()
    await screen.findByText('بند تجريبي')
    fireEvent.click(draftButton())
    await screen.findByText(/نتيجة العملية غير مؤكدة/)
    fireEvent.click(draftButton())
    await screen.findByText(/حجم الطلب يتجاوز الحد.*نتيجة العملية غير مؤكدة/)
    expect(callbacks.onSaved).not.toHaveBeenCalled()
    expect(document.querySelector('input[type="file"]')).toBeDisabled()
    fireEvent.click(draftButton())
    await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.createBasicNote).mock.calls[2][0]).toEqual(vi.mocked(api.createBasicNote).mock.calls[0][0])
  })

  it('reuses exactly the same command after an ambiguous network failure', async () => {
    vi.mocked(api.createBasicNote).mockRejectedValueOnce(new ApiRequestError('network', null, 'network_error', null, 'network'))
    const callbacks = await openEditor()
    await screen.findByText('بند تجريبي')
    fireEvent.click(draftButton())
    await screen.findByText(/نتيجة العملية غير مؤكدة/)
    expect(callbacks.onSaved).not.toHaveBeenCalled()
    fireEvent.click(draftButton())
    await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.createBasicNote).mock.calls[1][0]).toEqual(vi.mocked(api.createBasicNote).mock.calls[0][0])
  })
})
