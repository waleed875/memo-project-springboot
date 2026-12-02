import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../src/context/AuthContext'
import { ReviewQueuePage } from '../src/pages/review/ReviewQueuePage'
import { api } from '../src/services/api'
import type { NoteModel, ReviewQueueItemModel } from '../src/types/memo'

const item = (id: string): ReviewQueueItemModel => ({
  noteId: id, noteNumber: id, companyName: 'CI company', noteTypeName: 'CI type',
  updatedAt: '2026-11-24T12:00:00', arrivalAt: '2026-11-24', createdAt: '2026-11-24T12:00:00',
  status: 'COMPLETE',
})
const detail = (id: string): NoteModel => ({
  id, noteNumber: id, companyId: 'company', companyName: 'CI company',
  noteTypeId: 'type', noteTypeName: 'CI type', arrivalAt: '2026-11-24',
  createdAt: '2026-11-24T12:00:00', updatedAt: '2026-11-24T12:00:00',
  status: 'COMPLETE', notes: 'detail ' + id, fieldValues: [],
} as NoteModel)
const renderQueue = () => render(
  <AuthProvider initialSession={{ authenticated: true, id: 'reviewer', role: 'REVIEWER' }}>
    <ReviewQueuePage />
  </AuthProvider>,
)

beforeEach(() => {
  vi.spyOn(api, 'getReviewQueueItems').mockResolvedValue([])
  vi.spyOn(api, 'getNoteById').mockImplementation(async id => detail(id))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('review queue read states', () => {
  it('reports a failed queue request instead of a false empty result and recovers', async () => {
    vi.mocked(api.getReviewQueueItems).mockRejectedValueOnce(new Error('unavailable'))
    renderQueue()
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذر تحميل طابور التدقيق')
    expect(screen.queryByText('لا توجد مذكرات بانتظار التدقيق حالياً.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'تحديث القائمة' }))
    await screen.findByText('لا توجد مذكرات بانتظار التدقيق حالياً.')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not overwrite a newer selected note with an earlier delayed response', async () => {
    vi.mocked(api.getReviewQueueItems).mockResolvedValue([item('100'), item('200')])
    let finishOld!: (value: NoteModel) => void
    vi.mocked(api.getNoteById).mockImplementation(id => id === '100'
      ? new Promise(resolve => { finishOld = resolve })
      : Promise.resolve(detail(id)))
    renderQueue()
    fireEvent.click(await screen.findByText('100', { exact: true }))
    fireEvent.click(screen.getByText('200', { exact: true }))
    await screen.findByText('detail 200')
    await act(async () => { finishOld(detail('100')) })
    expect(screen.getByText('detail 200')).toBeInTheDocument()
    expect(screen.queryByText('detail 100')).not.toBeInTheDocument()
  })

  it('clears the prior detail when a different note fails and allows retry', async () => {
    vi.mocked(api.getReviewQueueItems).mockResolvedValue([item('100'), item('200')])
    vi.mocked(api.getNoteById).mockImplementation(async id => detail(id))
    renderQueue()
    fireEvent.click(await screen.findByText('100', { exact: true }))
    await screen.findByText('detail 100')
    vi.mocked(api.getNoteById).mockRejectedValueOnce(new Error('unavailable'))
    fireEvent.click(screen.getByText('200', { exact: true }))
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذر تحميل تفاصيل المذكرة')
    expect(screen.queryByText('detail 100')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }))
    await screen.findByText('detail 200')
  })
})
