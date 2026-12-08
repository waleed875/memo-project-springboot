import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProtectedImagePreview, LocalImagePreview } from '../src/pages/memos/ProtectedImagePreview'
import { attachmentPreviewKind } from '../src/pages/memos/ProtectedAttachmentPreview'
import { api } from '../src/services/api'

const png = new Blob(['fixture'],{type:'image/png'})
beforeEach(()=>{
  vi.stubGlobal('URL',Object.assign(class extends URL {},{
    createObjectURL:vi.fn().mockReturnValue('blob:fixture'),
    revokeObjectURL:vi.fn(),
  }))
})
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals()})
describe('protected image preview',()=>{
  it('previews an unsaved image locally and releases its object URL',async()=>{
    const request=vi.spyOn(api,'getImagePreview')
    const file=new File(['fixture'],'local.png',{type:'image/png'})
    const view=render(<LocalImagePreview file={file}/>)
    await screen.findByAltText('local.png')
    expect(request).not.toHaveBeenCalled()
    expect(URL.createObjectURL).toHaveBeenCalledWith(file)
    view.unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:fixture')
  })
  it('loads raster images, zooms, rotates and revokes the object URL',async()=>{
    vi.spyOn(api,'getImagePreview').mockResolvedValue(png)
    const view=render(<ProtectedImagePreview noteId="memo" attachmentId="one" fileName="scan.png"/>)
    const img=await screen.findByAltText('scan.png')
    Object.defineProperties(img,{naturalWidth:{value:48},naturalHeight:{value:32}})
    fireEvent.load(img)
    expect(img).toHaveAttribute('data-image-ready','true')
    fireEvent.click(screen.getByRole('button',{name:'تكبير',exact:true}))
    expect(img.style.width).toBe('60px')
    fireEvent.click(screen.getByRole('button',{name:'تدوير الصورة'}))
    expect(img.style.transform).toContain('rotate(90deg)')
    view.unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:fixture')
  })
  it('aborts a stale fetch and never creates a URL for it',async()=>{
    let complete!:(value:Blob)=>void
    const request=vi.spyOn(api,'getImagePreview').mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve})).mockResolvedValueOnce(png)
    const view=render(<ProtectedImagePreview noteId="memo" attachmentId="one" fileName="one.png"/>)
    view.rerender(<ProtectedImagePreview noteId="memo" attachmentId="two" fileName="two.png"/>)
    expect(request.mock.calls[0][2].aborted).toBe(true)
    await waitFor(()=>expect(URL.createObjectURL).toHaveBeenCalledTimes(1))
    await act(async()=>complete(png))
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    expect(screen.queryByAltText('one.png')).not.toBeInTheDocument()
  })
  it('offers retry after denied or failed access',async()=>{
    vi.spyOn(api,'getImagePreview').mockRejectedValueOnce(new Error('لا تملك صلاحية الوصول')).mockResolvedValueOnce(png)
    render(<ProtectedImagePreview noteId="memo" attachmentId="one" fileName="one.png"/>)
    expect(await screen.findByRole('alert')).toHaveTextContent('صلاحية')
    fireEvent.click(screen.getByRole('button',{name:'إعادة محاولة المعاينة'}))
    await screen.findByAltText('one.png')
    expect(api.getImagePreview).toHaveBeenCalledTimes(2)
  })
  it('rejects HTML, SVG and forbidden responses and retains the invoice route',async()=>{
    const fetcher=vi.fn().mockResolvedValueOnce(new Response('<html>login</html>',{headers:{'Content-Type':'text/html'}}))
      .mockResolvedValueOnce(new Response('<svg/>',{headers:{'Content-Type':'image/svg+xml'}}))
      .mockResolvedValueOnce(new Response('',{status:403}))
    vi.stubGlobal('fetch',fetcher)
    const signal=new AbortController().signal
    await expect(api.getImagePreview('memo','one',signal)).rejects.toThrow('نوع المرفق')
    await expect(api.getImagePreview('memo','one',signal,true)).rejects.toThrow('نوع المرفق')
    await expect(api.getImagePreview('memo','one',signal)).rejects.toThrow('صلاحية')
    expect(fetcher).toHaveBeenNthCalledWith(2,'/api/internal/notes/memo/source/invoices/one/attachment?preview=true',{credentials:'same-origin',cache:'no-store',signal})
  })
  it('uses only supported raster types and keeps PDF distinct',()=>{
    expect(attachmentPreviewKind('scan.JPG')).toBe('image')
    expect(attachmentPreviewKind('scan.bmp')).toBe('image')
    expect(attachmentPreviewKind('scan.gif')).toBe('image')
    expect(attachmentPreviewKind('scan.pdf')).toBe('pdf')
    expect(attachmentPreviewKind('scan.tiff','image/tiff')).toBeNull()
    expect(attachmentPreviewKind('active.svg','image/svg+xml')).toBeNull()
  })
})
