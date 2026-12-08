import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { LineErrorsPanel } from '../src/dashboard/company/LineErrorsPanel'
import type { DashboardFilters, DashboardLineErrors } from '../src/types/dashboard'

const { getLineErrors }=vi.hoisted(()=>({getLineErrors:vi.fn()}))
vi.mock('../src/services/api',()=>({api:{getLineErrors}}))
const filters: DashboardFilters={companyId:'c1',factoryId:'',productionLineId:'',noteTypeId:'',status:'',dateBasis:'ArrivalDate',from:'2026-01-01',to:'2026-01-31'}
const line=(lineId:string,factoryName:string,overrides:Partial<DashboardLineErrors['lines'][number]>={})=>({
  companyId:'c1',factoryId:factoryName,lineId,lineName:'خط 1',factoryName,noteCount:4,reviewedItems:8,errorItems:2,unreviewedItems:1,
  topErrors:[{fieldId:'f1',fieldName:'خطأ الوزن',label:'خطأ الوزن',sampleSize:4,errorCount:2,errorRate:50}],...overrides
})
const data:DashboardLineErrors={effectiveFilters:{companyId:'c1',from:filters.from,to:filters.to,dateBasis:filters.dateBasis},minSample:1,
  lines:[line('a','معمل أ'),line('b','معمل ب',{topErrors:[{fieldId:'f2',fieldName:'خطأ التغليف',label:'خطأ التغليف',sampleSize:2,errorCount:2,errorRate:100}]}),
    line('clean','معمل ج',{errorItems:0,topErrors:[]}),line('empty','معمل د',{noteCount:0,reviewedItems:0,errorItems:0,unreviewedItems:0,topErrors:[]})]}
afterEach(()=>{cleanup();vi.resetAllMocks()})
describe('LineErrorsPanel',()=>{
  it('separates identical line names and distinguishes no errors from no data',async()=>{
    getLineErrors.mockResolvedValue(data)
    render(<LineErrorsPanel filters={filters} refreshKey="1"/>)
    const a=await screen.findByRole('article',{name:'معمل أ — خط 1'})
    const b=screen.getByRole('article',{name:'معمل ب — خط 1'})
    expect(within(a).getByText('خطأ الوزن')).toBeInTheDocument()
    expect(within(a).getByText('50%')).toBeInTheDocument()
    expect(within(a).queryByText('خطأ التغليف')).not.toBeInTheDocument()
    expect(within(b).getByText('خطأ التغليف')).toBeInTheDocument()
    expect(screen.getByText('لا توجد أخطاء في العينة المراجعة.')).toBeInTheDocument()
    expect(screen.getByText('لا توجد مذكرات في الفترة المحددة.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('الحد الأدنى للعينة'),{target:{value:'5'}})
    await waitFor(()=>expect(getLineErrors).toHaveBeenLastCalledWith(filters,5,expect.any(AbortSignal)))
  })
  it('never retains a prior company ranking after scope changes, rejects mismatched response',async()=>{
    getLineErrors.mockResolvedValueOnce(data)
    let resolveNext:(result:DashboardLineErrors)=>void=()=>{}
    getLineErrors.mockImplementationOnce(()=>new Promise<DashboardLineErrors>(resolve=>{resolveNext=resolve}))
    const {rerender}=render(<LineErrorsPanel filters={filters} refreshKey="1"/>)
    await screen.findByText('خطأ الوزن')
    rerender(<LineErrorsPanel filters={{...filters,companyId:'c2'}} refreshKey="1"/>)
    expect(screen.queryByText('خطأ الوزن')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toBeInTheDocument()
    resolveNext(data)
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذر تحميل أخطاء خطوط الإنتاج')
    expect(screen.queryByText('خطأ الوزن')).not.toBeInTheDocument()
  })
})
