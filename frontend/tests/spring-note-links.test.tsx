import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoLinksModal } from '../src/pages/memos/MemoLinksModal'
import { api } from '../src/services/api'
import type { NoteLinkCandidateModel } from '../src/types/memo'

const revision = '2026-12-07T10:00:00'
const item = (noteId: string, noteNumber: string, isLinked: boolean): NoteLinkCandidateModel => ({
  noteId, noteNumber, companyName: 'شركة اختبار', noteTypeName: 'إخراج',
  arrivalAt: '2026-12-06', status: 'APPROVED', isLinked,
})
const old = item('old', '100', true)
const one = item('one', '101', false)
const two = item('two', '102', false)
const snapshot = { updatedAt: revision, sourceTypeCode: 'ENTRY', canChange: true, linked: [old], candidates: [one, two] }
const view = () => render(<MemoLinksModal isOpen noteId="source" allowChanges onClose={() => {}} />)
beforeEach(() => {
  vi.stubEnv('VITE_MEMO_BACKEND','spring')
  vi.spyOn(api,'getNoteLinkCandidatePage').mockImplementation(async (_id,_search,_type,_status,page,pageSize)=>({items:[one,two],page,pageSize,hasMore:false}))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

describe('Spring memo links', () => {
  it('adds two targets in one request preserving existing links and revision', async () => {
    vi.spyOn(api, 'getNoteLinkSnapshot').mockResolvedValue(snapshot)
    const sync = vi.spyOn(api, 'syncAdminNoteLinks').mockResolvedValue({
      id: 'source', relatedNoteIds: ['old','one','two'], updatedAt: revision, added: 2, removed: 0, message: 'ok',
    })
    view()
    for (const number of ['101','102']) {
      const cell = await screen.findByRole('cell', { name: number, exact: true })
      fireEvent.click(within(cell.closest('tr')!).getByRole('checkbox'))
    }
    fireEvent.click(screen.getByRole('button', { name: /ربط المذكرات المحددة/ }))
    await waitFor(() => expect(sync).toHaveBeenCalledWith('source', revision, ['old'], ['old','one','two']))
    expect(sync).toHaveBeenCalledTimes(1)
  })
  it('preserves selection across pages and filtering when adding existing memo links', async () => {
    const many=Array.from({length:12},(_,i)=>item('target-'+i,String(201+i),false))
    const getSnapshot=vi.spyOn(api,'getNoteLinkSnapshot').mockResolvedValue({...snapshot,candidates:[]})
    vi.mocked(api.getNoteLinkCandidatePage).mockImplementation(async (_id,search,_type,_status,page,pageSize)=>{const rows=many.filter(c=>c.noteNumber.includes(search));return {items:rows.slice((page-1)*pageSize,page*pageSize),page,pageSize,hasMore:rows.length>page*pageSize}})
    const sync=vi.spyOn(api,'syncAdminNoteLinks').mockResolvedValue({id:'source',relatedNoteIds:['old','target-0','target-10'],updatedAt:revision,added:2,removed:0,message:'ok'})
    view()
    const first=await screen.findByRole('cell',{name:'201',exact:true})
    expect(getSnapshot).toHaveBeenCalledWith('source',false)
    expect(api.getNoteLinkCandidatePage).toHaveBeenCalledWith('source','','','',1,10,expect.any(AbortSignal))
    fireEvent.click(within(first.closest('tr')!).getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button',{name:'التالي',exact:true}))
    const next=await screen.findByRole('cell',{name:'211',exact:true})
    fireEvent.click(within(next.closest('tr')!).getByRole('checkbox'))
    fireEvent.change(screen.getByPlaceholderText('تصفية المذكرات بالرقم أو المصنع...'),{target:{value:'211'}})
    await screen.findByRole('cell',{name:'211',exact:true})
    expect(api.getNoteLinkCandidatePage).toHaveBeenCalledWith('source','211','','',1,10,expect.any(AbortSignal))
    fireEvent.click(screen.getByRole('button',{name:/ربط المذكرات المحددة/}))
    await waitFor(()=>expect(sync).toHaveBeenCalledWith('source',revision,['old'],['old','target-0','target-10']))
  })
  it('does not erase other links when unlinking one target', async () => {
    vi.spyOn(api, 'getNoteLinkSnapshot').mockResolvedValue({ ...snapshot, linked: [old, { ...one, isLinked: true }], candidates: [two] })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const sync = vi.spyOn(api, 'syncAdminNoteLinks').mockResolvedValue({
      id: 'source', relatedNoteIds: ['one'], updatedAt: revision, added: 0, removed: 1, message: 'ok',
    })
    view()
    const cell = await screen.findByRole('cell', { name: '100', exact: true })
    fireEvent.click(within(cell.closest('tr')!).getByRole('button', { name: 'إلغاء الربط' }))
    await waitFor(() => expect(sync).toHaveBeenCalledWith('source', revision, ['old','one'], ['one']))
  })
  it('renders read-only links when server denies edits', async () => {
    vi.spyOn(api, 'getNoteLinkSnapshot').mockResolvedValue({ ...snapshot, canChange: false, candidates: [] })
    view()
    expect(await screen.findByRole('cell', { name: '100', exact: true })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'إلغاء الربط' })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })
  it('requires reload before repeating an ambiguous failed write', async () => {
    vi.spyOn(api, 'getNoteLinkSnapshot').mockResolvedValue(snapshot)
    const sync = vi.spyOn(api, 'syncAdminNoteLinks').mockRejectedValue(new Error('تغيرت الروابط'))
    view()
    const cell = await screen.findByRole('cell', { name: '101', exact: true })
    fireEvent.click(within(cell.closest('tr')!).getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'ربط المذكرة المحددة' }))
    expect(await screen.findByText('تغيرت الروابط')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'ربط المذكرة المحددة' })).not.toBeInTheDocument()
    expect(sync).toHaveBeenCalledTimes(1)
  })
})
