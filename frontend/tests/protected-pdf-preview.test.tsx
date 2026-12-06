import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProtectedPdfPreview } from '../src/pages/memos/ProtectedPdfPreview'
import { MemoViewModal } from '../src/pages/memos/MemoViewModal'
import { AuthProvider } from '../src/context/AuthContext'
import { api } from '../src/services/api'
import type { NoteModel } from '../src/types/memo'

const pdf = new Blob(['%PDF-1.4\n%%EOF'], { type: 'application/pdf' })
const createUrl = vi.fn()
const revokeUrl = vi.fn()
let sequence = 0
let originalCreate: PropertyDescriptor | undefined
let originalRevoke: PropertyDescriptor | undefined

beforeEach(() => {
  sequence = 0
  createUrl.mockReset().mockImplementation(() => 'blob:preview-' + ++sequence)
  revokeUrl.mockReset()
  originalCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
  originalRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrl })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeUrl })
  vi.stubEnv('VITE_MEMO_BACKEND', 'spring')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  if (originalCreate) Object.defineProperty(URL, 'createObjectURL', originalCreate)
  else Reflect.deleteProperty(URL, 'createObjectURL')
  if (originalRevoke) Object.defineProperty(URL, 'revokeObjectURL', originalRevoke)
  else Reflect.deleteProperty(URL, 'revokeObjectURL')
})

describe('protected PDF preview', () => {
  it('does not trigger a preview download when the browser explicitly lacks an inline PDF renderer', () => {
    const prior = Object.getOwnPropertyDescriptor(navigator, 'pdfViewerEnabled')
    const fetchPdf = vi.spyOn(api, 'getPdfPreview')
    Object.defineProperty(navigator, 'pdfViewerEnabled', { configurable: true, value: false })
    try {
      render(<ProtectedPdfPreview noteId="memo" attachmentId="one" fileName="one.pdf" />)
      expect(screen.getByRole('alert')).toHaveTextContent('متصفحك لا يدعم عرض PDF داخل النافذة')
      expect(screen.queryByTitle('one.pdf')).not.toBeInTheDocument()
      expect(fetchPdf).not.toHaveBeenCalled()
      expect(createUrl).not.toHaveBeenCalled()
    } finally {
      if (prior) Object.defineProperty(navigator, 'pdfViewerEnabled', prior)
      else Reflect.deleteProperty(navigator, 'pdfViewerEnabled')
    }
  })
  it('discards an earlier response after switching attachments and revokes the current URL on close', async () => {
    let finish!: (value: Blob) => void
    const request = vi.spyOn(api, 'getPdfPreview')
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      .mockResolvedValue(pdf)
    const view = render(<ProtectedPdfPreview noteId="memo" attachmentId="one" fileName="one.pdf" />)
    expect(screen.getByRole('status')).toBeVisible()
    const signal = request.mock.calls[0][2]
    view.rerender(<ProtectedPdfPreview noteId="memo" attachmentId="two" fileName="two.pdf" />)
    expect(signal.aborted).toBe(true)
    const frame = await screen.findByTitle('two.pdf')
    expect(frame).toHaveAttribute('src', 'blob:preview-1')
    await act(async () => { finish(pdf) })
    expect(createUrl).toHaveBeenCalledTimes(1)
    expect(screen.queryByTitle('one.pdf')).not.toBeInTheDocument()
    view.unmount()
    expect(revokeUrl).toHaveBeenCalledWith('blob:preview-1')
  })
  it('revokes the loaded previous URL immediately on switching and does not display it for the next file', async () => {
    vi.spyOn(api, 'getPdfPreview').mockResolvedValueOnce(pdf)
      .mockImplementationOnce(() => new Promise(() => {}))
    const view = render(<ProtectedPdfPreview noteId="memo" attachmentId="one" fileName="one.pdf" />)
    await screen.findByTitle('one.pdf')
    view.rerender(<ProtectedPdfPreview noteId="memo" attachmentId="two" fileName="two.pdf" />)
    expect(screen.queryByTitle('one.pdf')).not.toBeInTheDocument()
    expect(revokeUrl).toHaveBeenCalledWith('blob:preview-1')
    expect(screen.getByRole('status')).toBeVisible()
  })
  it('shows the error instead of an iframe and permits retry', async () => {
    vi.spyOn(api, 'getPdfPreview').mockRejectedValueOnce(new Error('المرفق غير متاح'))
      .mockResolvedValueOnce(pdf)
    render(<ProtectedPdfPreview noteId="memo" attachmentId="primary" fileName="old.pdf" />)
    expect(await screen.findByRole('alert')).toHaveTextContent('المرفق غير متاح')
    expect(screen.queryByTitle('old.pdf')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'إعادة محاولة المعاينة' }))
    expect(await screen.findByTitle('old.pdf')).toHaveAttribute('src', 'blob:preview-1')
    expect(api.getPdfPreview).toHaveBeenCalledTimes(2)
  })
  it('uses protected Spring paths and preserves legacy client URLs', () => {
    expect(api.getAttachmentUrl('memo', 'primary', true)).toBe('/api/internal/notes/memo/attachments/primary')
    expect(api.getAttachmentUrl('memo', 'one')).toBe('/api/internal/notes/memo/attachments/one')
    vi.stubEnv('VITE_MEMO_BACKEND', 'legacy')
    expect(api.getAttachmentUrl('memo', 'one', true)).toBe('/api/notes/memo/attachments/one?download=true')
  })
  it('rejects HTML or unauthorized responses before creating a PDF object URL', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response('<html>login</html>', { headers: { 'Content-Type': 'text/html' } }))
      .mockResolvedValueOnce(new Response('', { status: 403 }))
    vi.stubGlobal('fetch', fetcher)
    const signal = new AbortController().signal
    await expect(api.getPdfPreview('memo', 'one', signal)).rejects.toThrow('نوع المرفق')
    await expect(api.getPdfPreview('memo', 'primary', signal)).rejects.toThrow('صلاحية')
    expect(fetcher).toHaveBeenCalledWith('/api/internal/notes/memo/attachments/one?preview=true',
      { credentials: 'same-origin', cache: 'no-store', signal })
    expect(createUrl).not.toHaveBeenCalled()
  })
})

