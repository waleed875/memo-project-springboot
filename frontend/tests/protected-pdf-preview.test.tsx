import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProtectedPdfPreview, LocalPdfPreview } from '../src/pages/memos/ProtectedPdfPreview'
import { MemoViewModal } from '../src/pages/memos/MemoViewModal'
import { AuthProvider } from '../src/context/AuthContext'
import { api } from '../src/services/api'
import type { NoteModel } from '../src/types/memo'

const mocks = vi.hoisted(() => ({
  loadPdf: vi.fn(), renderPdfPage: vi.fn(), destroy: vi.fn(), cancel: vi.fn(), getPage: vi.fn(),
}))
vi.mock('../src/services/pdfRendering', () => ({
  loadPdf: mocks.loadPdf, renderPdfPage: mocks.renderPdfPage,
}))
// JSDOM's Blob lacks arrayBuffer in some versions; use a byte-backed test fixture.
const pdf = new Blob(['%PDF-1.4\n%%EOF'], { type: 'application/pdf' })
Object.defineProperty(pdf, 'arrayBuffer', {
  value: async () => new TextEncoder().encode('%PDF-1.4\n%%EOF').buffer,
})
beforeEach(() => {
  vi.stubEnv('VITE_MEMO_BACKEND', 'spring')
  mocks.destroy.mockReset().mockResolvedValue(undefined)
  mocks.cancel.mockReset()
  mocks.getPage.mockReset().mockResolvedValue({})
  mocks.loadPdf.mockReset().mockImplementation(() => ({
    promise: Promise.resolve({ numPages: 2, getPage: mocks.getPage }), destroy: mocks.destroy,
  }))
  mocks.renderPdfPage.mockReset().mockImplementation((_page, canvas: HTMLCanvasElement) => {
    canvas.width = 100
    canvas.height = 120
    return { promise: Promise.resolve(), cancel: mocks.cancel }
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() =>
    ({ drawImage: vi.fn() }) as unknown as CanvasRenderingContext2D)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})
const ready = async (fileName: string) => {
  const canvas = await screen.findByRole('img', { name: fileName, exact: true })
  await waitFor(() => expect(canvas).toHaveAttribute('data-pdf-ready', 'true'))
  return canvas
}

describe('protected PDF.js preview', () => {
  it('renders an unsaved local PDF without an attachment request', async () => {
    const request = vi.spyOn(api, 'getPdfPreview')
    const file = new File(['%PDF-1.4'], 'local.pdf', { type: 'application/pdf' })
    Object.defineProperty(file, 'arrayBuffer', { value: async () => new TextEncoder().encode('%PDF-1.4').buffer })
    const view = render(<LocalPdfPreview file={file}/>)
    await ready('local.pdf')
    expect(request).not.toHaveBeenCalled()
    view.unmount()
    expect(mocks.destroy).toHaveBeenCalledTimes(1)
  })
  it('discards late bytes after switching attachments and destroys the document on close', async () => {
    let finish!: (value: Blob) => void
    const request = vi.spyOn(api, 'getPdfPreview')
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      .mockResolvedValue(pdf)
    const view = render(<ProtectedPdfPreview noteId="memo" attachmentId="one" fileName="one.pdf" />)
    const signal = request.mock.calls[0][2]
    view.rerender(<ProtectedPdfPreview noteId="memo" attachmentId="two" fileName="two.pdf" />)
    expect(signal.aborted).toBe(true)
    await ready('two.pdf')
    await act(async () => { finish(pdf) })
    expect(mocks.loadPdf).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('img', { name: 'one.pdf' })).not.toBeInTheDocument()
    view.unmount()
    expect(mocks.destroy).toHaveBeenCalledTimes(1)
  })
  it('destroys the previous document on switching and never displays its canvas for the new file', async () => {
    vi.spyOn(api, 'getPdfPreview').mockResolvedValueOnce(pdf)
      .mockImplementationOnce(() => new Promise(() => {}))
    const view = render(<ProtectedPdfPreview noteId="memo" attachmentId="one" fileName="one.pdf" />)
    await ready('one.pdf')
    view.rerender(<ProtectedPdfPreview noteId="memo" attachmentId="two" fileName="two.pdf" />)
    expect(screen.queryByRole('img', { name: 'one.pdf' })).not.toBeInTheDocument()
    expect(mocks.destroy).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('status')).toBeVisible()
  })
  it('shows errors and permits retry', async () => {
    vi.spyOn(api, 'getPdfPreview').mockRejectedValueOnce(new Error('المرفق غير متاح')).mockResolvedValueOnce(pdf)
    render(<ProtectedPdfPreview noteId="memo" attachmentId="primary" fileName="old.pdf" />)
    expect(await screen.findByRole('alert')).toHaveTextContent('المرفق غير متاح')
    fireEvent.click(screen.getByRole('button', { name: 'إعادة محاولة المعاينة' }))
    await ready('old.pdf')
    expect(api.getPdfPreview).toHaveBeenCalledTimes(2)
  })
  it('renders without a native PDF viewer and supports page navigation and zoom', async () => {
    const prior = Object.getOwnPropertyDescriptor(navigator, 'pdfViewerEnabled')
    Object.defineProperty(navigator, 'pdfViewerEnabled', { configurable: true, value: false })
    vi.spyOn(api, 'getPdfPreview').mockResolvedValue(pdf)
    try {
      render(<ProtectedPdfPreview noteId="memo" attachmentId="one" fileName="one.pdf" />)
      await ready('one.pdf')
      fireEvent.click(screen.getByRole('button', { name: 'الصفحة التالية' }))
      await waitFor(() => expect(mocks.getPage).toHaveBeenLastCalledWith(2))
      await ready('one.pdf')
      expect(screen.getByRole('button', { name: 'الصفحة التالية' })).toBeDisabled()
      fireEvent.click(screen.getByRole('button', { name: 'تكبير' }))
      await waitFor(() => expect(mocks.renderPdfPage).toHaveBeenLastCalledWith(expect.anything(), expect.any(HTMLCanvasElement), 1.55))
      await ready('one.pdf')
      expect(document.querySelector('iframe')).toBeNull()
    } finally {
      if (prior) Object.defineProperty(navigator, 'pdfViewerEnabled', prior)
      else Reflect.deleteProperty(navigator, 'pdfViewerEnabled')
    }
  })
  it('invalidates the previous canvas readiness until the requested page completes drawing', async () => {
    vi.spyOn(api, 'getPdfPreview').mockResolvedValue(pdf)
    let finish!: () => void
    mocks.renderPdfPage.mockImplementationOnce((_page, canvas: HTMLCanvasElement) => {
      canvas.width = 100
      canvas.height = 120
      return { promise: Promise.resolve(), cancel: mocks.cancel }
    }).mockImplementationOnce((_page, canvas: HTMLCanvasElement) => {
      canvas.width = 200
      canvas.height = 240
      return { promise: new Promise<void>(resolve => { finish = resolve }), cancel: mocks.cancel }
    })
    const view = render(<ProtectedPdfPreview noteId="memo" attachmentId="one" fileName="one.pdf" />)
    await ready('one.pdf')
    fireEvent.click(screen.getByRole('button', { name: 'الصفحة التالية' }))
    const canvas = view.container.querySelector('canvas')!
    expect(canvas).toHaveAttribute('data-pdf-ready', 'false')
    expect(screen.getByRole('button', { name: 'تكبير' })).toBeDisabled()
    await waitFor(() => expect(mocks.renderPdfPage).toHaveBeenCalledTimes(2))
    expect(canvas).toHaveAttribute('data-pdf-ready', 'false')
    await act(async () => { finish() })
    await ready('one.pdf')
    expect(canvas.width).toBe(200)
    expect(canvas.height).toBe(240)
  })
  it('uses protected Spring paths and preserves legacy client URLs', () => {
    expect(api.getAttachmentUrl('memo', 'primary', true)).toBe('/api/internal/notes/memo/attachments/primary')
    expect(api.getAttachmentUrl('memo', 'one')).toBe('/api/internal/notes/memo/attachments/one')
    vi.stubEnv('VITE_MEMO_BACKEND', 'legacy')
    expect(api.getAttachmentUrl('memo', 'one', true)).toBe('/api/notes/memo/attachments/one?download=true')
  })
  it('rejects HTML or unauthorized responses before rendering', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response('<html>login</html>', { headers: { 'Content-Type': 'text/html' } }))
      .mockResolvedValueOnce(new Response('', { status: 403 }))
    vi.stubGlobal('fetch', fetcher)
    const signal = new AbortController().signal
    await expect(api.getPdfPreview('memo', 'one', signal)).rejects.toThrow('نوع المرفق')
    await expect(api.getPdfPreview('memo', 'primary', signal)).rejects.toThrow('صلاحية')
    expect(fetcher).toHaveBeenCalledWith('/api/internal/notes/memo/attachments/one?preview=true',
      { credentials: 'same-origin', cache: 'no-store', signal })
    expect(mocks.loadPdf).not.toHaveBeenCalled()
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
  it('switches between modern and historical PDFs in actual detail modal', async () => {
    vi.spyOn(api, 'getNote').mockResolvedValue(note)
    vi.spyOn(api, 'getNoteAttachments').mockResolvedValue([file('one', 'first.pdf'), file('primary', 'legacy.pdf')])
    vi.spyOn(api, 'getPdfPreview').mockResolvedValue(pdf)
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'معاينة مباشرة في الموقع' }))
    await ready('first.pdf')
    fireEvent.click(screen.getByRole('button', { name: /legacy\.pdf/ }))
    await ready('legacy.pdf')
    expect(mocks.destroy).toHaveBeenCalledTimes(1)
    expect(api.getPdfPreview).toHaveBeenLastCalledWith('memo', 'primary', expect.any(AbortSignal))
  })
  it('shows a list failure and retries without inventing a historical attachment', async () => {
    vi.spyOn(api, 'getNote').mockResolvedValue(note)
    vi.spyOn(api, 'getNoteAttachments').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([file('primary', 'legacy.pdf')])
    const preview = vi.spyOn(api, 'getPdfPreview').mockResolvedValue(pdf)
    show()
    expect(await screen.findByText('تعذر تحميل قائمة مرفقات المذكرة.', { exact: false })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'معاينة مباشرة في الموقع' })).not.toBeInTheDocument()
    expect(preview).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'إعادة تحميل المرفقات' }))
    fireEvent.click(await screen.findByRole('button', { name: 'معاينة مباشرة في الموقع' }))
    await ready('legacy.pdf')
    expect(preview).toHaveBeenCalledWith('memo', 'primary', expect.any(AbortSignal))
  })
})
