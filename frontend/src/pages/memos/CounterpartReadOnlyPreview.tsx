import { formatShortDate } from '../../services/format';
import { useEffect, useState } from 'react';
import { api, ApiRequestError } from '../../services/api';
import { NOTE_STATUS_LABELS, normalizeNoteStatus, type NoteModel, type NoteAttachmentModel, type NoteLinkCandidateModel } from '../../types/memo';
import { ProtectedAttachmentPreview, attachmentPreviewKind } from './ProtectedAttachmentPreview';

const valueLabels = ['غير مدقق','صحيح','غير صحيح','مفقود','غير واضح','غير مكتمل','لا ينطبق'];

export function CounterpartReadOnlyPreview({candidate, onClose}: {candidate: NoteLinkCandidateModel; onClose: () => void}) {
  return <PreviewContent key={candidate.noteId} candidate={candidate} onClose={onClose}/>;
}
function PreviewContent({candidate,onClose}: {candidate: NoteLinkCandidateModel; onClose: () => void}) {
  const [note,setNote]=useState<NoteModel|null>(null);
  const [error,setError]=useState('');
  const [attempt,setAttempt]=useState(0);
  const [attachments,setAttachments]=useState<NoteAttachmentModel[]>([]);
  const [links,setLinks]=useState<NoteLinkCandidateModel[]>([]);
  const [attachmentError,setAttachmentError]=useState(false);
  const [linksError,setLinksError]=useState(false);
  const [loading,setLoading]=useState(true);
  const [attachmentPreview,setAttachmentPreview]=useState<NoteAttachmentModel|null>(null);
  useEffect(()=>{
    let active=true;
    setLoading(true);setNote(null);setError('');setAttachments([]);setLinks([]);setAttachmentPreview(null);setAttachmentError(false);setLinksError(false);
    void (async()=>{
      try {
        const result=await api.getNote(candidate.noteId);
        if(!active)return;
        setNote(result);
        const [a,l]=await Promise.allSettled([api.getNoteAttachments(candidate.noteId),api.getNoteLinkSnapshot(candidate.noteId,false).then(snapshot=>snapshot.linked)]);
        if(!active)return;
        if(a.status==='fulfilled')setAttachments(a.value);else setAttachmentError(true);
        if(l.status==='fulfilled')setLinks(l.value);else setLinksError(true);
      } catch(e) {
        if(active)setError(e instanceof ApiRequestError && e.status===403?'لا تملك صلاحية قراءة التفاصيل والمرفقات لهذه المذكرة.':'تعذر تحميل تفاصيل المذكرة.');
      } finally {if(active)setLoading(false);}
    })();
    return()=>{active=false};
  },[candidate.noteId,attempt]);
  const metadata=[['الشركة',candidate.companyName],['النوع',candidate.noteTypeName],['المصنع',candidate.factoryName],['خط الإنتاج',candidate.productionLineName],['الكتابة',formatShortDate(candidate.writingDate)],['الورود',formatShortDate(candidate.arrivalAt)],['الحالة',NOTE_STATUS_LABELS[normalizeNoteStatus(candidate.status)]]];
  return <section className="rounded-xl border app-border app-surface p-3 space-y-3" aria-label="معاينة المذكرة المقابلة">
    <div className="flex justify-between items-center gap-2"><h3 className="font-bold app-text">معاينة المذكرة رقم {candidate.noteNumber}</h3><button type="button" className="central-btn" onClick={onClose}>إغلاق المعاينة</button></div>
    <p className="text-xs app-text-muted">للقراءة فقط — لا يُحفظ أي رابط من هذه المعاينة.</p>
    <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">{metadata.map(([label,value])=><div key={label}><dt className="app-text-muted">{label}</dt><dd className="font-semibold break-words">{value||'—'}</dd></div>)}</dl>
    {loading&&<p role="status">جارٍ تحميل التفاصيل...</p>}
    {error&&<div role="alert" className="text-sm">{error} <button type="button" className="central-btn" onClick={()=>setAttempt(n=>n+1)}>إعادة المعاينة</button></div>}
    {note&&<>
      <dl className="grid grid-cols-2 gap-3 text-xs"><div><dt className="app-text-muted">مدخل البيانات</dt><dd>{note.createdByName||'—'}</dd></div><div><dt className="app-text-muted">المدقق</dt><dd>{note.reviewerName||'—'}</dd></div><div><dt className="app-text-muted">ملاحظات المذكرة</dt><dd className="whitespace-pre-wrap break-words">{note.notes||'—'}</dd></div><div><dt className="app-text-muted">سبب الإرجاع</dt><dd className="whitespace-pre-wrap break-words">{note.returnReason||'—'}</dd></div></dl>
      <h4 className="font-bold text-sm">بنود التدقيق</h4>
      <div className="max-h-56 overflow-auto"><table className="olive-data-table"><thead><tr><th>البند</th><th>النتيجة</th><th>الملاحظة</th></tr></thead><tbody>{(note.fieldValues||[]).map(f=><tr key={f.id||f.fieldId}><td>{f.fieldName}</td><td>{valueLabels[f.fieldValue]||String(f.fieldValue)}</td><td>{f.inactiveReason||'—'}</td></tr>)}</tbody></table>{!note.fieldValues?.length&&<p className="p-2 text-xs app-text-muted">لا توجد بنود مسجلة.</p>}</div>
      <h4 className="font-bold text-sm">المذكرات المرتبطة</h4>
      {!loading&&(linksError?<p role="alert">تعذر قراءة الروابط وفق الصلاحيات الحالية.</p>:links.length?<ul className="text-sm space-y-1">{links.map(l=><li key={l.noteId}>{l.noteNumber} — {l.noteTypeName}</li>)}</ul>:<p className="text-xs app-text-muted">لا توجد روابط ظاهرة.</p>)}
      <h4 className="font-bold text-sm">المرفقات الأصلية</h4>
      {!loading&&(attachmentError?<p role="alert">تعذر قراءة المرفقات.</p>:attachments.length?<div className="flex flex-wrap gap-2">{attachments.map(a=><div key={a.id} className="flex items-center gap-2"><button type="button" className="central-btn" disabled={!attachmentPreviewKind(a.fileName,a.contentType)} onClick={()=>setAttachmentPreview(a)}>{a.fileName} — {attachmentPreviewKind(a.fileName,a.contentType)?'معاينة':'معاينة غير مدعومة'}</button><a className="underline text-xs" href={api.getAttachmentUrl(candidate.noteId,a.id,true)} download={a.fileName}>تنزيل</a></div>)}</div>:<p className="text-xs app-text-muted">لا توجد مرفقات متاحة.</p>)}
      {attachmentPreview&&<div className="space-y-2"><button type="button" className="central-btn" onClick={()=>setAttachmentPreview(null)}>إغلاق معاينة المرفق</button><ProtectedAttachmentPreview noteId={candidate.noteId} attachmentId={attachmentPreview.id} fileName={attachmentPreview.fileName} contentType={attachmentPreview.contentType}/></div>}
    </>}
  </section>;
}
