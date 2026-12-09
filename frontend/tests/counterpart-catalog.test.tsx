import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CounterpartCatalogPanel } from '../src/pages/master/CounterpartCatalogPanel'
import { MasterDataPage } from '../src/pages/master/MasterDataPage'
import { api, ApiRequestError } from '../src/services/api'
import type { CounterpartTypeModel } from '../src/types/memo'

const auth = vi.hoisted(() => ({ admin: true }))
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ hasRole: (role: string) => role === 'ADMIN' && auth.admin }) }))
const water: CounterpartTypeModel = { id: 'water', nameAr: 'مياه', isActive: true, revision: 1 }
const electricity: CounterpartTypeModel = { id: 'electricity', nameAr: 'كهرباء', isActive: false, revision: 3 }
const add = () => screen.getByRole('button', { name: 'إضافة نوع مقابل', exact: true })
const save = () => screen.getByRole('button', { name: 'حفظ نوع المقابل', exact: true })
const nameInput = () => screen.getByLabelText('اسم نوع المقابل')

beforeEach(() => {
  auth.admin = true
  vi.stubEnv('VITE_MEMO_BACKEND', 'spring')
  vi.spyOn(api, 'getCounterpartTypes').mockResolvedValue([water, electricity])
  vi.spyOn(api, 'createCounterpartType').mockResolvedValue(water)
  vi.spyOn(api, 'updateCounterpartType').mockResolvedValue(water)
  vi.spyOn(api, 'getCompanies').mockResolvedValue([])
  vi.spyOn(api, 'getFactories').mockResolvedValue([])
  vi.spyOn(api, 'getProductionLines').mockResolvedValue([])
  vi.spyOn(api, 'getNoteTypes').mockResolvedValue([])
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

describe('counterpart catalog management', () => {
  it('searches, filters and creates a normalized name, then reloads', async () => {
    render(<CounterpartCatalogPanel />)
    await screen.findByText('مياه', { exact: true })
    fireEvent.change(screen.getByLabelText('حالة النوع'), { target: { value: 'inactive' } })
    expect(screen.queryByText('مياه', { exact: true })).not.toBeInTheDocument()
    expect(screen.getByText('كهرباء', { exact: true })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('بحث باسم نوع المقابل'), { target: { value: 'مياه' } })
    expect(screen.getByText('لا توجد نتائج مطابقة.')).toBeInTheDocument()
    fireEvent.click(add())
    expect(save()).toBeDisabled()
    fireEvent.change(nameInput(), { target: { value: '  وقود  ' } })
    fireEvent.click(save())
    await waitFor(() => expect(api.createCounterpartType).toHaveBeenCalledWith({ nameAr: 'وقود', isActive: true }))
    await screen.findByText('تم حفظ نوع المقابل بنجاح.')
    expect(api.getCounterpartTypes).toHaveBeenCalledTimes(2)
  })

  it('renames and deactivates with the loaded revision, without deleting', async () => {
    render(<CounterpartCatalogPanel />)
    fireEvent.click(await screen.findByRole('button', { name: 'تعديل نوع المقابل مياه' }))
    fireEvent.change(nameInput(), { target: { value: 'مياه صناعية' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'فعال' }))
    fireEvent.click(save())
    await waitFor(() => expect(api.updateCounterpartType).toHaveBeenCalledWith('water', {
      nameAr: 'مياه صناعية', isActive: false, expectedRevision: 1,
    }))
    await screen.findByText('تم حفظ نوع المقابل بنجاح.')
  })

  it('blocks further mutation on a stale revision and reloads when dismissed', async () => {
    vi.mocked(api.updateCounterpartType).mockRejectedValueOnce(new ApiRequestError('تغيرت النسخة',409,null,null))
    render(<CounterpartCatalogPanel />)
    fireEvent.click(await screen.findByRole('button', { name: 'تعديل نوع المقابل مياه' }))
    fireEvent.click(save())
    await screen.findByRole('alert')
    expect(save()).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }))
    await waitFor(() => expect(api.getCounterpartTypes).toHaveBeenCalledTimes(2))
    expect(api.updateCounterpartType).toHaveBeenCalledTimes(1)
  })

  it('does not expose add on failed schema lookup and supports retry', async () => {
    vi.mocked(api.getCounterpartTypes).mockRejectedValueOnce(new ApiRequestError('ترحيل غير متاح',503,null,null))
    render(<CounterpartCatalogPanel />)
    await screen.findByText('ترحيل غير متاح')
    expect(add()).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'تحديث أنواع المقابل' }))
    await screen.findByText('مياه', { exact: true })
    expect(add()).toBeEnabled()
  })

  it('prevents duplicate submits and modal dismissal during a pending save', async () => {
    let finish!: (value: CounterpartTypeModel) => void
    vi.mocked(api.createCounterpartType).mockImplementationOnce(() => new Promise(resolve => { finish=resolve }))
    render(<CounterpartCatalogPanel />)
    await screen.findByText('مياه', { exact: true })
    fireEvent.click(add())
    fireEvent.change(nameInput(), { target: { value: 'وقود' } })
    fireEvent.click(save())
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'جارٍ الحفظ...' })).toBeDisabled()
    fireEvent.click(within(dialog).getByTitle('إغلاق'))
    expect(dialog).toBeInTheDocument()
    expect(api.createCounterpartType).toHaveBeenCalledTimes(1)
    finish(water)
    await screen.findByText('تم حفظ نوع المقابل بنجاح.')
  })

  it('mounts catalog lazily for a Spring administrator only', async () => {
    const first = render(<MasterDataPage />)
    await waitFor(() => expect(api.getNoteTypes).toHaveBeenCalled())
    expect(api.getCounterpartTypes).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'أنواع المقابل', exact: true }))
    await screen.findByText('مياه', { exact: true })
    first.unmount()
    auth.admin = false
    const second = render(<MasterDataPage />)
    expect(screen.queryByRole('button', { name: 'أنواع المقابل', exact: true })).not.toBeInTheDocument()
    second.unmount()
    auth.admin = true
    vi.stubEnv('VITE_MEMO_BACKEND', 'legacy')
    render(<MasterDataPage />)
    expect(screen.queryByRole('button', { name: 'أنواع المقابل', exact: true })).not.toBeInTheDocument()
  })
})
