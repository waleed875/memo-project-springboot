import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoLinksModal } from '../src/pages/memos/MemoLinksModal'
import { api } from '../src/services/api'
import type { NoteLinkCandidateModel, NoteSourceModel } from '../src/types/memo'

const snapshot = { updatedAt:'2026-12-09T10:00:00',sourceTypeCode:'ENTRY',canChange:true,linked:[] as NoteLinkCandidateModel[],candidates:[] as NoteLinkCandidateModel[] }
const saved: NoteSourceModel = { id:'source',noteId:'memo',sourceType:'Other',counterpartTypeId:'water',otherDescription:'مياه',updatedAt:'2026-12-09T11:00:00',exitReferences:[],invoices:[] }
const water = {id:'water',nameAr:'مياه',revision:3,isActive:true}
const open = (allowSourceChanges=true,allowChanges=true) => {
  const refresh=vi.fn()
  render(<MemoLinksModal isOpen noteId="memo" noteNumber="123" onClose={vi.fn()} allowChanges={allowChanges} allowSourceChanges={allowSourceChanges} onLinksChanged={refresh}/>)
  return refresh
}
beforeEach(()=>{
  vi.stubEnv('VITE_MEMO_BACKEND','spring')
  vi.spyOn(api,'getNoteLinkSnapshot').mockResolvedValue(snapshot)
  vi.spyOn(api,'getNoteSource').mockResolvedValue(null)
  vi.spyOn(api,'getNoteLinkCandidatePage').mockResolvedValue({items:[],page:1,pageSize:10,hasMore:false})
  vi.spyOn(api,'getCounterpartTypes').mockResolvedValue([water])
  vi.spyOn(api,'saveNoteSource').mockResolvedValue({message:'تم الحفظ'})
  vi.spyOn(api,'removeNoteSource').mockResolvedValue({message:'تمت الإزالة'})
  vi.spyOn(window,'confirm').mockReturnValue(true)
})
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllEnvs()})

describe('registered counterpart in existing memo link dialog',()=>{
  it('saves a registered type on an existing memo without any physical links and refreshes the saved label',async()=>{
    const refresh=open()
    fireEvent.click(await screen.findByRole('button',{name:'اختيار نوع مقابل من البيانات الأساسية'}))
    await screen.findByRole('option',{name:'مياه'})
    expect(screen.getByRole('button',{name:'حفظ نوع المقابل'})).toBeDisabled()
    fireEvent.change(screen.getByLabelText('نوع المقابل البديل'),{target:{value:'water'}})
    vi.mocked(api.getNoteSource).mockResolvedValue(saved)
    fireEvent.click(screen.getByRole('button',{name:'حفظ نوع المقابل'}))
    await waitFor(()=>expect(api.saveNoteSource).toHaveBeenCalledWith('memo',{sourceType:'Other',expectedSourceVersion:'absent',alternativeCounterpart:{id:'water',revision:3},exitReferences:[],invoices:[]}))
    await screen.findByText('مياه',{selector:'strong'})
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button',{name:'ربط المذكرة المحددة'})).not.toBeInTheDocument()
  })
  it('allows eligible owner source editing even when physical-link editing is not authorized',async()=>{
    vi.mocked(api.getNoteLinkSnapshot).mockResolvedValue({...snapshot,canChange:false})
    open(true,false)
    fireEvent.click(await screen.findByRole('button',{name:'اختيار نوع مقابل من البيانات الأساسية'}))
    expect(await screen.findByRole('option',{name:'مياه'})).toBeVisible()
    expect(screen.queryByRole('button',{name:'ربط المذكرة المحددة'})).not.toBeInTheDocument()
  })
  it('displays a saved counterpart read-only and does not request the catalog',async()=>{
    vi.mocked(api.getNoteSource).mockResolvedValue(saved)
    open(false,false)
    await screen.findByText('مياه',{selector:'strong'})
    expect(screen.queryByRole('button',{name:'تغيير نوع المقابل'})).not.toBeInTheDocument()
    expect(screen.queryByRole('button',{name:'إزالة نوع المقابل'})).not.toBeInTheDocument()
    expect(api.getCounterpartTypes).not.toHaveBeenCalled()
  })
  it('does not offer an alternative when a real linked memo exists',async()=>{
    vi.mocked(api.getNoteLinkSnapshot).mockResolvedValue({...snapshot,linked:[{noteId:'exit',noteNumber:'456',companyName:'شركة',noteTypeName:'إخراج',arrivalAt:'2026-12-09',status:'APPROVED',isLinked:true}]})
    open()
    await screen.findByText('ألغِ الروابط الفعلية صراحةً قبل تسجيل مقابل بديل.')
    expect(screen.queryByRole('button',{name:'اختيار نوع مقابل من البيانات الأساسية'})).not.toBeInTheDocument()
    expect(api.saveNoteSource).not.toHaveBeenCalled()
  })
  it('removes only the registered source with its exact version after confirmation',async()=>{
    vi.mocked(api.getNoteSource).mockResolvedValue(saved)
    const refresh=open()
    const remove=await screen.findByRole('button',{name:'إزالة نوع المقابل'})
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    fireEvent.click(remove)
    expect(api.removeNoteSource).not.toHaveBeenCalled()
    vi.mocked(api.getNoteSource).mockResolvedValue(null)
    fireEvent.click(remove)
    await waitFor(()=>expect(api.removeNoteSource).toHaveBeenCalledWith('memo','source:2026-12-09T11:00:00'))
    await screen.findByRole('button',{name:'اختيار نوع مقابل من البيانات الأساسية'})
    expect(refresh).toHaveBeenCalledTimes(1)
  })
  it('requires a fresh source snapshot after failed save',async()=>{
    vi.mocked(api.saveNoteSource).mockRejectedValueOnce(new Error('تغير المصدر'))
    open()
    fireEvent.click(await screen.findByRole('button',{name:'اختيار نوع مقابل من البيانات الأساسية'}))
    await screen.findByRole('option',{name:'مياه'})
    fireEvent.change(screen.getByLabelText('نوع المقابل البديل'),{target:{value:'water'}})
    fireEvent.click(screen.getByRole('button',{name:'حفظ نوع المقابل'}))
    await screen.findByText('تغير المصدر')
    expect(screen.queryByRole('button',{name:'حفظ نوع المقابل'})).not.toBeInTheDocument()
    expect(screen.queryByRole('button',{name:'اختيار نوع مقابل من البيانات الأساسية'})).not.toBeInTheDocument()
  })
})
