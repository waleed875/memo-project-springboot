import { formatShortDate } from '../../services/format';
import { useEffect, useState } from 'react';
import { Modal } from '../../components/common/Modal';
import { api } from '../../services/api';
import { NOTE_STATUS_LABELS, normalizeNoteStatus, type NoteLinkCandidateModel, type FactoryModel } from '../../types/memo';
import { CounterpartReadOnlyPreview } from './CounterpartReadOnlyPreview';
import { LocalAttachmentPreview } from './LocalAttachmentPreview';

type Props={companyId:string;noteTypeId:string;companyName:string;sourceNumber?:string;factories?:FactoryModel[];excludedIds?:string[];maxSelected?:number;multi:boolean;transferEnabled:boolean;initial:NoteLinkCandidateModel[];initialPreview?:NoteLinkCandidateModel|null;embedded?:boolean;sourceFiles?:File[];sourceFileIndex?:number;onClose:()=>void;onApply:(items:NoteLinkCandidateModel[])=>void};
const emptyFilters={noteNumberSearch:'',targetType:'',factoryId:'',status:'',from:'',to:''};
export function CreateCounterpartPicker({companyId,noteTypeId,companyName,sourceNumber,factories,excludedIds=[],maxSelected=100,multi,transferEnabled,initial,initialPreview=null,embedded=false,sourceFiles=[],sourceFileIndex=0,onClose,onApply}:Props) {
  const [loadedFactories,setLoadedFactories]=useState<FactoryModel[]>([]);
  const [factoryError,setFactoryError]=useState(false);
  useEffect(()=>{
    if(factories!==undefined)return;
    let active=true;
    api.getFactories(companyId).then(rows=>{if(active)setLoadedFactories(rows.filter(f=>f.isActive));}).catch(()=>{if(active)setFactoryError(true);});
    return()=>{active=false;};
  },[companyId,factories]);
  const [filters,setFilters]=useState(emptyFilters);
  const [page,setPage]=useState(1);
  const [pageSize,setPageSize]=useState(10);
  const [items,setItems]=useState<NoteLinkCandidateModel[]>([]);
  const [selected,setSelected]=useState<NoteLinkCandidateModel[]>(initial);
  const [preview,setPreview]=useState<NoteLinkCandidateModel|null>(initialPreview);
  const [compare,setCompare]=useState(false);
  const [localIndex,setLocalIndex]=useState(sourceFileIndex);
  const localFile=sourceFiles[localIndex] ?? sourceFiles[0];
  const comparing=Boolean(compare && preview && localFile);
  const [hasMore,setHasMore]=useState(false);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [retry,setRetry]=useState(0);
  const invalidDate=Boolean(filters.from&&filters.to&&filters.from>filters.to);
  const update=(key:keyof typeof emptyFilters,value:string)=>{setFilters(old=>({...old,[key]:value}));setPage(1);setPreview(null);setItems([]);setHasMore(false);setLoading(true);};
  useEffect(()=>{
    const controller=new AbortController();
    setItems([]);setHasMore(false);setError('');setLoading(true);
    if(invalidDate){setLoading(false);return ()=>controller.abort();}
    const timer=setTimeout(async()=>{
      try {
        const data=await api.getCreateLinkCandidatePage(companyId,noteTypeId,filters,page,pageSize,controller.signal);
        if(!controller.signal.aborted){setItems(data.items);setHasMore(data.hasMore);}
      }catch{
        if(!controller.signal.aborted)setError('تعذر تحميل المذكرات المقابلة.');
      }finally{if(!controller.signal.aborted)setLoading(false);}
    },250);
    return()=>{clearTimeout(timer);controller.abort();};
  },[companyId,noteTypeId,filters,page,pageSize,retry,invalidDate]);
  const toggle=(c:NoteLinkCandidateModel)=>setSelected(old=>old.some(x=>x.noteId===c.noteId)?old.filter(x=>x.noteId!==c.noteId):multi?(old.length<maxSelected?[...old,c]:old):(maxSelected>0?[c]:old));
  const changePage=(p:number)=>{setPage(p);setPreview(null);setItems([]);setLoading(true);};
  return <Modal isOpen embedded={embedded} title="اختيار المذكرات المقابلة" closeLabel={embedded ? 'إغلاق مستعرض الربط' : undefined} maxWidth={preview ? 'full' : '6xl'} onClose={onClose}>
    <div className={preview ? `memo-link-workspace memo-link-workspace-active${comparing?' memo-link-workspace-comparing':''}` : 'memo-link-workspace'} dir="rtl">
      <div className="memo-link-list space-y-3 min-w-0">
      <p className="text-sm app-text-muted">{companyName} — اختر {multi?'مذكرة أو عدة مذكرات':'مذكرة واحدة'}؛ تبقى اختياراتك أثناء البحث والتنقل.</p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <label className="text-xs">رقم المذكرة<input className="w-full p-2 rounded border app-border app-surface app-text" aria-label="البحث عن مذكرة مقابلة" maxLength={100} value={filters.noteNumberSearch} onChange={e=>update('noteNumberSearch',e.target.value)}/></label>
        <label className="text-xs">نوع المذكرة<select className="w-full p-2 rounded border app-border app-surface app-text" aria-label="نوع المذكرة المقابلة" value={filters.targetType} onChange={e=>update('targetType',e.target.value)}><option value="">الأنواع المؤهلة</option><option value="ENTRY">إدخال</option><option value="EXIT">إخراج</option>{transferEnabled&&<option value="TRANSFER">مناقلة</option>}</select></label>
        <label className="text-xs">المصنع<select className="w-full p-2 rounded border app-border app-surface app-text" value={filters.factoryId} onChange={e=>update('factoryId',e.target.value)}><option value="">جميع المصانع</option>{(factories??loadedFactories).map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
        <label className="text-xs">الحالة<select className="w-full p-2 rounded border app-border app-surface app-text" value={filters.status} onChange={e=>update('status',e.target.value)}><option value="">جميع الحالات</option>{Object.entries(NOTE_STATUS_LABELS).map(([code,label])=><option key={code} value={code}>{label}</option>)}</select></label>
        <label className="text-xs">الورود من<input type="date" className="w-full p-2 rounded border app-border app-surface app-text" value={filters.from} onChange={e=>update('from',e.target.value)}/></label>
        <label className="text-xs">الورود إلى<input type="date" className="w-full p-2 rounded border app-border app-surface app-text" value={filters.to} onChange={e=>update('to',e.target.value)}/></label>
      </div>
      {factoryError&&<p role="status" className="text-xs app-text-muted">تعذر تحميل المصانع؛ ما زال البحث ببقية الفلاتر متاحاً.</p>}
      {invalidDate&&<p role="alert">تاريخ البداية يجب ألا يتجاوز تاريخ النهاية.</p>}
      {error&&<p role="alert">{error} <button type="button" className="central-btn" onClick={()=>setRetry(n=>n+1)}>إعادة المحاولة</button></p>}
      {loading&&<p role="status">جارٍ تحميل المذكرات المقابلة...</p>}
      {!loading&&!error&&!invalidDate&&!items.length&&<p className="app-text-muted text-sm">لا توجد نتائج متاحة. ابحث برقم المذكرة أو غيّر الفلاتر.</p>}
      <div className="overflow-auto max-h-96 border app-border rounded-lg"><table className="olive-data-table"><thead><tr><th>اختيار</th><th>رقم المذكرة</th><th>النوع</th><th>المصنع / الخط</th><th>الورود</th><th>الحالة</th><th>معاينة</th></tr></thead><tbody>{items.filter(c=>!excludedIds.includes(c.noteId)).map(c=><tr key={c.noteId}><td><input type={multi?'checkbox':'radio'} name="create-counterpart" aria-label={'اختيار مذكرة '+c.noteNumber} checked={selected.some(x=>x.noteId===c.noteId)} disabled={maxSelected===0||(multi&&selected.length>=maxSelected&&!selected.some(x=>x.noteId===c.noteId))} onChange={()=>toggle(c)}/></td><td className="font-bold">{c.noteNumber}{c.isInvoice?' — فاتورة':''}</td><td>{c.noteTypeName}</td><td>{[c.factoryName,c.productionLineName].filter(Boolean).join(' / ')||'—'}</td><td>{formatShortDate(c.arrivalAt)}</td><td>{NOTE_STATUS_LABELS[normalizeNoteStatus(c.status)]}</td><td><button type="button" className="central-btn" aria-label={'معاينة مذكرة '+c.noteNumber} aria-pressed={preview?.noteId===c.noteId} onClick={()=>setPreview(c)}>معاينة</button></td></tr>)}</tbody></table></div>
      <div className="flex flex-wrap items-center gap-2 text-xs"><button type="button" className="central-btn" disabled={page===1||loading} onClick={()=>changePage(page-1)}>السابق</button><span>الصفحة {page}</span><button type="button" className="central-btn" disabled={!hasMore||loading||page>=10000} onClick={()=>changePage(page+1)}>التالي</button><label>عدد النتائج <select aria-label="عدد النتائج في الصفحة" className="app-surface border app-border rounded p-1" value={pageSize} onChange={e=>{setPageSize(Number(e.target.value));changePage(1)}}><option>10</option><option>20</option></select></label></div>
      <section className="border app-border rounded-lg p-3 space-y-2"><h3 className="font-bold text-sm">المذكرات المحددة ({selected.length} من {multi?maxSelected:Math.min(1,maxSelected)})</h3><div className="flex flex-wrap gap-2 max-h-28 overflow-y-auto">{selected.map(c=><button type="button" className="central-btn" key={c.noteId} aria-label={'إزالة مذكرة '+c.noteNumber} onClick={()=>toggle(c)}>{c.noteNumber} ×</button>)}</div></section>
      <div className="flex justify-end gap-2"><button type="button" className="central-btn" onClick={onClose}>إلغاء</button><button type="button" className="btn-primary rounded-lg px-4 py-2" onClick={()=>onApply(selected)}>تأكيد الاختيار ({selected.length})</button></div>
      </div>
      {preview && <aside className="memo-link-preview min-w-0 space-y-2" aria-label="مساحة معاينة المقابل">
        {embedded && <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="central-btn" aria-pressed={comparing} disabled={!localFile} onClick={()=>setCompare(value=>!value)}>
            {comparing?'العودة إلى معاينة المقابل':'مقارنة المرفقين'}
          </button>
          {!localFile && <span className="text-xs app-text-muted">أضف مرفقاً للمذكرة الأساسية لتتمكن من المقارنة.</span>}
        </div>}
        <div className={comparing?'memo-comparison-grid':''}>
          {comparing && localFile && <section className="memo-comparison-local rounded-xl border app-border app-surface p-3 space-y-2 min-w-0" aria-label="المرفق الأساسي للمقارنة">
            <h3 className="text-sm font-bold app-text">المذكرة الأساسية {sourceNumber?.trim() ? 'رقم '+sourceNumber.trim() : ''}</h3>
            <p className="text-xs app-text-muted">معاينة محلية — لا يرفع الملف قبل الحفظ.</p>
            <label className="block text-xs app-text">المرفق الأساسي
              <select className="block w-full rounded border app-border app-surface app-text p-2 mt-1" value={sourceFiles.indexOf(localFile)} onChange={event=>setLocalIndex(Number(event.target.value))}>
                {sourceFiles.map((file,index)=><option key={index} value={index}>{index+1}. {file.name}</option>)}
              </select>
            </label>
            <LocalAttachmentPreview key={sourceFiles.indexOf(localFile)} file={localFile}/>
          </section>}
          <CounterpartReadOnlyPreview embedded candidate={preview} sourceNumber={sourceNumber} onClose={()=>{setCompare(false);setPreview(null);}}/>
        </div>
      </aside>}
    </div>
  </Modal>;
}
