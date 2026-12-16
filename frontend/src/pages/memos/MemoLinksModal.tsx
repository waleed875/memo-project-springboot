import { formatShortDate } from '../../services/format';
import React, { useEffect, useState, useCallback, useRef } from 'react';
import { CounterpartReadOnlyPreview } from './CounterpartReadOnlyPreview';
import { Modal } from '../../components/common/Modal';
import { api } from '../../services/api';
import { NOTE_STATUS_LABELS, normalizeNoteStatus, type NoteLinkCandidateModel, type NoteStatus, type NoteSourceModel, type CounterpartTypeModel } from '../../types/memo';

interface MemoLinksModalProps {
  isOpen: boolean;
  onClose: () => void;
  noteId: string;
  noteNumber?: string;
  allowChanges?: boolean;
  allowSourceChanges?: boolean;
  onViewNote?: (targetNoteId: string) => void;
  onLinksChanged?: () => void;
}

export const MemoLinksModal: React.FC<MemoLinksModalProps> = (props) => {
  if (!props.isOpen || !props.noteId) return null;
  return <MemoLinksContent key={props.noteId} {...props} />;
};

const MemoLinksContent: React.FC<MemoLinksModalProps> = ({
  isOpen,
  onClose,
  noteId,
  noteNumber,
  allowChanges = false,
  allowSourceChanges = false,
  onViewNote,
  onLinksChanged,
}) => {
  const [loading, setLoading] = useState(false);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [linkedNotes, setLinkedNotes] = useState<NoteLinkCandidateModel[]>([]);
  const [candidates, setCandidates] = useState<NoteLinkCandidateModel[]>([]);
  const [preview, setPreview] = useState<{candidate:NoteLinkCandidateModel;linked:boolean}|null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [candidatePage,setCandidatePage]=useState(1);
  const [candidatePageSize,setCandidatePageSize]=useState(10);
  const [candidateStatus,setCandidateStatus]=useState('');
  const [candidateType,setCandidateType]=useState('');
  const [candidateLoading,setCandidateLoading]=useState(false);
  const [candidateError,setCandidateError]=useState(false);
  const [candidateMore,setCandidateMore]=useState(false);
  const [candidateRetry,setCandidateRetry]=useState(0);
  const [selectedLabels,setSelectedLabels]=useState<Record<string,NoteLinkCandidateModel>>({});
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<string[]>([]);

  const spring = import.meta.env.VITE_MEMO_BACKEND === 'spring';
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof api.getNoteLinkSnapshot>> | null>(null);
  const [source, setSource] = useState<NoteSourceModel | null | undefined>(undefined);
  const [sourceError, setSourceError] = useState('');
  const [alternativeMode, setAlternativeMode] = useState(false);
  const [catalog, setCatalog] = useState<CounterpartTypeModel[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [alternativeId, setAlternativeId] = useState('');
  const generation = useRef(0);
  const writeLock = useRef(false);
  const editable = allowChanges && (!spring || snapshot?.canChange === true);
  const entry = spring && snapshot?.sourceTypeCode === 'ENTRY';
  const registeredAlternative = Boolean(source?.counterpartTypeId);
  const canSelectAlternative = entry && allowSourceChanges && source !== undefined && !sourceError &&
    linkedNotes.length === 0 && (!source || source.sourceType === 'Other');
  const physicalEditable = editable && !alternativeMode && !registeredAlternative;
  const isMultiSelect = spring ? (snapshot?.sourceTypeCode === 'ENTRY' || snapshot?.sourceTypeCode === 'TRANSFER') :
    candidates.some((c) => c.noteTypeName.includes('إخراج') || c.noteTypeName.toUpperCase().includes('EXIT')) ||
    linkedNotes.some((l) => l.noteTypeName.includes('إخراج') || l.noteTypeName.toUpperCase().includes('EXIT'));

  const fetchLinksData = useCallback(async () => {
    if (!noteId) return;
    const request = ++generation.current;
    setLoading(true);
    setError(null);
    setSnapshot(null);
    setSource(undefined);
    setSourceError('');
    setAlternativeMode(false);
    setAlternativeId('');
    setPreview(null);
    setCandidatePage(1);
    setCandidateLoading(false);
    setCandidateError(false);
    setCandidateMore(false);
    setSelectedLabels({});
    setLinkedNotes([]);
    setCandidates([]);
    setSelectedCandidateIds([]);
    try {
      if (spring) {
        const next = await api.getNoteLinkSnapshot(noteId,false);
        if (request !== generation.current) return;
        setSnapshot(next);
        setLinkedNotes(next.linked);
        // A separate versioned source read keeps the physical-link API unchanged.
        if (next.sourceTypeCode === 'ENTRY') {
          try {
            const value = await api.getNoteSource(noteId);
            if (request !== generation.current) return;
            if (value && (value.noteId !== noteId || !value.id || !value.updatedAt)) throw new Error('تعذر التحقق من نسخة المصدر.');
            setSource(value);
          } catch (err) {
            if (request === generation.current) setSourceError(err instanceof Error ? err.message : 'تعذر تحميل المقابل المسجل.');
          }
        }
        return;
      }
      // 1. Fetch currently linked note(s)
      const linked = await api.getLinkCandidates(noteId, false);
      if (request !== generation.current) return;
      setLinkedNotes(linked);

      // 2. If changes are allowed, fetch candidate notes for linking
      if (allowChanges) {
        const allCandidates = await api.getLinkCandidates(noteId, true);
        // Exclude notes that are already linked
        if (request === generation.current) setCandidates(allCandidates.filter((c) => !c.isLinked));
      }
    } catch (err: unknown) {
      if (request !== generation.current) return;
      console.error('Failed to load note links', err);
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات ربط المذكرات.');
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [noteId, allowChanges, spring]);

  useEffect(() => {
    if (isOpen && noteId) {
      setSelectedCandidateIds([]);
      setSuccessMessage(null);
      fetchLinksData();
    }
    return () => { ++generation.current; };
  }, [isOpen, noteId, fetchLinksData]);

  useEffect(()=>{
    if(!spring||!physicalEditable||loading||!snapshot)return;
    const controller=new AbortController();
    setCandidates([]);setCandidateLoading(true);setCandidateError(false);setCandidateMore(false);
    const timer=setTimeout(async()=>{
      try{
        const result=await api.getNoteLinkCandidatePage(noteId,searchQuery,candidateType,candidateStatus,candidatePage,candidatePageSize,controller.signal);
        if(!controller.signal.aborted){setCandidates(result.items);setCandidateMore(result.hasMore);}
      }catch{
        if(!controller.signal.aborted)setCandidateError(true);
      }finally{if(!controller.signal.aborted)setCandidateLoading(false);}
    },200);
    return()=>{clearTimeout(timer);controller.abort();};
  },[spring,physicalEditable,loading,snapshot,noteId,searchQuery,candidateType,candidateStatus,candidatePage,candidatePageSize,candidateRetry]);

  useEffect(() => {
    if (!alternativeMode || !canSelectAlternative) return;
    const controller = new AbortController();
    setCatalog([]); setCatalogLoading(true); setCatalogError(''); setAlternativeId('');
    api.getCounterpartTypes(false, controller.signal).then(rows => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(rows) || rows.some(row => !row || typeof row.id !== 'string' ||
        typeof row.nameAr !== 'string' || row.isActive !== true || !Number.isSafeInteger(row.revision) || row.revision < 1))
        throw new Error('استجابة أنواع المقابل غير صالحة.');
      setCatalog(rows);
    }).catch(err => {
      if (!controller.signal.aborted) setCatalogError(err instanceof Error ? err.message : 'تعذر تحميل أنواع المقابل.');
    }).finally(() => { if (!controller.signal.aborted) setCatalogLoading(false); });
    return () => controller.abort();
  }, [alternativeMode, canSelectAlternative, noteId, catalogRetry]);

  const changeAlternative = async (remove: boolean) => {
    if (!canSelectAlternative || loading || writeLock.current || selectedCandidateIds.length) return;
    const selected = catalog.find(item => item.id === alternativeId);
    if (remove) {
      if (!source?.counterpartTypeId || !window.confirm('هل تريد إزالة نوع المقابل المسجل؟ سيؤثر ذلك على كفاءة الآليات.')) return;
    } else {
      if (!alternativeMode || catalogLoading || catalogError || !selected) return;
      if (source && !window.confirm('هل تريد استبدال المصدر الحالي بنوع المقابل المحدد؟')) return;
    }
    const version = source ? source.id + ':' + source.updatedAt : 'absent';
    writeLock.current = true;
    setLinking(true); setError(null); setSuccessMessage(null);
    try {
      if (remove) await api.removeNoteSource(noteId, version);
      else await api.saveNoteSource(noteId, {
        sourceType: 'Other', expectedSourceVersion: version,
        alternativeCounterpart: { id: selected!.id, revision: selected!.revision },
        exitReferences: [], invoices: [],
      });
      await fetchLinksData();
      setSuccessMessage(remove ? 'تمت إزالة نوع المقابل.' : 'تم تسجيل نوع المقابل بنجاح.');
      onLinksChanged?.();
    } catch (err) {
      // A conflict or ambiguous write requires a new source snapshot before retry.
      setSource(undefined); setAlternativeMode(false);
      setSourceError('حدّث القائمة للتحقق من المصدر قبل إعادة المحاولة.');
      setError(err instanceof Error ? err.message : 'تعذر حفظ نوع المقابل.');
    } finally {
      writeLock.current = false;
      setLinking(false);
    }
  };
  const close = () => { if (!writeLock.current) onClose(); };
  const resetPage=(page:number)=>{
    setCandidatePage(page);
    if(spring){setCandidates([]);setCandidateLoading(true);setCandidateMore(false);}
    setPreview(null);
  };

  const toggleCandidate = (candId: string) => {
    if(linking||candidateLoading)return;
    const item=candidates.find(c=>c.noteId===candId);
    if(item)setSelectedLabels(prev=>({...prev,[candId]:item}));
    if (isMultiSelect) {
      setSelectedCandidateIds((prev) =>
        prev.includes(candId) ? prev.filter((id) => id !== candId) : prev.length+linkedNotes.length<100 ? [...prev, candId] : prev
      );
    } else {
      if (!linkedNotes.length) setSelectedCandidateIds([candId]);
    }
  };

  const toggleSelectAll = () => {
    if(linking||candidateLoading)return;
    setSelectedLabels(prev=>({...prev,...Object.fromEntries(visibleCandidates.map(c=>[c.noteId,c]))}));
    setSelectedCandidateIds(prev => {
      const ids = visibleCandidates.map(c=>c.noteId);
      if (ids.every(id=>prev.includes(id))) return prev.filter(id=>!ids.includes(id));
      return [...new Set([...prev,...ids])].slice(0,Math.max(0,100-linkedNotes.length));
    });
  };

  const handleLink = async () => {
    if (!physicalEditable || loading || candidateLoading || candidateError || writeLock.current || selectedCandidateIds.length === 0) return;
    writeLock.current = true;
    setLinking(true);
    setError(null);
    setSuccessMessage(null);
    try {
      if (spring && snapshot) {
        const before = snapshot.linked.map(item => item.noteId);
        const desired = [...new Set([...before, ...selectedCandidateIds])];
        await api.syncAdminNoteLinks(noteId, snapshot.updatedAt, before, desired);
      } else {
        await api.linkNotes(noteId, selectedCandidateIds);
      }
      setSuccessMessage(
        selectedCandidateIds.length > 1
          ? `تم ربط ${selectedCandidateIds.length} مذكرات بنجاح.`
          : 'تم ربط المذكرتين بنجاح.'
      );
      setSelectedCandidateIds([]);
      await fetchLinksData();
      onLinksChanged?.();
    } catch (err: unknown) {
      if (spring) setSnapshot(null);
      setError(err instanceof Error ? err.message : 'فشل ربط المذكرة.');
    } finally {
      writeLock.current = false;
      setLinking(false);
    }
  };

  const handleUnlink = async (relatedNoteId: string, targetNumber: string) => {
    if (!editable || loading || writeLock.current) return;
    if (!window.confirm(`هل أنت متأكد من إلغاء الربط بالمذكرة رقم ${targetNumber}؟`)) return;
    writeLock.current = true;
    setLinking(true);
    setError(null);
    setSuccessMessage(null);
    try {
      if (spring && snapshot) {
        const before = snapshot.linked.map(item => item.noteId);
        await api.syncAdminNoteLinks(noteId, snapshot.updatedAt, before, before.filter(id => id !== relatedNoteId));
      } else {
        await api.unlinkNotes(noteId, relatedNoteId);
      }
      setSuccessMessage('تم إلغاء ربط المذكرة بنجاح.');
      await fetchLinksData();
      onLinksChanged?.();
    } catch (err: unknown) {
      if (spring) setSnapshot(null);
      setError(err instanceof Error ? err.message : 'فشل إلغاء الربط.');
    } finally {
      writeLock.current = false;
      setLinking(false);
    }
  };

  const getStatusBadge = (s: unknown) => {
    const normalized = normalizeNoteStatus(s);
    const map: Record<NoteStatus, { label: string; cls: string }> = {
      APPROVED: { label: 'معتمدة', cls: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400' },
      RETURNED_FOR_CORRECTION: { label: 'معادة للتصحيح', cls: 'bg-rose-500/15 border-rose-500/30 text-rose-400' },
      UNDER_REVIEW: { label: 'قيد المراجعة', cls: 'bg-blue-500/15 border-blue-500/30 text-blue-400' },
      NEEDS_REVIEW: { label: 'بانتظار المراجعة', cls: 'bg-indigo-500/15 border-indigo-500/30 text-indigo-400' },
      DRAFT: { label: 'مسودة', cls: 'bg-amber-500/15 border-amber-500/30 text-amber-400' },
      COMPLETE: { label: 'مكتملة', cls: 'bg-teal-500/15 border-teal-500/30 text-teal-400' },
      HAS_ERRORS: { label: 'تحوي أخطاء', cls: 'bg-orange-500/15 border-orange-500/30 text-orange-400' },
    };
    const item = map[normalized] || { label: String(s), cls: 'bg-slate-500/15 border-slate-500/30 text-slate-400' };
    return (
      <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium border ${item.cls}`}>
        {item.label}
      </span>
    );
  };

  const filteredCandidates = spring ? candidates : candidates.filter((c) => {
    if(candidateStatus && normalizeNoteStatus(c.status)!==candidateStatus)return false;
    if(candidateType && c.noteTypeName!==candidateType)return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      c.noteNumber.toLowerCase().includes(q) ||
      c.noteTypeName.toLowerCase().includes(q) ||
      (c.factoryName && c.factoryName.toLowerCase().includes(q)) ||
      (c.productionLineName && c.productionLineName.toLowerCase().includes(q))
    );
  });

  const candidatePageCount=Math.max(1,Math.ceil(filteredCandidates.length/candidatePageSize));
  const currentCandidatePage=spring?candidatePage:Math.min(candidatePage,candidatePageCount);
  const visibleCandidates=spring?candidates:filteredCandidates.slice((currentCandidatePage-1)*candidatePageSize,currentCandidatePage*candidatePageSize);

  return (
    <Modal
      isOpen={isOpen}
      onClose={close}
      title={editable ? `ربط المذكرة ${noteNumber ? `(${noteNumber})` : ''} بمذكرة أخرى` : `المذكرات المرتبطة بالمذكرة ${noteNumber ? `(${noteNumber})` : ''}`}
      maxWidth={preview ? 'full' : '6xl'}
    >
      <div className={preview ? 'memo-link-workspace memo-link-workspace-active' : 'memo-link-workspace'} dir="rtl">
        <div className="memo-link-list space-y-5 min-w-0">
        {/* Instructions banner matching desktop FrmNoteLinks */}
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300 leading-relaxed">
          {editable
            ? (spring ? '💡 اختر المذكرات المقابلة المتاحة لنفس الشركة ثم احفظ الربط. يحدد الخادم الأنواع المسموحة، بما فيها المناقلة عند تفعيلها.' : '💡 اختر مذكرة أو أكثر من قائمة المذكرات المقابلة (إدخال/إخراج) لنفس الشركة ثم اضغط «ربط المذكرات المحددة». يمكن ربط مذكرة الإدخال بأكثر من مذكرة إخراج في آن واحد مهما كانت حالتهما، بما في ذلك المذكرات المعتمدة.')
            : '💡 تعرض هذه النافذة المذكرات المقابلة المرتبطة بهذه المذكرة في النظام.'}
        </div>

        {spring && !loading && snapshot && allowChanges && !snapshot.canChange && (
          <p className="text-xs text-amber-300">تعديل الروابط في المسار الحالي متاح للمدير فقط بين الإدخال والإخراج المسموح بهما. عرض الروابط حسب صلاحية الحساب.</p>
        )}
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-400">
            {error}
          </div>
        )}

        {successMessage && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-400">
            {successMessage}
          </div>
        )}

        {entry && <section aria-label="نوع المقابل من البيانات الأساسية" className="rounded-2xl border app-border app-surface p-4 space-y-3">
          <h3 className="text-sm font-bold app-text">نوع المقابل من البيانات الأساسية</h3>
          {sourceError ? <p role="alert" className="text-xs app-text-muted">{sourceError}</p> :
            source === undefined ? <p role="status" className="text-xs app-text-muted">جارٍ التحقق من المقابل المسجل...</p> :
            registeredAlternative ? <p className="text-sm app-text">المقابل المسجل حالياً: <strong>{source?.otherDescription}</strong></p> :
            <p className="text-xs app-text-muted">لا يوجد نوع مقابل مسجل من البيانات الأساسية.</p>}
          {allowSourceChanges && !sourceError && source !== undefined && <>
            {linkedNotes.length > 0 ? <p className="text-xs app-text-muted">ألغِ الروابط الفعلية صراحةً قبل تسجيل مقابل بديل.</p> :
              source && source.sourceType !== 'Other' ? <p className="text-xs app-text-muted">أزل المصدر المختلف صراحةً من نافذة المصدر قبل تسجيل مقابل بديل.</p> :
              <>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="central-btn" disabled={linking || loading || selectedCandidateIds.length > 0}
                    onClick={() => { setAlternativeMode(value => !value); setAlternativeId(''); }}>
                    {alternativeMode ? 'إلغاء اختيار نوع المقابل' : registeredAlternative ? 'تغيير نوع المقابل' : 'اختيار نوع مقابل من البيانات الأساسية'}
                  </button>
                  {registeredAlternative && <button type="button" className="central-btn" disabled={linking || loading} onClick={() => void changeAlternative(true)}>إزالة نوع المقابل</button>}
                </div>
                {selectedCandidateIds.length > 0 && <p className="text-xs app-text-muted">أزل الاختيارات غير المحفوظة قبل اختيار مقابل بديل.</p>}
                {alternativeMode && <>
                  <p className="text-xs app-text-muted">يُحتسب النوع المسجل ضمن كفاءة الآليات. لا يجتمع مع روابط فعلية.</p>
                  {catalogLoading && <p role="status">جارٍ تحميل أنواع المقابل...</p>}
                  {catalogError && <p role="alert">{catalogError} <button type="button" className="central-btn" disabled={linking} onClick={() => setCatalogRetry(value => value + 1)}>إعادة تحميل أنواع المقابل</button></p>}
                  {!catalogLoading && !catalogError && <label className="block text-sm app-text">نوع المقابل البديل
                    <select className="block w-full rounded-lg border app-border app-surface p-2 mt-1 app-text" value={alternativeId} disabled={linking || loading} onChange={e => setAlternativeId(e.target.value)}>
                      <option value="">اختر نوع المقابل</option>
                      {catalog.map(item => <option key={item.id} value={item.id}>{item.nameAr}</option>)}
                    </select>
                  </label>}
                  {!catalogLoading && !catalogError && !catalog.length && <p className="text-xs app-text-muted">لا توجد أنواع مقابلة فعالة.</p>}
                  <button type="button" className="btn-primary rounded-lg px-4 py-2 text-sm" disabled={linking || loading || catalogLoading || !!catalogError || !catalog.some(item => item.id === alternativeId)} onClick={() => void changeAlternative(false)}>حفظ نوع المقابل</button>
                </>}
              </>}
          </>}
        </section>}

        {/* Section 1: Currently Linked Notes */}
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <span>🔗</span>
              <span>المذكرات المرتبطة حالياً ({linkedNotes.length})</span>
            </h3>
            <button
              type="button"
              onClick={fetchLinksData}
              disabled={loading || linking}
              className="text-xs text-slate-400 hover:text-slate-200 underline"
            >
              تحديث
            </button>
          </div>

          {loading ? (
            <div className="py-6 text-center text-xs text-slate-400">جارٍ فحص الروابط...</div>
          ) : error ? (
            <div className="py-6 text-center text-xs text-slate-400">تعذر التحقق من الروابط الحالية. حدّث القائمة قبل أي تعديل.</div>
          ) : linkedNotes.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500 bg-slate-800/20 rounded-xl border border-dashed border-slate-800">
              {registeredAlternative ? 'المقابل الحالي نوع مسجل من البيانات الأساسية، وليس مذكرة فعلية.' : 'لا توجد مذكرة مرتبطة بهذه المذكرة حالياً.'}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-800/70 border-b border-slate-700/60 text-slate-300">
                  <tr>
                    <th className="px-3 py-2.5">رقم المذكرة</th>
                    <th className="px-3 py-2.5">النوع</th>
                    <th className="px-3 py-2.5">الشركة / المعمل</th>
                    <th className="px-3 py-2.5">تاريخ الورود</th>
                    <th className="px-3 py-2.5">الحالة</th>
                    <th className="px-3 py-2.5 text-center">الإجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 text-slate-200">
                  {linkedNotes.map((item) => (
                    <tr key={item.noteId} className="hover:bg-slate-800/40 transition-colors">
                      <td className="px-3 py-2.5 font-bold text-teal-300">
                        {item.noteNumber}
                        {item.isInvoice && (
                          <span className="mr-1.5 px-1.5 py-0.5 rounded text-[10px] bg-sky-500/20 text-sky-300 border border-sky-500/30 font-normal">
                            فاتورة
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">{item.noteTypeName}</td>
                      <td className="px-3 py-2.5">
                        <div>{item.companyName}</div>
                        {item.factoryName && <div className="text-[10px] text-slate-400">{item.factoryName}</div>}
                      </td>
                      <td className="px-3 py-2.5">{formatShortDate(item.arrivalAt)}</td>
                      <td className="px-3 py-2.5">{getStatusBadge(item.status)}</td>
                      <td className="px-3 py-2.5 text-center">
                        <div className="inline-flex items-center gap-2">
                          {(spring || onViewNote) && (
                            <button
                              type="button"
                              onClick={() => spring ? setPreview({candidate:item,linked:true}) : onViewNote?.(item.noteId)}
                              className="px-2.5 py-1 text-[11px] rounded-lg bg-teal-600/20 border border-teal-500/30 text-teal-300 hover:bg-teal-600/30"
                            >
                              عرض المذكرة
                            </button>
                          )}
                          {editable && (
                            <button
                              type="button"
                              disabled={linking || loading}
                              onClick={() => handleUnlink(item.noteId, item.noteNumber)}
                              className="px-2.5 py-1 text-[11px] rounded-lg bg-rose-600/20 border border-rose-500/30 text-rose-300 hover:bg-rose-600/30 disabled:opacity-50"
                            >
                              إلغاء الربط
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Section 2: Candidate Notes for Linking (Matching desktop FrmNoteLinks) */}
        {physicalEditable && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                <span>➕</span>
                <span>اختر مذكرة من هنا للربط</span>
                <span className="text-xs font-normal text-slate-400">({filteredCandidates.length} {spring?'في هذه الصفحة':'متاحة'})</span>
              </h3>

              <input
                type="text"
                value={searchQuery}
                maxLength={100}
                onChange={(e) => {setSearchQuery(e.target.value);resetPage(1);}}
                placeholder="تصفية المذكرات بالرقم أو المصنع..."
                className="w-full sm:w-64 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-2 text-xs">
              <label>النوع <select aria-label="تصفية نوع المذكرة" className="central-btn" value={candidateType} onChange={e=>{setCandidateType(e.target.value);resetPage(1)}}><option value="">الكل</option>{spring?<><option value="ENTRY">إدخال</option><option value="EXIT">إخراج</option><option value="TRANSFER">مناقلة</option></>:[...new Set(candidates.map(c=>c.noteTypeName))].map(t=><option key={t}>{t}</option>)}</select></label>
              <label>الحالة <select aria-label="تصفية حالة المذكرة" className="central-btn" value={candidateStatus} onChange={e=>{setCandidateStatus(e.target.value);resetPage(1)}}><option value="">الكل</option>{Object.entries(NOTE_STATUS_LABELS).map(([s,label])=><option key={s} value={s}>{label}</option>)}</select></label>
            </div>
            {candidateError ? <div role="alert">تعذر تحميل المذكرات المقابلة. <button type="button" className="central-btn" onClick={()=>setCandidateRetry(n=>n+1)}>إعادة المحاولة</button></div> : loading || candidateLoading ? (
              <div className="py-8 text-center text-xs text-slate-400">جارٍ جلب المذكرات المقابلة...</div>
            ) : filteredCandidates.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 bg-slate-800/20 rounded-xl border border-dashed border-slate-800">
                لا توجد نتائج متاحة وفق البحث والفلاتر الحالية.
              </div>
            ) : (
              <div className="max-h-64 overflow-y-auto overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full text-right text-xs">
                  <thead className="sticky top-0 bg-slate-800/90 backdrop-blur border-b border-slate-700/60 text-slate-300">
                    <tr>
                      <th className="px-3 py-2 text-center w-10">
                        {isMultiSelect ? (
                          <input
                            type="checkbox"
                            checked={visibleCandidates.length > 0 && visibleCandidates.every(c=>selectedCandidateIds.includes(c.noteId))}
                            onChange={toggleSelectAll}
                            className="accent-teal-500 cursor-pointer"
                            title="تحديد الصفحة"
                          />
                        ) : (
                          'اختيار'
                        )}
                      </th>
                      <th className="px-3 py-2">رقم المذكرة</th>
                      <th className="px-3 py-2">النوع</th>
                      <th className="px-3 py-2">المعمل / الخط</th>
                      <th className="px-3 py-2">تاريخ التحرير</th>
                      <th className="px-3 py-2">تاريخ الورود</th>
                      <th className="px-3 py-2">الحالة</th>
                      <th className="px-3 py-2 text-center">معاينة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800 text-slate-200">
                    {visibleCandidates.map((cand) => {
                      const isSelected = selectedCandidateIds.includes(cand.noteId);
                      return (
                        <tr
                          key={cand.noteId}
                          onClick={() => toggleCandidate(cand.noteId)}
                          className={`cursor-pointer transition-colors ${
                            isSelected ? 'bg-teal-950/40 border-l-2 border-teal-500' : 'hover:bg-slate-800/40'
                          }`}
                        >
                          <td className="px-3 py-2 text-center" onClick={(e) => e.stopPropagation()}>
                            <input
                              type={isMultiSelect ? 'checkbox' : 'radio'}
                              name="selectedCandidate"
                              checked={isSelected}
                              disabled={!isSelected&&(isMultiSelect?selectedCandidateIds.length+linkedNotes.length>=100:linkedNotes.length>0)}
                              onChange={() => toggleCandidate(cand.noteId)}
                              className="accent-teal-500 cursor-pointer"
                            />
                          </td>
                          <td className="px-3 py-2 font-bold text-slate-100">
                            {cand.noteNumber}
                            {cand.isInvoice && (
                              <span className="mr-1.5 px-1.5 py-0.5 rounded text-[10px] bg-sky-500/20 text-sky-300 border border-sky-500/30 font-normal">
                                فاتورة
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2">{cand.noteTypeName}</td>
                          <td className="px-3 py-2 text-slate-400">
                            {cand.factoryName || 'غير محدد'}
                            {cand.productionLineName && ` - ${cand.productionLineName}`}
                          </td>
                          <td className="px-3 py-2 text-slate-400">{formatShortDate(cand.writingDate)}</td>
                          <td className="px-3 py-2">{formatShortDate(cand.arrivalAt)}</td>
                          <td className="px-3 py-2">{getStatusBadge(cand.status)}</td>
                          <td className="px-3 py-2 text-center">
                            {(spring || onViewNote) && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if(spring) setPreview({candidate:cand,linked:false}); else onViewNote?.(cand.noteId);
                                }}
                                className="px-2 py-0.5 text-[10px] rounded bg-slate-700 hover:bg-slate-600 text-slate-300"
                              >
                                عرض
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button type="button" className="central-btn" disabled={candidateLoading||currentCandidatePage<=1} onClick={()=>resetPage(currentCandidatePage-1)}>السابق</button>
              <span>الصفحة {currentCandidatePage}{!spring&&` / ${candidatePageCount}`}</span>
              <button type="button" className="central-btn" disabled={candidateLoading||(spring?(!candidateMore||currentCandidatePage>=10000):currentCandidatePage>=candidatePageCount)} onClick={()=>resetPage(currentCandidatePage+1)}>التالي</button>
              <label>عدد النتائج <select aria-label="عدد النتائج في الصفحة" className="central-btn" value={candidatePageSize} onChange={e=>{setCandidatePageSize(Number(e.target.value));resetPage(1)}}><option>10</option><option>20</option></select></label>
            </div>
            {selectedCandidateIds.length>0&&<div className="flex flex-wrap gap-2" aria-label="المذكرات المحددة">{selectedCandidateIds.map(id=><button type="button" key={id} className="central-btn" onClick={()=>setSelectedCandidateIds(prev=>prev.filter(x=>x!==id))}>{(selectedLabels[id]??candidates.find(c=>c.noteId===id))?.noteNumber||id} ×</button>)}</div>}
            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-slate-400">
                {selectedCandidateIds.length > 0
                  ? isMultiSelect
                    ? `تم تحديد ${selectedCandidateIds.length} مذكرة`
                    : `تم تحديد المذكرة: ${(selectedLabels[selectedCandidateIds[0]]??candidates.find((c) => c.noteId === selectedCandidateIds[0]))?.noteNumber || ''}`
                  : 'يرجى تحديد مذكرة من الجدول للربط'}
              </span>

              <button
                type="button"
                disabled={selectedCandidateIds.length === 0 || linking || loading || candidateLoading || candidateError}
                onClick={handleLink}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-600 px-4 py-2 text-xs font-semibold text-white shadow-md hover:bg-teal-500 disabled:opacity-40 transition-all cursor-pointer"
              >
                {linking
                  ? 'جارٍ الربط...'
                  : selectedCandidateIds.length > 1
                  ? `ربط المذكرات المحددة (${selectedCandidateIds.length})`
                  : 'ربط المذكرة المحددة'}
              </button>
            </div>
          </div>
        )}


        {/* Footer */}
        <div className="flex items-center justify-end pt-3 border-t border-slate-800">
          <button
            type="button"
            onClick={close}
            disabled={linking}
            className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            إغلاق
          </button>
        </div>
        </div>
        {preview && <aside className="memo-link-preview min-w-0" aria-label="مساحة معاينة المقابل"><CounterpartReadOnlyPreview embedded candidate={preview.candidate} sourceNumber={noteNumber} linked={preview.linked} onClose={()=>setPreview(null)}/></aside>}
      </div>
    </Modal>
  );
};
