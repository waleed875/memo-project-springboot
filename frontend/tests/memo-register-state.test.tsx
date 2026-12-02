import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../src/context/AuthContext'
import { MemosPage } from '../src/pages/memos/MemosPage'
import { api } from '../src/services/api'

const empty = { items: [], totalCount: 0, totalPages: 1, pageNumber: 1, pageSize: 25 }
const renderRole = (role: string) => render(
  <AuthProvider initialSession={{ authenticated: true, id: 'test-user', role }}>
    <MemosPage />
  </AuthProvider>,
)

beforeEach(() => {
  vi.spyOn(api, 'getCompanies').mockResolvedValue([])
  vi.spyOn(api, 'getNoteTypes').mockResolvedValue([])
  vi.spyOn(api, 'getUsers').mockResolvedValue([])
  vi.spyOn(api, 'searchNotes').mockResolvedValue(empty)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('memo register read-state', () => {
  it.each(['DATA_ENTRY', 'REVIEWER', 'VIEWER'])('does not request the administrative user list for %s', async role => {
    renderRole(role)
    await screen.findByText('لا توجد مذكرات مطابقة لشروط البحث الحالية.')
    expect(api.getUsers).not.toHaveBeenCalled()
    expect(screen.queryByText('كافة المدخلين')).not.toBeInTheDocument()
    expect(api.searchNotes).toHaveBeenCalledWith(expect.objectContaining({ createdBy: undefined }))
  })

  it('retains the creator filter for an administrator', async () => {
    renderRole('ADMIN')
    await screen.findByText('لا توجد مذكرات مطابقة لشروط البحث الحالية.')
    expect(api.getUsers).toHaveBeenCalledTimes(1)
    expect(screen.getByText('كافة المدخلين')).toBeInTheDocument()
  })

  it('distinguishes failed search from successful empty search, then allows retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(api.searchNotes).mockRejectedValueOnce(new Error('network unavailable'))
    renderRole('VIEWER')
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذر تحميل سجل المذكرات')
    expect(screen.queryByText('لا توجد مذكرات مطابقة لشروط البحث الحالية.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'بحث وتصفية' }))
    await screen.findByText('لا توجد مذكرات مطابقة لشروط البحث الحالية.')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('ignores an earlier response that arrives after the latest search', async () => {
    let finishOld!: (value: typeof empty) => void
    vi.mocked(api.searchNotes).mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve }))
    renderRole('VIEWER')
    fireEvent.change(screen.getByPlaceholderText('بحث بالرقم...'), { target: { value: '123' } })
    await screen.findByText('لا توجد مذكرات مطابقة لشروط البحث الحالية.')
    await act(async () => { finishOld({ ...empty, totalCount: 99, totalPages: 4 }) })
    await waitFor(() => expect(screen.getByText('إجمالي النتائج:', { exact: false })).toHaveTextContent('0'))
    expect(screen.queryByText('99', { exact: true })).not.toBeInTheDocument()
  })
})
