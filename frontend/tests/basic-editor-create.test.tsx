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
  vi.spyOn(api, 'searchCreateLinkCandidates').mockResolvedValue([])
  vi.spyOn(api, 'checkDuplicates').mockResolvedValue([])
  vi.spyOn(api, 'saveNote')
  vi.spyOn(api, 'createBasicNote').mockImplementation(async command => ({ id: command.noteId, message: 'saved' }))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

async function openEditor() {
  const onSaved = vi.fn(), onClose = vi.fn()
  render(<MemoEditorModal isOpen onSaved={onSaved} onClose={onClose} />)
  const company = await screen.findByRole('option', { name: 'شركة تجريبية' })
  const type = await screen.findByRole('option', { name: 'إدخال تجريبي' })
  fireEvent.change(company.closest('select')!, { target: { value: 'company' } })
  fireEvent.change(type.closest('select')!, { target: { value: 'entry' } })
  fireEvent.change(screen.getByPlaceholderText('أرقام فقط مثال: 1234 أو ٥٦٧٨'), { target: { value: '12345' } })
  return { onSaved, onClose }
}
const draftButton = () => screen.getByRole('button', { name: 'حفظ كمسودة' })

describe('basic Spring editor creation', () => {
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
    }))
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

  it('lists eligible counterparts immediately after company and type selection without entering a number', async () => {
    vi.mocked(api.searchCreateLinkCandidates).mockResolvedValue([{
      noteId: 'exit-initial', noteNumber: '81003', companyName: 'شركة تجريبية', noteTypeName: 'إخراج',
      arrivalAt: '2026-11-24', status: 'COMPLETE', isLinked: false, isInvoice: false,
    }])
    const callbacks = await openEditor()
    await screen.findByRole('option', { name: /81003/ })
    expect(api.searchCreateLinkCandidates).toHaveBeenCalledWith('company','entry','')
    fireEvent.change(screen.getByLabelText('اختيار المذكرة المقابلة'), { target: {value:'exit-initial'} })
    fireEvent.click(draftButton())
    await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(api.createBasicNote).toHaveBeenCalledWith(expect.objectContaining({relatedNoteIds:['exit-initial']}))
  })

  it('selects two counterpart memos from successive searches and saves both atomically', async () => {
    const candidate = (id: string, number: string) => ({
      noteId: id, noteNumber: number, companyName: 'شركة تجريبية', noteTypeName: 'إخراج',
      arrivalAt: '2026-11-24', status: 'COMPLETE' as const, isLinked: false, isInvoice: false,
    })
    const search = vi.spyOn(api, 'searchCreateLinkCandidates')
      .mockImplementation(async (_company, _type, query) => query === '81001' ? [candidate('exit-one','81001')] : query === '81002' ? [candidate('exit-two','81002')] : [])
    const callbacks = await openEditor()
    await screen.findByText('بند تجريبي')
    const input = screen.getByRole('textbox', {name: 'البحث عن مذكرة مقابلة'})
    fireEvent.change(input, {target: {value: '81001'}})
    await screen.findByRole('option', {name: /81001/})
    fireEvent.change(screen.getByLabelText('اختيار المذكرة المقابلة'), {target: {value: 'exit-one'}})
    fireEvent.change(input, {target: {value: '81002'}})
    await screen.findByRole('option', {name: /81002/})
    fireEvent.change(screen.getByLabelText('اختيار المذكرة المقابلة'), {target: {value: 'exit-two'}})
    expect(screen.getByText(/مذكرة رقم 81001/, {selector: 'span'})).toBeVisible()
    expect(search).toHaveBeenCalledWith('company','entry','81002')
    fireEvent.click(draftButton())
    await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(api.createBasicNote).toHaveBeenCalledWith(expect.objectContaining({relatedNoteIds:['exit-one','exit-two']}))
  })

  it('selects an exit and a transfer together when the schema capability is enabled', async () => {
    vi.mocked(api.getNoteLinkCapabilities).mockResolvedValue({transferLinksEnabled:true})
    const candidate = (id:string, number:string, noteTypeName:string) => ({
      noteId:id, noteNumber:number, companyName:'شركة تجريبية', noteTypeName,
      arrivalAt:'2026-11-24',status:'COMPLETE' as const,isLinked:false,isInvoice:false,
    })
    vi.spyOn(api,'searchCreateLinkCandidates').mockResolvedValue([
      candidate('exit-one','81001','إخراج'),candidate('transfer-one','81002','مناقلة'),
    ])
    const callbacks=await openEditor()
    await screen.findByText('ربط مذكرة الإدخال بمذكرات الإخراج أو المناقلة لنفس الشركة')
    fireEvent.change(screen.getByLabelText('البحث عن مذكرة مقابلة'),{target:{value:'810'}})
    await screen.findByRole('option',{name:/81002.*مناقلة/})
    fireEvent.change(screen.getByLabelText('اختيار المذكرة المقابلة'),{target:{value:'exit-one'}})
    fireEvent.change(screen.getByLabelText('اختيار المذكرة المقابلة'),{target:{value:'transfer-one'}})
    fireEvent.click(draftButton())
    await waitFor(()=>expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(api.createBasicNote).toHaveBeenCalledWith(expect.objectContaining({relatedNoteIds:['exit-one','transfer-one']}))
  })

  it('creates a distinct memo only after explicit selection and save', async () => {
    const callbacks = await chooseCompanyDuplicate()
    expect(api.createBasicNote).not.toHaveBeenCalled()
    fireEvent.click(draftButton())
    await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalledTimes(1))
    expect(api.createBasicNote).toHaveBeenCalledWith(expect.objectContaining({
      duplicateResolution: { classification: 'COMPANY_DUPLICATE_NUMBER', matchedNoteId: 'existing' },
      candidate: expect.objectContaining({ noteNumber: '12345', saveAsDraft: true }),
    }))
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
