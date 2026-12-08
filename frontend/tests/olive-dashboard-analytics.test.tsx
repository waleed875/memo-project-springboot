import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OliveDashboardAnalytics } from '../src/components/layout/OliveDashboardAnalytics'
import { api } from '../src/services/api'
import type { DashboardSnapshot, DashboardLineErrors } from '../src/types/dashboard'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('ivory/olive dashboard data binding', () => {
  it('renders real monthly counts, null efficiency until company selection, and scoped line rankings', async () => {
    vi.spyOn(api, 'getLookups').mockResolvedValue({
      companies: [{ id: 'c', name: 'شركة الاختبار' }],
      factories: [{ id: 'f', companyId: 'c', name: 'المعمل الأول' }, { id: 'g', companyId: 'c', name: 'المعمل الثاني' }],
      productionLines: [], noteTypes: [],
    })
    const snapshot = vi.spyOn(api, 'getSnapshot').mockImplementation(async filters => ({
      isHealthy: true, monthlyActivity: [{ month: '2026-11', monthLabel: 'تشرين الثاني', count: 17 }],
      fieldQuality: { accuracyRate: 94 },
      companyMetrics: filters.companyId ? { linkEfficiencyPercentage: 70, itemQualityPercentage: 90 } : null,
    } as DashboardSnapshot))
    const lines = vi.spyOn(api, 'getLineErrors').mockResolvedValue({
      effectiveFilters: {companyId:'c',from:null,to:null,dateBasis:'ArrivalDate'}, minSample:1,
      lines: [
        {companyId:'c',factoryId:'f',factoryName:'المعمل الأول',lineId:'a',lineName:'خط أ',noteCount:4,reviewedItems:10,errorItems:2,unreviewedItems:0,topErrors:[]},
        {companyId:'c',factoryId:'g',factoryName:'المعمل الثاني',lineId:'b',lineName:'خط ب',noteCount:4,reviewedItems:10,errorItems:5,unreviewedItems:0,topErrors:[]},
      ],
    } satisfies DashboardLineErrors)
    render(<OliveDashboardAnalytics />)
    await screen.findByTitle('تشرين الثاني: 17')
    expect(screen.getByText('اختر شركة لعرض كفاءة الآليات')).toBeInTheDocument()
    expect(lines).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('الشركة'), {target:{value:'c'}})
    await screen.findByText('70%')
    expect(await screen.findByText('خط ب')).toBeInTheDocument()
    expect(lines).toHaveBeenCalledWith(expect.objectContaining({companyId:'c'}),1,expect.any(AbortSignal))
    fireEvent.change(screen.getByLabelText('المعمل'), {target:{value:'f'}})
    await waitFor(() => expect(snapshot).toHaveBeenLastCalledWith(expect.objectContaining({companyId:'c',factoryId:'f'}),expect.any(AbortSignal)))
    await screen.findByText('خط أ')
    expect(screen.queryByText('خط ب')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('من تاريخ'), {target:{value:'2026-12-08'}})
    fireEvent.change(screen.getByLabelText('إلى تاريخ'), {target:{value:'2026-12-01'}})
    await screen.findByText('تاريخ البداية يجب ألا يتجاوز تاريخ النهاية.')
    expect(screen.queryByText('70%')).not.toBeInTheDocument()
  })

  it('does not present failed snapshot as zero metrics', async () => {
    vi.spyOn(api,'getLookups').mockResolvedValue({companies:[],factories:[],productionLines:[],noteTypes:[]})
    vi.spyOn(api,'getSnapshot').mockRejectedValue(new Error('offline'))
    render(<OliveDashboardAnalytics />)
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذر تحميل التحليلات')
    expect(screen.queryByText('0%')).not.toBeInTheDocument()
  })
})
