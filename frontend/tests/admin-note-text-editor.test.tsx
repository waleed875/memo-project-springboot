import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdminNoteTextEditor } from '../src/pages/memos/AdminNoteTextEditor'
import { api } from '../src/services/api'
import type { NoteModel } from '../src/types/memo'

const original = { id: 'memo', notes: 'original text', updatedAt: '2026-12-06T10:00:00' } as NoteModel
const updated = { ...original, notes: 'نص جديد', updatedAt: '2026-12-06T10:01:00' }
const edit = () => fireEvent.click(screen.getByRole('button', { name: 'تعديل الملاحظات إدارياً', exact: true }))
const input = () => screen.getByRole('textbox', { name: 'الملاحظات الإدارية', exact: true })
const save = () => screen.getByRole('button', { name: 'حفظ الملاحظات الإدارية', exact: true })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('administrator note text editor', () => {
  it('uses the exact labelled textarea and captures revision before sending text', async () => {
    const write = vi.spyOn(api, 'editAdminNoteText').mockResolvedValue({ id: original.id, updatedAt: updated.updatedAt, message: 'ok' })
    const refresh = vi.fn().mockResolvedValue(updated)
    render(<AdminNoteTextEditor note={original} onRefresh={refresh}/>)
    edit()
    expect(screen.getByLabelText('الملاحظات الإدارية', { exact: true })).toBe(input())
    expect(input()).toHaveValue(original.notes)
    expect(save()).toBeDisabled()
    fireEvent.change(input(), { target: { value: updated.notes } })
    fireEvent.click(save())
    await screen.findByText('تم حفظ الملاحظات الإدارية بنجاح.')
    expect(write).toHaveBeenCalledTimes(1)
    expect(write).toHaveBeenCalledWith(original.id, original.updatedAt, updated.notes)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('blocks a stale draft when the parent receives a newer revision', () => {
    const write = vi.spyOn(api, 'editAdminNoteText')
    const refresh = vi.fn()
    const view = render(<AdminNoteTextEditor note={original} onRefresh={refresh}/>)
    edit()
    fireEvent.change(input(), { target: { value: 'local draft' } })
    view.rerender(<AdminNoteTextEditor note={updated} onRefresh={refresh}/>)
    expect(input()).toBeDisabled()
    expect(save()).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent('تغيرت نسخة المذكرة')
    expect(write).not.toHaveBeenCalled()
  })

  it('requires refresh after uncertain outcome and does not automatically replay', async () => {
    const write = vi.spyOn(api, 'editAdminNoteText').mockRejectedValue(new Error('network'))
    const refresh = vi.fn().mockResolvedValue(updated)
    render(<AdminNoteTextEditor note={original} onRefresh={refresh}/>)
    edit()
    fireEvent.change(input(), { target: { value: updated.notes } })
    fireEvent.click(save())
    await screen.findByRole('alert')
    expect(save()).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'تحديث بيانات المذكرة' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'تعديل الملاحظات إدارياً' })).toBeEnabled())
    expect(write).toHaveBeenCalledTimes(1)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('clears optional notes explicitly with null', async () => {
    const cleared = { ...updated, notes: null }
    const write = vi.spyOn(api, 'editAdminNoteText').mockResolvedValue({ id: original.id, updatedAt: cleared.updatedAt, message: 'ok' })
    render(<AdminNoteTextEditor note={original} onRefresh={vi.fn().mockResolvedValue(cleared)}/>)
    edit()
    fireEvent.change(input(), { target: { value: '' } })
    fireEvent.click(save())
    await screen.findByText('تم حفظ الملاحظات الإدارية بنجاح.')
    expect(write).toHaveBeenCalledWith(original.id, original.updatedAt, null)
  })
})
