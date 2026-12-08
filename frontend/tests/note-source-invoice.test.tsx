import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NoteSourceModal } from '../src/pages/memos/NoteSourceModal'
import { api } from '../src/services/api'

class DeferredReader {
  static instances: DeferredReader[] = []
  result: string | null = null
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  readAsDataURL(_file: File) { DeferredReader.instances.push(this) }
  finish(base64: string) {
    this.result = 'data:application/pdf;base64,' + base64
    this.onload?.()
  }
}

beforeEach(() => {
  vi.stubEnv('VITE_MEMO_BACKEND', 'spring')
  vi.stubGlobal('FileReader', DeferredReader)
  DeferredReader.instances = []
  vi.spyOn(api, 'getNoteSource').mockResolvedValue(null)
  vi.spyOn(api, 'saveNoteSource').mockResolvedValue({ message: 'saved' })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })

const fileInput = () => screen.getByLabelText('مرفق الفاتورة')
const add = () => screen.getByRole('button', { name: /إضافة الفاتورة للقائمة/ })
const save = () => screen.getByRole('button', { name: 'حفظ المصدر', exact: true })
async function open() {
  render(<NoteSourceModal isOpen noteId="memo" noteNumber="123" onClose={() => {}} />)
  const tab = await screen.findByRole('button', { name: 'فواتير', exact: true })
  await waitFor(() => expect(tab).toBeEnabled())
  fireEvent.click(tab)
  fireEvent.change(screen.getByPlaceholderText('مثال: INV-1049'), { target: { value: 'INV-1' } })
}
function select(file: File) { fireEvent.change(fileInput(), { target: { files: [file] } }) }

describe('invoice draft attachment integrity', () => {
  it('blocks pending reads and unadded invoices, preserves only the latest file bytes', async () => {
    await open()
    select(new File(['first'], 'first.pdf', { type: 'application/pdf' }))
    expect(add()).toBeDisabled()
    select(new File(['second'], 'second.pdf', { type: 'application/pdf' }))
    act(() => DeferredReader.instances[0].finish('Zmlyc3Q='))
    expect(add()).toBeDisabled()
    act(() => DeferredReader.instances[1].finish('c2Vjb25k'))
    expect(add()).toBeEnabled()
    fireEvent.click(save())
    expect(api.saveNoteSource).not.toHaveBeenCalled()
    expect(screen.getByText(/أضف الفاتورة الحالية إلى القائمة/)).toBeInTheDocument()
    fireEvent.click(add())
    fireEvent.click(save())
    await waitFor(() => expect(api.saveNoteSource).toHaveBeenCalledTimes(1))
    expect(api.saveNoteSource).toHaveBeenCalledWith('memo', expect.objectContaining({
      sourceType: 'Invoice', expectedSourceVersion: 'absent',
      invoices: [expect.objectContaining({ invoiceNumber: 'INV-1', attachmentFileName: 'second.pdf', attachmentBase64: 'c2Vjb25k' })],
    }))
  })

  it('rejects oversized and empty files, permits explicit removal without silently keeping old bytes', async () => {
    await open()
    select(new File(['old'], 'old.pdf'))
    act(() => DeferredReader.instances[0].finish('b2xk'))
    select(new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'large.pdf'))
    expect(screen.getByText(/10 ميغابايت/)).toBeInTheDocument()
    expect(add()).toBeDisabled()
    select(new File([], 'empty.pdf'))
    expect(screen.getByText('الملف المختار فارغ.')).toBeInTheDocument()
    expect(add()).toBeDisabled()
    expect(DeferredReader.instances).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'إزالة الملف المختار' }))
    fireEvent.click(add())
    fireEvent.click(save())
    await waitFor(() => expect(api.saveNoteSource).toHaveBeenCalledTimes(1))
    const invoice = vi.mocked(api.saveNoteSource).mock.calls[0][1].invoices![0]
    expect(invoice.invoiceNumber).toBe('INV-1')
    expect(invoice.attachmentFileName).toBeUndefined()
    expect(invoice.attachmentBase64).toBeUndefined()
  })

  it('rejects read failure and ignores a delayed completion after explicit clear', async () => {
    await open()
    select(new File(['bad'], 'bad.pdf'))
    act(() => DeferredReader.instances[0].onerror?.())
    expect(add()).toBeDisabled()
    expect(screen.getByText(/تعذر قراءة مرفق الفاتورة/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'إزالة الملف المختار' }))
    act(() => DeferredReader.instances[0].finish('YmFk'))
    expect(add()).toBeEnabled()
    fireEvent.click(add())
    fireEvent.click(save())
    await waitFor(() => expect(api.saveNoteSource).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.saveNoteSource).mock.calls[0][1].invoices![0].attachmentBase64).toBeUndefined()
  })
})
