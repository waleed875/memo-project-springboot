import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IncompleteIndicatorsPage } from '../src/pages/review/IncompleteIndicatorsPage'
import { api } from '../src/services/api'
import { IndicatorValue, type IncompleteIndicatorQueueItemModel } from '../src/types/memo'

const roles = vi.hoisted(() => ({ value: 'REVIEWER' }))
vi.mock('../src/context/AuthContext', () => ({
  useAuth: () => ({ hasRole: (...allowed: string[]) => allowed.includes(roles.value) }),
}))
vi.mock('../src/pages/memos/MemoEditorModal', () => ({ MemoEditorModal: () => null }))
vi.mock('../src/pages/memos/MemoViewModal', () => ({ MemoViewModal: () => null }))

const item: IncompleteIndicatorQueueItemModel = {
  noteId: 'note', fieldId: 'field', fieldName: 'بند اختبار', noteNumber: '100',
  companyName: 'شركة اختبار', noteTypeName: 'إدخال', arrivalAt: '2026-12-07',
  status: 'HAS_ERRORS', updatedAt: '2026-12-07T10:00:00',
}
const result = { items: [item], totalCount: 1, pageNumber: 1, pageSize: 20, totalPages: 1 }
beforeEach(() => { roles.value = 'REVIEWER'; vi.stubEnv('VITE_MEMO_BACKEND', 'spring') })
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

describe('Spring unreviewed indicator completion', () => {
  it('requires reason for missing value, sends precise revision and refreshes list', async () => {
    const read = vi.spyOn(api, 'getIncompleteIndicators').mockResolvedValueOnce(result)
      .mockResolvedValue({ ...result, items: [], totalCount: 0 })
    const write = vi.spyOn(api, 'completeIndicator').mockResolvedValue(undefined)
    render(<IncompleteIndicatorsPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'استكمال التقييم' }))
    fireEvent.change(screen.getByLabelText('التقييم الجديد *'), { target: { value: String(IndicatorValue.Missing) } })
    const save = screen.getByRole('button', { name: 'حفظ التقييم' })
    expect(save).toBeDisabled()
    fireEvent.change(screen.getByLabelText('سبب التقييم (إلزامي)'), { target: { value: '  سبب الاختبار  ' } })
    expect(save).toBeEnabled()
    fireEvent.click(save)
    await waitFor(() => expect(write).toHaveBeenCalledWith({
      noteId: 'note', fieldId: 'field', value: IndicatorValue.Missing,
      expectedUpdatedAt: item.updatedAt, reason: 'سبب الاختبار',
    }))
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('تم تحديث المؤشر بنجاح.')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'استكمال التقييم' })).not.toBeInTheDocument()
  })
  it('does not offer completion controls to a data entry account', async () => {
    roles.value = 'DATA_ENTRY'
    vi.spyOn(api, 'getIncompleteIndicators').mockResolvedValue(result)
    render(<IncompleteIndicatorsPage />)
    expect(await screen.findByText('بند اختبار')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'استكمال التقييم' })).not.toBeInTheDocument()
  })
  it('searches the complete server queue and resets pagination', async () => {
    const read = vi.spyOn(api, 'getIncompleteIndicators').mockResolvedValueOnce({ ...result, totalCount: 21, totalPages: 2 })
      .mockResolvedValueOnce({ ...result, pageNumber: 2, totalCount: 21, totalPages: 2 })
      .mockResolvedValue({ ...result, items: [{ ...item, noteNumber: '999' }] })
    render(<IncompleteIndicatorsPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'التالي' }))
    await waitFor(() => expect(read).toHaveBeenLastCalledWith({ pageNumber: 2, pageSize: 20 }))
    fireEvent.change(screen.getByPlaceholderText(/ابحث برقم المذكرة/), { target: { value: '999' } })
    await waitFor(() => expect(read).toHaveBeenLastCalledWith({ pageNumber: 1, pageSize: 20, search: '999' }))
    expect(await screen.findByRole('button', { name: '999', exact: true })).toBeVisible()
  })
  it('distinguishes failed loading from a successful empty queue', async () => {
    vi.spyOn(api, 'getIncompleteIndicators').mockRejectedValue(new Error('offline'))
    render(<IncompleteIndicatorsPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذر تحميل المؤشرات غير المكتملة')
    expect(screen.queryByText('لا توجد مؤشرات غير مكتملة حالياً (جميع المذكرات مستوفية).')).not.toBeInTheDocument()
  })
})