describe('memo detail attachment viewer', () => {
  const note: NoteModel = {
    id: 'memo', noteNumber: '123', noteTypeId: 'entry', noteTypeName: 'إدخال',
    companyId: 'company', companyName: 'شركة', arrivalAt: '2026-11-24',
    createdBy: 'owner', createdAt: '2026-11-24T10:00:00',
    updatedAt: '2026-11-24T10:00:00', status: 'DRAFT',
    attachmentFileName: 'legacy.pdf', fieldValues: [], reviewHistory: [],
  }
  const file = (id: string, fileName: string) => ({
    id, fileName, contentType: 'application/pdf', fileSize: pdf.size, createdAt: note.createdAt,
  })
  const show = () => render(<AuthProvider initialSession={{ authenticated: true, id: 'owner', role: 'DATA_ENTRY' }}>
    <MemoViewModal isOpen noteId="memo" onClose={() => {}} />
  </AuthProvider>)
  it('switches between modern and historical PDF attachments in the actual detail modal', async () => {
    vi.spyOn(api, 'getNote').mockResolvedValue(note)
    vi.spyOn(api, 'getNoteAttachments').mockResolvedValue([file('one', 'first.pdf'), file('primary', 'legacy.pdf')])
    vi.spyOn(api, 'getPdfPreview').mockResolvedValue(pdf)
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'معاينة مباشرة في الموقع' }))
    await waitFor(() => expect(document.querySelector('iframe[title="first.pdf"]')).toHaveAttribute('src', 'blob:preview-1'))
    fireEvent.click(screen.getByRole('button', { name: /legacy\.pdf/ }))
    await waitFor(() => expect(document.querySelector('iframe[title="legacy.pdf"]')).toHaveAttribute('src', 'blob:preview-2'))
    expect(revokeUrl).toHaveBeenCalledWith('blob:preview-1')
    expect(api.getPdfPreview).toHaveBeenLastCalledWith('memo', 'primary', expect.any(AbortSignal))
  })
  it('shows a list failure without inventing a historical attachment and retries', async () => {
    vi.spyOn(api, 'getNote').mockResolvedValue(note)
    vi.spyOn(api, 'getNoteAttachments').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([file('primary', 'legacy.pdf')])
    const preview = vi.spyOn(api, 'getPdfPreview').mockResolvedValue(pdf)
    show()
    expect(await screen.findByText('تعذر تحميل قائمة مرفقات المذكرة.', { exact: false })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'معاينة مباشرة في الموقع' })).not.toBeInTheDocument()
    expect(preview).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'إعادة تحميل المرفقات' }))
    fireEvent.click(await screen.findByRole('button', { name: 'معاينة مباشرة في الموقع' }))
    await waitFor(() => expect(document.querySelector('iframe[title="legacy.pdf"]')).toBeInTheDocument())
    expect(preview).toHaveBeenCalledWith('memo', 'primary', expect.any(AbortSignal))
  })
})
