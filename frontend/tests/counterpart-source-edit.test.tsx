import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NoteSourceModal } from '../src/pages/memos/NoteSourceModal'
import { api } from '../src/services/api'
import type { NoteSourceModel } from '../src/types/memo'

const historical: NoteSourceModel = {
  id: 'source', noteId: 'memo', sourceType: 'Other', counterpartTypeId: 'old',
  otherDescription: 'مياه تاريخية', updatedAt: '2026-12-09T10:00:00', exitReferences: [], invoices: [],
}
const current = { id: 'new', nameAr: 'كهرباء', isActive: true, revision: 2 }
const open = (readOnly = false) => render(<NoteSourceModal isOpen noteId="memo" onClose={vi.fn()} readOnly={readOnly} />)
beforeEach(() => {
  vi.stubEnv('VITE_MEMO_BACKEND','spring')
  vi.spyOn(api,'getNoteSource').mockResolvedValue(historical)
  vi.spyOn(api,'getCounterpartTypes').mockResolvedValue([current])
  vi.spyOn(api,'saveNoteSource').mockResolvedValue({message:'تم الحفظ'})
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

describe('structured alternative source editing', () => {
  it('displays the historical label in read-only mode without loading the active catalog', async () => {
    open(true)
    await screen.findByText('نوع المقابل المسجل: مياه تاريخية')
    expect(api.getCounterpartTypes).not.toHaveBeenCalled()
    expect(screen.queryByRole('button',{name:'حفظ المصدر'})).not.toBeInTheDocument()
  })
  it('sends a selected identity with catalog and source revisions, never a client label', async () => {
    open()
    await screen.findByText('نوع المقابل المسجل: مياه تاريخية')
    fireEvent.click(screen.getByRole('button',{name:'اختيار نوع مقابل من البيانات الأساسية'}))
    await screen.findByRole('option',{name:'كهرباء'})
    fireEvent.click(screen.getByRole('button',{name:'حفظ المصدر'}))
    await screen.findByText('اختر نوع المقابل البديل أو ألغِ الاختيار قبل الحفظ.')
    expect(api.saveNoteSource).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('نوع المقابل البديل'),{target:{value:'new'}})
    fireEvent.click(screen.getByRole('button',{name:'حفظ المصدر'}))
    await waitFor(()=>expect(api.saveNoteSource).toHaveBeenCalledWith('memo',expect.objectContaining({
      sourceType:'Other', expectedSourceVersion:'source:2026-12-09T10:00:00',
      otherDescription:undefined, alternativeCounterpart:{id:'new',revision:2},
    })))
  })
})
