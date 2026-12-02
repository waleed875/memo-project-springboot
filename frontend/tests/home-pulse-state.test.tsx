import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../src/context/AuthContext'
import { MainPage } from '../src/pages/MainPage'
import { api } from '../src/services/api'

const empty = { items: [], totalCount: 0, totalPages: 1, pageNumber: 1, pageSize: 5 }
function renderRole(role: string) {
  const navigate = vi.fn()
  render(<AuthProvider initialSession={{ authenticated: true, id: 'pulse-user', role }}>
    <MainPage onNavigate={navigate} />
  </AuthProvider>)
  return navigate
}

beforeEach(() => {
  vi.spyOn(api, 'searchNotes').mockResolvedValue(empty)
  vi.spyOn(api, 'getReviewQueueItems').mockResolvedValue([])
  vi.spyOn(api, 'getCompanies').mockResolvedValue([])
  vi.spyOn(api, 'getFactories').mockResolvedValue([])
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('home pulse data availability and role scope', () => {
  it.each(['DATA_ENTRY', 'VIEWER'])('does not call or link to the reviewer queue for %s', async role => {
    const navigate = renderRole(role)
    await screen.findByText('لا توجد مذكرات مسجلة بعد.')
    expect(api.getReviewQueueItems).not.toHaveBeenCalled()
    expect(screen.queryByText('قيد التدقيق والمراجعة')).not.toBeInTheDocument()
    expect(screen.queryByText('إدارة البيانات الأساسية ←')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('المنشآت الصناعية الفعالة'))
    expect(navigate).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each(['ADMIN', 'REVIEWER'])('retains queue and master navigation for %s', async role => {
    const navigate = renderRole(role)
    await screen.findByText('لا توجد مذكرات مسجلة بعد.')
    expect(api.getReviewQueueItems).toHaveBeenCalledTimes(1)
    expect(screen.getByText('مكتمل حالياً')).toBeInTheDocument()
    fireEvent.click(screen.getByText('قيد التدقيق والمراجعة'))
    fireEvent.click(screen.getByText('المنشآت الصناعية الفعالة'))
    expect(navigate.mock.calls).toEqual([['review'], ['master']])
  })

  it('shows an unavailable state for failed notes and queue requests and recovers on refresh', async () => {
    vi.mocked(api.searchNotes).mockRejectedValueOnce(new Error('notes unavailable'))
    vi.mocked(api.getReviewQueueItems).mockRejectedValueOnce(new Error('queue unavailable'))
    renderRole('ADMIN')
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذر تحميل بعض مؤشرات الصفحة الرئيسية')
    expect(screen.getByText('تعذر تحميل المذكرات الأخيرة.')).toBeInTheDocument()
    expect(screen.getByText('غير متاح حالياً')).toBeInTheDocument()
    expect(screen.queryByText('مكتمل حالياً')).not.toBeInTheDocument()
    expect(screen.queryByText('لا توجد مذكرات مسجلة بعد.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'عرض الكل (—) ←' })).toBeInTheDocument()
    fireEvent.click(screen.getByTitle('تحديث البيانات السريعة'))
    await screen.findByText('لا توجد مذكرات مسجلة بعد.')
    expect(screen.getByText('مكتمل حالياً')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('does not replace a failed company count with zero when factory lookup succeeds', async () => {
    vi.mocked(api.getCompanies).mockRejectedValueOnce(new Error('companies unavailable'))
    renderRole('VIEWER')
    await screen.findByRole('alert')
    expect(screen.getByText('— / 0', { exact: true })).toBeInTheDocument()
    expect(screen.queryByText('0 / 0', { exact: true })).not.toBeInTheDocument()
    expect(screen.getByText('لا توجد مذكرات مسجلة بعد.')).toBeInTheDocument()
  })
})
