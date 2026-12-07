import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdminAttachmentActions } from '../src/pages/memos/AdminAttachmentActions'
import { api } from '../src/services/api'

const attachment = (id: string, fileName: string) => ({
  id, fileName, fileSize: 16, contentType: 'application/pdf', createdAt: '2026-12-06T10:00:00',
})
const revision = '2026-12-06T10:00:00'
const files = [attachment('file-one', 'one.pdf'), attachment('primary', 'old.pdf')]
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('administrator attachment actions', () => {
  it('uploads one validated file using the current revision and refreshes', async () => {
    const upload = vi.spyOn(api, 'uploadAdminAttachment').mockResolvedValue({
      id: 'new', updatedAt: revision, contentType: 'application/pdf', fileSize: 15, message: 'ok',
    })
    const refresh = vi.fn().mockResolvedValue(undefined)
    render(<AdminAttachmentActions noteId="memo" updatedAt={revision} attachments={[]} onRefresh={refresh} />)
    const button = screen.getByRole('button', { name: 'رفع المرفق' })
    expect(button).toBeDisabled()
    const file = new File(['%PDF-1.4\n%%EOF'], 'new.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText('اختيار مرفق جديد'), { target: { files: [file] } })
    fireEvent.click(button)
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(upload).toHaveBeenCalledWith('memo', revision, file)
    await waitFor(() => expect(button).toBeDisabled())
  })
  it('uploads multiple files in one batch and refreshes only once', async () => {
    const upload = vi.spyOn(api, 'uploadAdminAttachmentBatch').mockResolvedValue({ids:['a','b'],updatedAt:revision,message:'ok'})
    const single = vi.spyOn(api,'uploadAdminAttachment')
    const refresh=vi.fn().mockResolvedValue(undefined)
    render(<AdminAttachmentActions noteId="memo" updatedAt={revision} attachments={[]} onRefresh={refresh}/>)
    const files=[new File(['%PDF-1.4'],'a.pdf'),new File(['%PDF-1.4'],'b.pdf')]
    fireEvent.change(screen.getByLabelText('اختيار مرفق جديد'),{target:{files}})
    fireEvent.click(screen.getByRole('button',{name:'رفع المرفقات'}))
    await waitFor(()=>expect(refresh).toHaveBeenCalledTimes(1))
    expect(upload).toHaveBeenCalledWith('memo',revision,files)
    expect(single).not.toHaveBeenCalled()
  })
  it('replaces only the explicitly selected file after confirmation', async () => {
    const replace=vi.spyOn(api,'replaceAdminAttachment').mockResolvedValue({id:'replacement',updatedAt:revision,contentType:'application/pdf',fileSize:15,message:'ok'})
    const remove=vi.spyOn(api,'deleteAdminAttachment')
    const refresh=vi.fn().mockResolvedValue(undefined)
    render(<AdminAttachmentActions noteId="memo" updatedAt={revision} attachments={files} onRefresh={refresh}/>)
    expect(screen.queryByRole('button',{name:'استبدال old.pdf'})).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button',{name:'استبدال one.pdf'}))
    const confirm=screen.getByRole('button',{name:'تأكيد الاستبدال'})
    expect(confirm).toBeDisabled()
    const file=new File(['%PDF-1.4'],'replacement.pdf')
    fireEvent.change(screen.getByLabelText('اختيار الملف البديل'),{target:{files:[file]}})
    expect(replace).not.toHaveBeenCalled()
    fireEvent.click(confirm)
    await waitFor(()=>expect(refresh).toHaveBeenCalledTimes(1))
    expect(replace).toHaveBeenCalledWith('memo','file-one',revision,file)
    expect(remove).not.toHaveBeenCalled()
  })
  it('requires explicit confirmation and does not offer deletion for a historical-only attachment', async () => {
    const remove = vi.spyOn(api, 'deleteAdminAttachment').mockResolvedValue({ id: 'file-one', updatedAt: revision, message: 'ok' })
    const refresh = vi.fn().mockResolvedValue(undefined)
    render(<AdminAttachmentActions noteId="memo" updatedAt={revision} attachments={files} onRefresh={refresh} />)
    expect(screen.queryByRole('button', { name: 'حذف old.pdf' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'حذف one.pdf' }))
    expect(remove).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }))
    expect(remove).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'حذف one.pdf' }))
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الحذف' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(remove).toHaveBeenCalledWith('memo', 'file-one', revision)
  })
  it('rejects unsupported files and disables mutations without current details', () => {
    const upload = vi.spyOn(api, 'uploadAdminAttachment')
    const refresh = vi.fn()
    const view = render(<AdminAttachmentActions noteId="memo" updatedAt={revision} attachments={files} onRefresh={refresh} />)
    fireEvent.change(screen.getByLabelText('اختيار مرفق جديد'), { target: { files: [new File(['x'], 'wrong.webp')] } })
    expect(screen.getByRole('alert')).toBeVisible()
    expect(screen.getByRole('button', { name: 'رفع المرفق' })).toBeDisabled()
    view.rerender(<AdminAttachmentActions noteId="memo" updatedAt="" attachments={files} onRefresh={refresh} />)
    expect(screen.getByRole('button', { name: 'حذف one.pdf' })).toBeDisabled()
    expect(upload).not.toHaveBeenCalled()
  })
  it('blocks further mutations if refresh fails after an ambiguous write', async () => {
    const remove = vi.spyOn(api, 'deleteAdminAttachment').mockRejectedValue(new Error('network'))
    const refresh = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined)
    render(<AdminAttachmentActions noteId="memo" updatedAt={revision} attachments={files} onRefresh={refresh} />)
    fireEvent.click(screen.getByRole('button', { name: 'حذف one.pdf' }))
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الحذف' }))
    const retry = await screen.findByRole('button', { name: 'تحديث المرفقات' })
    expect(screen.getByRole('button', { name: 'حذف one.pdf' })).toBeDisabled()
    fireEvent.click(retry)
    await waitFor(() => expect(screen.getByRole('button', { name: 'حذف one.pdf' })).toBeEnabled())
    expect(remove).toHaveBeenCalledTimes(1)
  })
})
