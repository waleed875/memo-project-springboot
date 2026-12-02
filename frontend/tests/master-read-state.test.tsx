import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../src/context/AuthContext'
import { MasterDataPage } from '../src/pages/master/MasterDataPage'
import { api } from '../src/services/api'
import type { NoteTypeFieldModel } from '../src/types/memo'

const types = [
  { id: 'entry-type', code: 'ENTRY', nameAr: 'نوع إدخال تجريبي', isActive: true },
  { id: 'exit-type', code: 'EXIT', nameAr: 'نوع إخراج تجريبي', isActive: true },
]
const field = (id: string, label: string): NoteTypeFieldModel => ({
  id: id + '-mapping', noteTypeId: id, fieldId: id + '-field',
  fieldCode: id.toUpperCase(), fieldNameAr: label, sortOrder: 1,
  isRequired: true, isActive: true,
})
const renderRole = (role = 'ADMIN') => render(
  <AuthProvider initialSession={{ authenticated: true, id: 'master-user', role }}>
    <MasterDataPage />
  </AuthProvider>,
)
const openTypes = () => fireEvent.click(screen.getByRole('button', { name: /أنواع المذكرات وبنود الفحص/ }))

beforeEach(() => {
  vi.spyOn(api, 'getCompanies').mockResolvedValue([])
  vi.spyOn(api, 'getFactories').mockResolvedValue([])
  vi.spyOn(api, 'getProductionLines').mockResolvedValue([])
  vi.spyOn(api, 'getNoteTypes').mockResolvedValue(types)
  vi.spyOn(api, 'getFieldDefinitions').mockResolvedValue([])
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('master catalog and field read-state', () => {
  it('shows catalog failure, not empty data, and recovers on refresh', async () => {
    vi.mocked(api.getCompanies).mockRejectedValueOnce(new Error('unavailable'))
    renderRole()
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذر تحميل البيانات الأساسية')
    expect(screen.queryByText('لا توجد شركات مطابقة لمعايير البحث.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /تحديث البيانات/ }))
    await screen.findByText('لا توجد شركات مطابقة لمعايير البحث.')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps field load errors distinct from empty definitions, disables add and retries', async () => {
    vi.mocked(api.getFieldDefinitions).mockRejectedValueOnce(new Error('unavailable'))
    renderRole()
    await screen.findByText('لا توجد شركات مطابقة لمعايير البحث.')
    openTypes()
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذر تحميل بنود الفحص لهذا النوع.')
    expect(screen.getByRole('button', { name: /إضافة بند فحص جديد/ })).toBeDisabled()
    expect(screen.queryByText('لا توجد بنود فحص مخصصة لهذا النوع حتى الآن.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'إعادة تحميل البنود' }))
    await screen.findByText('لا توجد بنود فحص مخصصة لهذا النوع حتى الآن.')
    expect(screen.getByRole('button', { name: /إضافة بند فحص جديد/ })).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('ignores stale field responses and does not reload the full catalog on type selection', async () => {
    let finishOld!: (value: NoteTypeFieldModel[]) => void
    vi.mocked(api.getFieldDefinitions).mockImplementation(id => id === types[0].id
      ? new Promise(resolve => { finishOld = resolve })
      : Promise.resolve([field(id, 'بند الإخراج الحديث')]))
    renderRole('REVIEWER')
    await screen.findByText('لا توجد شركات مطابقة لمعايير البحث.')
    await waitFor(() => expect(api.getFieldDefinitions).toHaveBeenCalledWith(types[0].id))
    openTypes()
    fireEvent.click(screen.getByText(types[1].nameAr, { exact: true }))
    await screen.findByText('بند الإخراج الحديث')
    await act(async () => { finishOld([field(types[0].id, 'بند الإدخال القديم')]) })
    expect(screen.getByText('بند الإخراج الحديث')).toBeInTheDocument()
    expect(screen.queryByText('بند الإدخال القديم')).not.toBeInTheDocument()
    expect(api.getCompanies).toHaveBeenCalledTimes(1)
    expect(api.getNoteTypes).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: /إضافة بند فحص جديد/ })).not.toBeInTheDocument()
  })
})
