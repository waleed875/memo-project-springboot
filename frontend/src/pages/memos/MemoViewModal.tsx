import React, { useEffect, useState, useCallback, useRef } from 'react';
import { Modal } from '../../components/common/Modal';
import { ProtectedAttachmentPreview } from './ProtectedAttachmentPreview';
import { AdminNoteIndicatorEditor } from './AdminNoteIndicatorEditor';
import { AdminApprovedMetadataEditor } from './AdminApprovedMetadataEditor';
import { AdminAttachmentActions } from './AdminAttachmentActions';
import { AdminNoteTextEditor } from './AdminNoteTextEditor';
import { api, ApiRequestError } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { calculateNoteDelay } from '../../utils/noteDelay';
import { MemoLinksModal } from './MemoLinksModal';
import { NoteSourceModal } from './NoteSourceModal';
import { IndicatorValue, normalizeNoteStatus, type NoteModel, type NoteStatus, type NoteAttachmentModel, type NoteTypeFieldModel, type NoteSourceModel } from '../../types/memo';
import { canEditOwnDraft } from '../../services/ownerDraftEdit';
import { currentReviewCorrections, RETURN_CORRECTION_REASONS, isReturnCorrectionReason } from '../../services/reviewCorrections';
import { formatShortDate, formatDateTime } from '../../services/format';

interface MemoViewModalProps {
  isOpen: boolean;
  onClose: () => void;
  noteId: string | null;
  onEditNote?: (noteId: string) => void;
  onStatusChanged?: () => void;
  initialAttachmentPreview?: boolean;
  readOnly?: boolean;
  embedded?: boolean;
  counterpartContext?: { sourceNumber?: string; targetNumber: string; linked: boolean };
}

// Each opening owns its detail, review-dialog and attachment state.
// A slow response from a previously opened memo must never replace the next memo.
export const MemoViewModal: React.FC<MemoViewModalProps> = (props) => {
  if (!props.isOpen || !props.noteId) return null;
  return <MemoViewSession key={props.noteId} {...props} />;
};

// Switching linked memos resets detail and attachment state together.
const MemoViewSession: React.FC<MemoViewModalProps> = props => {
  const [activeId, setActiveId] = useState(props.noteId);
  return <MemoViewContent key={activeId} {...props} noteId={activeId}
    initialAttachmentPreview={activeId === props.noteId && props.initialAttachmentPreview}
    onNavigateNote={setActiveId} />;
};

const MemoViewContent: React.FC<MemoViewModalProps & { onNavigateNote: (id: string) => void }> = ({
  isOpen,
  onClose,
  noteId,
  onEditNote,
  onStatusChanged,
  initialAttachmentPreview = false,
  readOnly = false,
  embedded = false,
  counterpartContext,
  onNavigateNote,
}) => {
  const { user, hasRole } = useAuth();
  const canReview = !readOnly && hasRole('ADMIN', 'REVIEWER');
  const canEdit = !readOnly && hasRole('ADMIN', 'DATA_ENTRY');

  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<NoteModel | null>(null);

  // Multi-attachment viewer state
  const [attachments, setAttachments] = useState<NoteAttachmentModel[]>([]);
  const [attachmentListFailed, setAttachmentListFailed] = useState(false);
  const [selectedAttachmentIndex, setSelectedAttachmentIndex] = useState(0);
  const [showAttachmentViewer, setShowAttachmentViewer] = useState(false);
  const pendingInitialPreview = useRef(initialAttachmentPreview);

  // Viewer image transform state (Zoom & Rotation)
  const [imageZoom, setImageZoom] = useState(1);
  const [imageRotation, setImageRotation] = useState(0);

  const resetImageTransform = () => {
    setImageZoom(1);
    setImageRotation(0);
  };

  // Return reason dialog state
  const [showReturnDialog, setShowReturnDialog] = useState(false);
  const [returnReason, setReturnReason] = useState('');
  const spring = import.meta.env.VITE_MEMO_BACKEND === 'spring';
  const [returnFields, setReturnFields] = useState<NoteTypeFieldModel[]>([]);
  const [returnRemarks, setReturnRemarks] = useState<Record<string, string>>({});
  const [returnCatalogState, setReturnCatalogState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [returnError, setReturnError] = useState('');
  const returnBusy = useRef(false);
  const catalogGeneration = useRef(0);

  const loadReturnFields = async (typeId: string) => {
    const generation = ++catalogGeneration.current;
    setReturnCatalogState('loading');
    try {
      const fields = (await api.getNoteTypeFields(typeId)).filter(field => field.isActive);
      if (fields.some(field => field.noteTypeId !== typeId || !field.fieldId) ||
          new Set(fields.map(field => field.fieldId)).size !== fields.length) {
        throw new Error('Invalid field definitions');
      }
      if (generation !== catalogGeneration.current) return;
      setReturnFields(fields);
      setReturnCatalogState('ready');
    } catch {
      if (generation === catalogGeneration.current) setReturnCatalogState('error');
    }
  };

  const closeReturn = () => {
    if (returnBusy.current) return;
    ++catalogGeneration.current;
    setShowReturnDialog(false);
    setReturnReason('');
    setReturnFields([]);
    setReturnRemarks({});
    setReturnCatalogState('idle');
    setReturnError('');
  };

  const openReturn = () => {
    if (!note || returnBusy.current) return;
    setReturnError('');
    setReturnReason('');
    setReturnRemarks({});
    setReturnFields([]);
    setShowReturnDialog(true);
    if (spring) void loadReturnFields(note.noteTypeId);
  };

  const generalReason = returnReason.trim();
  const invalidGeneralReason = Boolean(generalReason && !isReturnCorrectionReason(generalReason));
  const invalidReturnFields = Object.entries(returnRemarks).some(([id, remark]) =>
    (!remark.trim() && !generalReason) || (Boolean(remark.trim()) && !isReturnCorrectionReason(remark.trim())) || !returnFields.some(field => field.fieldId === id));
  const effectiveReturnReason = generalReason || (spring && Object.keys(returnRemarks).length && !invalidReturnFields
    ? 'يرجى تصحيح البنود المحددة وفق الملاحظات المرفقة.' : '');

  // Release review dialog state
  const [showReleaseDialog, setShowReleaseDialog] = useState(false);
  const [releaseReason, setReleaseReason] = useState('');

  // Memo Links modal
  const [showLinksModal, setShowLinksModal] = useState(false);

  // Note Source modal
  const [showNoteSourceModal, setShowNoteSourceModal] = useState(false);
  const [sourceSummary, setSourceSummary] = useState<NoteSourceModel | null>(null);
  const [sourceSummaryFailed, setSourceSummaryFailed] = useState(false);
  const sourceGeneration = useRef(0);
  const sourceEntry = !!note && (note.noteTypeName?.includes('إدخال') || note.noteTypeName?.toLowerCase().includes('entry'));
  useEffect(() => {
    const generation = ++sourceGeneration.current;
    setSourceSummary(null); setSourceSummaryFailed(false);
    if (!spring || !sourceEntry || !noteId || loading) return;
    api.getNoteSource(noteId).then(value => {
      if (generation !== sourceGeneration.current) return;
      if (value && value.noteId !== noteId) throw new Error('Invalid source identity');
      setSourceSummary(value);
    }).catch(() => {
      if (generation === sourceGeneration.current) setSourceSummaryFailed(true);
    });
    return () => { ++sourceGeneration.current; };
  }, [spring, sourceEntry, noteId, loading, note?.updatedAt]);

  const fetchNote = useCallback(async () => {
    if (!noteId) return;
    setLoading(true);
    setError(null);
    try {
      // For a counterpart preview, confirm detail authorization before requesting attachments.
      const loadAttachments = () => api.getNoteAttachments(noteId).then(items => { setAttachmentListFailed(false); return items; }).catch(() => { setAttachmentListFailed(true); return []; });
      const [data, atts] = readOnly
        ? await api.getNote(noteId).then(async detail => [detail, await loadAttachments()] as const)
        : await Promise.all([api.getNote(noteId), loadAttachments()]);
      setNote(data);
      setAttachments(atts);
      if (atts.length > 0 || (!spring && data.attachmentFileName)) {
        setSelectedAttachmentIndex(0);
        if (pendingInitialPreview.current) {
          pendingInitialPreview.current = false;
          setShowAttachmentViewer(true);
        }
      }
    } catch (err: unknown) {
      console.error('Failed to load note details', err);
      setError(readOnly && err instanceof ApiRequestError && err.status === 403 ? 'لا تملك صلاحية قراءة التفاصيل والمرفقات لهذه المذكرة.' : err instanceof Error ? err.message : 'تعذر تحميل تفاصيل المذكرة.');
    } finally {
      setLoading(false);
    }
  }, [noteId, spring, readOnly]);

  // Keep the administrator controls mounted across refreshes so a failed or
  // ambiguous write remains visible. Do not accept an incomplete refresh.
  const refreshAdminAttachments = async () => {
    if (!noteId) throw new Error('المذكرة غير متاحة.');
    const [data, atts] = await Promise.all([api.getNote(noteId), api.getNoteAttachments(noteId)]);
    if (data.id !== noteId || !data.updatedAt) throw new Error('تعذر التحقق من نسخة المذكرة.');
    setNote(data);
    setAttachments(atts);
    setAttachmentListFailed(false);
    setSelectedAttachmentIndex(0);
    setShowAttachmentViewer(false);
    onStatusChanged?.();
  };

  useEffect(() => {
    if (isOpen && noteId) {
      fetchNote();
      setShowReturnDialog(false);
      setShowReleaseDialog(false);
      setShowLinksModal(false);
      setShowAttachmentViewer(false);
    } else {
      setNote(null);
    }
  }, [isOpen, noteId, fetchNote]);

  const handleStartReview = async () => {
    if (!note) return;
    setActionLoading(true);
    setError(null);
    try {
      await api.startReview(note.id, note.updatedAt);
      await fetchNote();
      onStatusChanged?.();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'فشل بدء التدقيق.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleApprove = async () => {
    if (!note) return;
    if (!window.confirm(`هل تريد بالتأكيد اعتماد المذكرة رقم ${note.noteNumber} نهائياً؟`)) return;
    setActionLoading(true);
    setError(null);
    try {
      await api.approveNote(note.id, note.updatedAt);
      await fetchNote();
      onStatusChanged?.();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'فشل اعتماد المذكرة.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleReturnForCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!note || returnBusy.current || !canActOnReview || (spring && !isReviewerOwner)) return;
    if (!effectiveReturnReason || invalidGeneralReason || invalidReturnFields || (spring && returnCatalogState !== 'ready')) {
      setReturnError('تحقق من سبب الإرجاع وملاحظات جميع البنود المحددة.');
      return;
    }
    returnBusy.current = true;
    setActionLoading(true);
    setReturnError('');
    setError(null);
    try {
      const fields = Object.entries(returnRemarks).map(([fieldId, remark]) => ({ fieldId, remark: remark.trim() || generalReason }));
      if (spring && fields.length) await api.returnNote(note.id, effectiveReturnReason, note.updatedAt, fields);
      else await api.returnNote(note.id, effectiveReturnReason, note.updatedAt);
      returnBusy.current = false;
      closeReturn();
      await fetchNote();
      onStatusChanged?.();
    } catch (err: unknown) {
      setReturnError(err instanceof Error ? err.message : 'فشل إعادة المذكرة للتصحيح.');
    } finally {
      returnBusy.current = false;
      setActionLoading(false);
    }
  };

  const handleReleaseReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!note) return;
    if (!releaseReason.trim()) {
      alert('سبب فك حجز المراجعة مطلوب إلزامياً.');
      return;
    }
    setActionLoading(true);
    setError(null);
    try {
      await api.releaseReview(note.id, releaseReason.trim());
      setShowReleaseDialog(false);
      setReleaseReason('');
      await fetchNote();
      onStatusChanged?.();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'فشل فك حجز المراجعة.');
    } finally {
      setActionLoading(false);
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
      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${item.cls}`}>
        {item.label}
      </span>
    );
  };

  const getIndicatorBadge = (val: IndicatorValue) => {
    switch (val) {
      case IndicatorValue.Correct:
        return <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">صحيح</span>;
      case IndicatorValue.Incorrect:
        return <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-rose-500/15 text-rose-400 border border-rose-500/30">غير صحيح</span>;
      case IndicatorValue.Missing:
        return <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-500/15 text-amber-400 border border-amber-500/30">مفقود</span>;
      case IndicatorValue.Unclear:
        return <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-purple-500/15 text-purple-400 border border-purple-500/30">غير واضح</span>;
      case IndicatorValue.Incomplete:
        return <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-orange-500/15 text-orange-400 border border-orange-500/30">غير مكتمل</span>;
      case IndicatorValue.NotApplicable:
        return <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-slate-500/15 text-slate-400 border border-slate-500/30">غير منطبق</span>;
      default:
        return <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-yellow-500/15 text-yellow-400 border border-yellow-500/30">غير مدقق</span>;
    }
  };

  const getIndicatorRowClass = (val: IndicatorValue) => {
    if (val === IndicatorValue.Correct) return 'bg-emerald-950/10 hover:bg-emerald-950/20';
    if (val === IndicatorValue.Unreviewed) return 'bg-yellow-950/10 hover:bg-yellow-950/20';
    if (val === IndicatorValue.NotApplicable) return 'bg-slate-900/40 hover:bg-slate-900/60';
    return 'bg-rose-950/15 hover:bg-rose-950/25';
  };

  const formatDate = (value?: string | null, emptyText = 'غير محدد') => value ? formatDateTime(value) : emptyText;

  const reviewCorrections = currentReviewCorrections(note);
  const remarksByField = new Map(reviewCorrections.map(item => [item.fieldId, item]));
  const delay = note ? calculateNoteDelay(note.writingDate, note.arrivalAt) : null;
  const isReviewerOwner = note?.reviewerId && user?.id && note.reviewerId.toLowerCase() === user.id.toLowerCase();
  const canActOnReview = canReview && note?.status === 'UNDER_REVIEW' && (isReviewerOwner || hasRole('ADMIN'));
  const canStartReviewAction = canReview && (note?.status === 'NEEDS_REVIEW' || note?.status === 'COMPLETE');

  const attachmentPane = showAttachmentViewer && note ? (() => {
        const currentAtt = attachments[selectedAttachmentIndex] || (!spring && note.attachmentFileName ? {
          id: '',
          fileName: note.attachmentFileName,
          contentType: note.attachmentContentType || 'application/pdf',
          fileSize: 0,
          createdAt: note.createdAt
        } : null);
        if (!currentAtt) return null;
        const targetUrl = currentAtt.id ? api.getAttachmentUrl(note.id, currentAtt.id) : api.getAttachmentUrl(note.id);
        const isPdf = currentAtt ? (currentAtt.contentType.includes('pdf') || currentAtt.fileName.toLowerCase().endsWith('.pdf')) : false;
        const isImage = currentAtt ? (currentAtt.contentType.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(currentAtt.fileName)) : true;

        return (
          <section className="memo-preview-pane rounded-xl border app-border app-surface p-3" aria-label={`معاينة المرفق: ${currentAtt.fileName}`}>
            <h3 className="font-bold text-sm break-words mb-3">معاينة المرفق: {currentAtt.fileName}</h3>
            <div className="space-y-3" dir="rtl">
              {/* Attachment Switcher Tabs if multiple */}
              {attachments.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-2 border-b border-slate-800">
                  <span className="text-xs text-slate-400 flex-shrink-0 ml-2">المرفقات ({attachments.length}):</span>
                  {attachments.map((att, idx) => {
                    const isCurrent = idx === selectedAttachmentIndex;
                    const isAttPdf = att.contentType.includes('pdf') || att.fileName.toLowerCase().endsWith('.pdf');
                    return (
                      <button
                        key={att.id}
                        type="button"
                        onClick={() => {
                          setSelectedAttachmentIndex(idx);
                          resetImageTransform();
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap ${
                          isCurrent
                            ? 'bg-teal-600 text-white shadow-md'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-slate-700'
                        }`}
                      >
                        <span>{isAttPdf ? '📄' : '🖼️'}</span>
                        <span className="max-w-[160px] truncate">{att.fileName}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Image Transform Toolbar if viewing an image */}
              {!spring && isImage && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-900/90 rounded-xl border border-slate-800 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-400 font-semibold">تدوير الصورة:</span>
                    <button
                      type="button"
                      onClick={() => setImageRotation((r) => (r - 90 + 360) % 360)}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-750 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                      title="تدوير 90 درجة إلى اليسار"
                    >
                      <span>⟲</span>
                      <span>يسار (90°)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setImageRotation((r) => (r + 90) % 360)}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-750 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                      title="تدوير 90 درجة إلى اليمين"
                    >
                      <span>⟳</span>
                      <span>يمين (90°)</span>
                    </button>
                    {imageRotation !== 0 && (
                      <span className="text-[11px] font-mono text-teal-400">({imageRotation}°)</span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-400 font-semibold">التقريب:</span>
                    <button
                      type="button"
                      disabled={imageZoom <= 0.5}
                      onClick={() => setImageZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                      className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-750 text-slate-200 border border-slate-700 text-sm font-bold disabled:opacity-40 flex items-center justify-center cursor-pointer transition-colors"
                      title="تصغير (-25%)"
                    >
                      -
                    </button>
                    <span className="text-xs font-mono text-teal-300 w-12 text-center">
                      {Math.round(imageZoom * 100)}%
                    </span>
                    <button
                      type="button"
                      disabled={imageZoom >= 3.0}
                      onClick={() => setImageZoom((z) => Math.min(3.0, Number((z + 0.25).toFixed(2))))}
                      className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-750 text-slate-200 border border-slate-700 text-sm font-bold disabled:opacity-40 flex items-center justify-center cursor-pointer transition-colors"
                      title="تكبير (+25%)"
                    >
                      +
                    </button>
                    {(imageZoom !== 1 || imageRotation !== 0) && (
                      <button
                        type="button"
                        onClick={resetImageTransform}
                        className="px-2.5 py-1 rounded-lg bg-teal-600/20 text-teal-300 border border-teal-500/30 text-xs font-semibold hover:bg-teal-600/30 cursor-pointer transition-colors"
                        title="إعادة تعيين الوضع الافتراضي"
                      >
                        إعادة تعيين
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Embedded Inline Viewer */}
              <div className="w-full flex items-center justify-center rounded-xl bg-slate-950/80 border border-slate-800 p-2 min-h-[240px] overflow-auto">
                {spring ? <ProtectedAttachmentPreview key={`${note.id}:${currentAtt.id}`} noteId={note.id} attachmentId={currentAtt.id} fileName={currentAtt.fileName} contentType={currentAtt.contentType}/> : isPdf ? (
                  <iframe
                    src={targetUrl}
                    title={currentAtt?.fileName || 'عرض مستند PDF'}
                    className="w-full h-[78vh] rounded-lg border border-slate-700 bg-white"
                  />
                ) : isImage ? (
                  <img
                    src={targetUrl}
                    alt={currentAtt?.fileName || 'مرفق صورة'}
                    style={{
                      transform: `rotate(${imageRotation}deg) scale(${imageZoom})`,
                      transformOrigin: 'center center',
                      transition: 'transform 0.2s ease',
                    }}
                    className="max-h-[72vh] max-w-full rounded-lg object-contain mx-auto shadow-2xl"
                  />
                ) : (
                  <iframe
                    src={targetUrl}
                    title={currentAtt?.fileName || 'عرض المرفق'}
                    className="w-full h-[78vh] rounded-lg border border-slate-700 bg-white"
                  />
                )}
              </div>

              {/* Modal Footer with Actions */}
              <div className="flex flex-wrap gap-2 items-center justify-between pt-2 border-t border-slate-800">
                <span className="text-xs text-slate-400">
                  {currentAtt?.fileName} {currentAtt?.fileSize ? `(${(currentAtt.fileSize / 1024).toFixed(0)} KB)` : ''}
                </span>

                <div className="flex items-center gap-2">
                  <a
                    href={spring ? targetUrl : `${targetUrl}${targetUrl.includes('?') ? '&' : '?'}download=true`}
                    download={currentAtt?.fileName || 'مرفق'}
                    className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-800 border border-slate-700 text-slate-300 hover:bg-slate-700 transition-colors"
                  >
                    تحميل نسخة
                  </a>
                  <button
                    type="button"
                    onClick={() => setShowAttachmentViewer(false)}
                    className="min-h-[44px] px-4 py-1.5 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-500 transition-colors"
                  >
                    إغلاق المعاينة
                  </button>
                </div>
              </div>
            </div>
          </section>
        );
      })() : null;


  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title={readOnly
          ? `معاينة المذكرة ${counterpartContext?.linked ? 'المرتبطة' : 'المقابلة'}${note?.noteNumber || counterpartContext?.targetNumber ? ' رقم ' + (note?.noteNumber || counterpartContext?.targetNumber) : ''}`
          : note ? `تفاصيل المذكرة رقم ${note.noteNumber}` : 'عرض المذكرة'}
        embedded={readOnly && embedded}
        headerVariant={readOnly ? 'counterpart' : 'default'}
        subtitle={readOnly ? 'للقراءة فقط — ' + (counterpartContext?.sourceNumber?.trim() ? 'المذكرة الأساسية رقم ' + counterpartContext.sourceNumber.trim() : 'العودة إلى نافذة الربط بعد الإغلاق') : undefined}
        closeLabel={readOnly ? 'العودة إلى النافذة السابقة' : undefined}
        maxWidth={attachmentPane ? "full" : "6xl"}
      >
        <div className={attachmentPane ? (embedded && readOnly ? 'memo-embedded-detail' : 'memo-detail-split') : ''} dir="rtl">
        <section className="memo-detail-pane space-y-5 min-w-0" aria-label={readOnly ? "معاينة المذكرة المقابلة" : "بيانات المذكرة"}>
          {readOnly && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border app-border p-2"><p className="text-sm app-text-muted">معاينة للقراءة فقط — لا تغيّر البيانات أو الروابط.</p><button type="button" className="central-btn" onClick={onClose}>إغلاق معاينة المذكرة</button></div>}
          {loading ? (
            <div className="py-16 text-center text-slate-400">جارٍ تحميل بيانات المذكرة...</div>
          ) : !note ? (
            <div className="py-12 text-center text-slate-500">
              {error || 'لم يتم العثور على بيانات المذكرة.'}
            </div>
          ) : (
            <>
              {error && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-400">
                  {error}
                </div>
              )}

              {/* Status & Return Reason Banner */}
              {note.status === 'RETURNED_FOR_CORRECTION' && (
                <div className="rounded-2xl border border-rose-500/40 bg-rose-950/30 p-4 space-y-1 text-rose-300 shadow-sm">
                  <div className="flex items-center gap-2 font-bold text-sm text-rose-200">
                    <span>⚠️</span>
                    <span>المذكرة معادة للتصحيح من قبل المراجع:</span>
                  </div>
                  <p className="text-xs text-rose-300 leading-relaxed font-semibold pr-6">
                    {note.returnReason || 'لا يوجد سبب مفصل مسجل.'}
                  </p>
                  {reviewCorrections.length > 0 && <section aria-label="بنود التصحيح الحالية" className="mt-3 space-y-2 border-t border-rose-500/30 pt-3">
                    <h3 className="text-xs font-bold">بنود التصحيح الحالية ({reviewCorrections.length})</h3>
                    {reviewCorrections.map(item => <div key={item.fieldId} className="rounded-lg border border-rose-500/30 p-2 text-xs">
                      <p className="font-bold">{item.fieldName}</p>
                      <p className="mt-1 whitespace-pre-wrap">{item.remark}</p>
                    </div>)}
                  </section>}
                </div>
              )}

              {/* Duplicate Reason Banner */}
              {note.duplicateReason && (
                <div className="rounded-2xl border border-amber-500/40 bg-amber-950/25 p-4 space-y-1 text-amber-300 shadow-sm">
                  <div className="flex items-center gap-2 font-bold text-sm text-amber-200">
                    <span>⚠️</span>
                    <span>سبب الاستمرار رغم تكرار رقم المذكرة:</span>
                  </div>
                  <p className="text-xs text-amber-300 leading-relaxed pr-6">
                    {note.duplicateReason}
                  </p>
                </div>
              )}

              {spring && sourceSummary?.counterpartTypeId && <section aria-label="المقابل البديل المسجل" className="rounded-xl border app-border app-surface-muted p-3 space-y-1">
                <h3 className="text-sm font-bold app-text">المقابل البديل المسجل</h3>
                <p className="text-sm app-text">{sourceSummary.otherDescription}</p>
                <p className="text-xs app-text-muted">الاسم كما سُجل في المذكرة، ولا يتغير بتعديل تعريف المقابل. يُحتسب المقابل المسجل ضمن كفاءة الآليات.</p>
              </section>}
              {spring && sourceSummaryFailed && <p className="text-xs app-text-muted" role="status">تعذر تحميل ملخص المصدر. يمكنك فتح مصدر المذكرة للتحقق.</p>}

              {/* Loot Banner */}
              {note.isLoot && (
                <div className="rounded-2xl border border-emerald-500/40 bg-emerald-950/25 p-4 space-y-1 text-emerald-300 shadow-sm">
                  <div className="flex items-center gap-2 font-bold text-sm text-emerald-200">
                    <span>🛡️</span>
                    <span>مذكرة غنائم ومستوردات:</span>
                  </div>
                  <p className="text-xs text-emerald-200/90 leading-relaxed pr-6">
                    هذه المذكرة مسجلة كـ غنائم ومستوردات وهي معفية نظامياً من الربط بمذكرة إخراج مقابلة، وتُحتسب تلقائياً كإجراء سليم ومطابق في مؤشر كفاءة الآليات ولا تعد خللاً غير مربوط.
                  </p>
                </div>
              )}

              {/* Invoice Banner */}
              {note.isInvoice && (
                <div className="rounded-2xl border border-sky-500/40 bg-sky-950/25 p-4 space-y-1 text-sky-300 shadow-sm">
                  <div className="flex items-center gap-2 font-bold text-sm text-sky-200">
                    <span>🧾</span>
                    <span>خروج بموجب فاتورة:</span>
                  </div>
                  <p className="text-xs text-sky-200/90 leading-relaxed pr-6">
                    تم إخراج هذه المذكرة بموجب فاتورة رسمية، وتُعامل معاملة مذكرة الإخراج للربط ومؤشرات التدقيق.
                  </p>
                </div>
              )}

              {/* Author Note Banner */}
              {note.notes && (
                <div className="rounded-2xl border border-slate-700/80 bg-slate-800/40 p-3.5 text-xs text-slate-300 space-y-1">
                  <span className="font-bold text-slate-200">
                    ملاحظة مدخل البيانات ({note.createdByName || 'غير محدد'} — {formatDate(note.createdAt)}):
                  </span>
                  <p className="pr-4 text-slate-300">{note.notes}</p>
                </div>
              )}

              {/* Header Info Grid */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 shadow-sm grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 text-xs">
                <div>
                  <span className="text-slate-400 block mb-1">الشركة:</span>
                  <span className="font-bold text-slate-100">{note.companyName}</span>
                </div>
                <div>
                  <span className="text-slate-400 block mb-1">نوع المذكرة:</span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold text-slate-100">{note.noteTypeName}</span>
                    {note.isLoot && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        غنائم ومستوردات
                      </span>
                    )}
                    {note.isInvoice && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-sky-500/20 text-sky-300 border border-sky-500/30">
                        خروج بموجب فاتورة
                      </span>
                    )}
                  </div>
                </div>
                <div>
                  <span className="text-slate-400 block mb-1">المعمل / الخط:</span>
                  <span className="font-semibold text-slate-200">
                    {note.factoryName || 'غير محدد'}
                    {note.productionLineName && ` / ${note.productionLineName}`}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block mb-1">الحالة الحالية:</span>
                  <div>{getStatusBadge(note.status)}</div>
                </div>
                <div>
                  <span className="text-slate-400 block mb-1">تاريخ التحرير:</span>
                  <span className={note.writingDate ? 'font-semibold text-slate-200' : 'text-amber-400 font-semibold'}>
                    {note.writingDate ? <bdi dir="ltr">{formatShortDate(note.writingDate)}</bdi> : 'غير مسجل (مفقود)'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block mb-1">تاريخ الورود:</span>
                  <span className="font-semibold text-slate-200"><bdi dir="ltr">{formatShortDate(note.arrivalAt)}</bdi></span>
                </div>
                <div className="col-span-2">
                  <span className="text-slate-400 block mb-1">تقييم مدة الورود:</span>
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded text-xs font-semibold ${
                      !delay?.hasWritingDate
                        ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                        : delay.isDelayed
                        ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                        : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                    }`}
                  >
                    {delay?.displayText}
                  </span>
                </div>
              </div>

              {/* Lifecycle Summary (5 Metrics matching FrmNoteView.cs) */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 shadow-sm space-y-3">
                <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider">بيانات دورة حياة المذكرة والتدقيق</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-center text-xs">
                  <div className="rounded-xl border border-slate-800 bg-slate-800/40 p-2.5">
                    <span className="text-slate-400 block mb-1 text-[11px]">تاريخ الإدخال</span>
                    <span className="font-semibold text-slate-200">{formatDate(note.createdAt)}</span>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-800/40 p-2.5">
                    <span className="text-slate-400 block mb-1 text-[11px]">مدخل البيانات</span>
                    <span className="font-semibold text-slate-200">{note.createdByName || 'غير محدد'}</span>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-800/40 p-2.5">
                    <span className="text-slate-400 block mb-1 text-[11px]">بدء التدقيق</span>
                    <span className="font-semibold text-slate-200">{formatDate(note.reviewStartedAt, 'لم يبدأ')}</span>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-800/40 p-2.5">
                    <span className="text-slate-400 block mb-1 text-[11px]">تاريخ الاعتماد</span>
                    <span className="font-semibold text-slate-200">{formatDate(note.approvedAt, 'لم يعتمد بعد')}</span>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-800/40 p-2.5">
                    <span className="text-slate-400 block mb-1 text-[11px]">المدقق النهائي</span>
                    <span className="font-semibold text-slate-200">{note.approvedByName || (note.reviewerName ?? 'غير متاح')}</span>
                  </div>
                </div>
              </div>

              {/* Indicators / Field Values Table */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                    <span>📋</span>
                    <span>مؤشرات المذكرة وحالاتها</span>
                    <span className="text-xs font-normal text-slate-400">({note.fieldValues.length} مؤشر)</span>
                  </h3>
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-800">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-slate-800/70 border-b border-slate-700/60 text-slate-300">
                      <tr>
                        <th className="px-3 py-2.5 w-12 text-center">#</th>
                        <th className="px-3 py-2.5">المؤشر</th>
                        <th className="px-3 py-2.5 text-center">حالة المؤشر</th>
                        <th className="px-3 py-2.5">سبب عدم الصلاحية أو الملاحظة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {note.fieldValues.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                            لا توجد قيم مؤشرات مسجلة لهذه المذكرة.
                          </td>
                        </tr>
                      ) : (
                        note.fieldValues.map((fv, idx) => (
                          <tr key={fv.id || fv.fieldId} className={`${remarksByField.has(fv.fieldId) ? 'bg-rose-950/40' : getIndicatorRowClass(fv.fieldValue)} transition-colors`}>
                            <td className="px-3 py-2.5 text-center text-slate-400">{idx + 1}</td>
                            <td className="px-3 py-2.5 font-medium text-slate-200">{fv.fieldName}
                              {remarksByField.has(fv.fieldId) && <span className="mt-1 block text-xs font-bold text-rose-300">مطلوب التصحيح</span>}
                            </td>
                            <td className="px-3 py-2.5 text-center">{getIndicatorBadge(fv.fieldValue)}</td>
                            <td className="px-3 py-2.5 text-slate-300">
                              {fv.inactiveReason || <span className="text-slate-600">-</span>}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {!readOnly && spring && hasRole('ADMIN') && note.status !== 'DRAFT' && <AdminNoteIndicatorEditor note={note}
                disabled={loading || actionLoading}
                onRefresh={async () => {
                  const current = await api.getNote(note.id);
                  if (current.id !== note.id || !current.updatedAt) throw new Error('تعذر التحقق من نسخة المذكرة.');
                  setNote(current);
                  onStatusChanged?.();
                  return current;
                }} />}

              {/* Review History Table matching FrmNoteView.cs */}
              {note.reviewHistory && note.reviewHistory.length > 0 && (
                <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 shadow-sm space-y-3">
                  <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                    <span>📜</span>
                    <span>سجل التدقيق وتغيير الحالات</span>
                    <span className="text-xs font-normal text-slate-400">({note.reviewHistory.length} حركة)</span>
                  </h3>

                  <div className="overflow-x-auto rounded-xl border border-slate-800 max-h-48 overflow-y-auto">
                    <table className="w-full text-right text-xs">
                      <thead className="sticky top-0 bg-slate-800/90 backdrop-blur border-b border-slate-700/60 text-slate-300">
                        <tr>
                          <th className="px-3 py-2">الإجراء</th>
                          <th className="px-3 py-2">السبب / الملاحظة</th>
                          <th className="px-3 py-2">المستخدم</th>
                          <th className="px-3 py-2">الدور</th>
                          <th className="px-3 py-2">التاريخ والوقت</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60 text-slate-300">
                        {note.reviewHistory.map((h, i) => (
                          <tr key={i} className="hover:bg-slate-800/30 transition-colors">
                            <td className="px-3 py-2 font-semibold text-teal-300">{h.action}</td>
                            <td className="px-3 py-2 text-slate-300">
                              <p className="whitespace-pre-wrap">{h.reason || '-'}</p>
                              {h.fieldCorrections?.length ? <div className="mt-2 space-y-1 border-t border-slate-700 pt-2">
                                <p className="text-xs font-semibold text-slate-400">ملاحظات بنود هذا الإرجاع</p>
                                {h.fieldCorrections.map(item => <p key={item.fieldId} className="whitespace-pre-wrap text-xs"><span className="font-semibold text-rose-300">{item.fieldName}: </span>{item.remark}</p>)}
                              </div> : null}
                            </td>
                            <td className="px-3 py-2 font-medium">{h.userName || '-'}</td>
                            <td className="px-3 py-2 text-slate-400">{h.userRoleName || '-'}</td>
                            <td className="px-3 py-2 text-slate-400">{formatDate(h.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Attachment Section */}
              {!readOnly && spring && (hasRole('ADMIN') || canEditOwnDraft(user?.role, user?.id, note)) && <AdminAttachmentActions noteId={note.id}
                owner={!hasRole('ADMIN')}
                updatedAt={note.updatedAt || ''} attachments={attachments}
                disabled={actionLoading || attachmentListFailed} onRefresh={refreshAdminAttachments} />}
              {spring && attachmentListFailed && <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                تعذر تحميل قائمة مرفقات المذكرة.
                <button type="button" onClick={() => void fetchNote()} className="mr-2 underline">إعادة تحميل المرفقات</button>
              </div>}
              {spring && !attachmentListFailed && !attachments.length && note.attachmentFileName && <p className="text-xs text-slate-400">لا توجد مرفقات متاحة للقراءة ضمن حدود الحجم المسموح.</p>}
              {(attachments.length > 0 || (!spring && note.attachmentFileName)) && (
                <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 shadow-sm space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-bold text-xs text-slate-200">
                      <span>📎</span>
                      <span>مرفقات المذكرة</span>
                      <span className="text-slate-400 font-normal">({attachments.length || 1} مرفق)</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAttachmentIndex(0);
                        resetImageTransform();
                        setShowAttachmentViewer(true);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-teal-600/20 border border-teal-500/30 text-teal-300 hover:bg-teal-600/30 flex items-center gap-1.5"
                    >
                      <span aria-hidden="true">👁️</span>
                      <span>معاينة مباشرة في الموقع</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {(attachments.length > 0 ? attachments : [{
                      id: '',
                      fileName: note.attachmentFileName || 'مرفق المذكرة',
                      contentType: note.attachmentContentType || 'application/pdf',
                      fileSize: 0,
                      createdAt: note.createdAt
                    }]).map((att, idx) => {
                      const isPdf = att.contentType.includes('pdf') || att.fileName.toLowerCase().endsWith('.pdf');
                      return (
                        <div
                          key={att.id || idx}
                          className="flex items-center justify-between p-2.5 rounded-xl border border-slate-700/70 bg-slate-800/60 hover:bg-slate-800 transition-colors"
                        >
                          <div className="flex items-center gap-2.5 truncate min-w-0">
                            <span className="text-base">{isPdf ? '📄' : '🖼️'}</span>
                            <div className="truncate">
                              <span className="text-xs font-medium text-slate-200 block truncate" title={att.fileName}>
                                {att.fileName}
                              </span>
                              {att.fileSize > 0 && (
                                <span className="text-[10px] text-slate-400">{(att.fileSize / 1024).toFixed(0)} KB</span>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setSelectedAttachmentIndex(idx);
                              resetImageTransform();
                              setShowAttachmentViewer(true);
                            }}
                            className="px-2.5 py-1 text-xs rounded-lg bg-teal-600/20 border border-teal-500/30 text-teal-300 hover:bg-teal-600/30 flex-shrink-0 font-medium"
                          >
                            معاينة
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {!readOnly && spring && hasRole('ADMIN') && note.status === 'APPROVED' && <AdminApprovedMetadataEditor note={note}
                disabled={loading || actionLoading}
                onRefresh={async () => {
                  const current = await api.getNote(note.id);
                  if (current.id !== note.id || !current.updatedAt) throw new Error('تعذر التحقق من نسخة المذكرة.');
                  setNote(current);
                  onStatusChanged?.();
                  return current;
                }} />}

              {!readOnly && spring && hasRole('ADMIN') && <AdminNoteTextEditor note={note}
                disabled={loading || actionLoading}
                onRefresh={async () => {
                  const current = await api.getNote(note.id);
                  if (current.id !== note.id || !current.updatedAt) throw new Error('تعذر التحقق من نسخة المذكرة.');
                  setNote(current);
                  onStatusChanged?.();
                  return current;
                }} />}

              {/* Action Buttons Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-800">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowLinksModal(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-slate-800 border border-slate-700 text-slate-200 hover:bg-slate-700 shadow-sm"
                  >
                    <span>🔗</span>
                    <span>المذكرات المرتبطة</span>
                  </button>

                  {(note.noteTypeName?.includes('إدخال') || note.noteTypeName?.toLowerCase().includes('entry')) && (
                    <button
                      type="button"
                      onClick={() => setShowNoteSourceModal(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-sky-600/20 border border-sky-500/30 text-sky-300 hover:bg-sky-600/30 shadow-sm cursor-pointer"
                    >
                      <span>📦</span>
                      <span>مصدر المذكرة</span>
                    </button>
                  )}

                  {!readOnly && (import.meta.env.VITE_MEMO_BACKEND === 'spring' ? canEditOwnDraft(user?.role, user?.id, note) : canEdit && note.status !== 'APPROVED') && onEditNote && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onEditNote(note.id);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-blue-600/20 border border-blue-500/30 text-blue-300 hover:bg-blue-600/30 shadow-sm"
                    >
                      <span>✏️</span>
                      <span>تعديل المذكرة</span>
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canStartReviewAction && (
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={handleStartReview}
                      className="px-4 py-2 text-xs font-bold rounded-xl bg-blue-600 text-white hover:bg-blue-500 shadow-md disabled:opacity-50"
                    >
                      {actionLoading ? 'جارٍ البدء...' : 'بدء التدقيق'}
                    </button>
                  )}

                  {canActOnReview && (
                    <>
                      <button
                        type="button"
                        disabled={actionLoading}
                        onClick={() => setShowReleaseDialog(true)}
                        className="px-3.5 py-2 text-xs font-semibold rounded-xl bg-slate-700 border border-slate-600 text-slate-200 hover:bg-slate-600 shadow-sm disabled:opacity-50"
                      >
                        فك حجز المراجعة
                      </button>
                      <button
                        type="button"
                        disabled={actionLoading || (spring && !isReviewerOwner)}
                        onClick={openReturn}
                        className="px-3.5 py-2 text-xs font-semibold rounded-xl bg-rose-600/20 border border-rose-500/30 text-rose-300 hover:bg-rose-600/30 shadow-sm disabled:opacity-50"
                      >
                        إعادة للتصحيح
                      </button>
                      <button
                        type="button"
                        disabled={actionLoading}
                        onClick={handleApprove}
                        className="px-4 py-2 text-xs font-bold rounded-xl bg-emerald-600 text-white hover:bg-emerald-500 shadow-md disabled:opacity-50"
                      >
                        {actionLoading ? 'جارٍ الاعتماد...' : 'اعتماد المذكرة'}
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 text-xs font-medium rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800"
                  >
                    إغلاق
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
        {attachmentPane}
        </div>
      </Modal>

      {/* Return for Correction Reason Dialog */}
      {showReturnDialog && (
        <Modal
          isOpen={showReturnDialog}
          onClose={closeReturn}
          title="إعادة المذكرة للتصحيح"
          maxWidth="md"
        >
          <form onSubmit={handleReturnForCorrection} className="space-y-4" dir="rtl">
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-400">
              اختر سبب الإعادة من القائمة. يُطبّق السبب العام على البنود المحددة تلقائياً ما لم تختر سبباً خاصاً بالبند. ويمكنك الاكتفاء بأسباب البنود دون سبب عام.
            </div>
            <div>
              <label htmlFor="memo-return-reason" className="block text-xs font-semibold text-slate-300 mb-1">{spring ? "سبب الإعادة (ملاحظة عامة)" : "سبب الإعادة *"}</label>
              <select
                id="memo-return-reason"
                required={!spring}
                disabled={actionLoading}
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border app-border app-surface app-text p-2.5 text-sm"
              >
                <option value="">{spring ? 'اختر سبباً عاماً (اختياري إذا حددت أسباب البنود)' : 'اختر سبب الإعادة'}</option>
                {RETURN_CORRECTION_REASONS.map(reason => <option key={reason} value={reason}>{reason}</option>)}
              </select>
            </div>
            {spring && <section className="space-y-2" aria-label="بنود التصحيح">
              <h3 className="text-xs font-bold text-slate-200">تحديد بنود التصحيح (اختياري)</h3>
              {returnCatalogState === 'loading' && <p role="status" className="text-xs text-slate-400">جارٍ تحميل بنود الفحص...</p>}
              {returnCatalogState === 'error' && <div className="text-xs text-rose-300" role="alert">
                تعذر تحميل بنود الفحص.
                <button type="button" disabled={actionLoading} onClick={() => note && void loadReturnFields(note.noteTypeId)} className="mr-2 underline">إعادة المحاولة</button>
              </div>}
              {returnCatalogState === 'ready' && returnFields.length === 0 && <p className="text-xs text-slate-400">لا توجد بنود فعالة لهذا النوع.</p>}
              <div className="max-h-64 overflow-y-auto space-y-2">
                {returnFields.map(field => {
                  const selected = Object.prototype.hasOwnProperty.call(returnRemarks, field.fieldId);
                  return <div key={field.fieldId} className={`rounded-lg border p-2.5 ${selected ? 'border-rose-500/40 bg-rose-500/10' : 'border-slate-700 bg-slate-800/50'}`}>
                    <label className="flex items-center gap-2 text-xs text-slate-200">
                      <input type="checkbox" checked={selected} disabled={actionLoading}
                        onChange={event => {
                          const checked = event.target.checked;
                          setReturnRemarks(previous => {
                            const next = { ...previous };
                            if (checked) next[field.fieldId] = '';
                            else delete next[field.fieldId];
                            return next;
                          });
                        }} />
                      {field.fieldNameAr}
                    </label>
                    {selected && <div className="mt-2 text-xs text-rose-200">
                      <label className="block" htmlFor={`memo-return-field-${field.fieldId}`}>ملاحظة التصحيح — {field.fieldNameAr}</label>
                      <select id={`memo-return-field-${field.fieldId}`} required={!generalReason} disabled={actionLoading} value={returnRemarks[field.fieldId]}
                        onChange={event => setReturnRemarks(previous => ({ ...previous, [field.fieldId]: event.target.value }))}
                        className="mt-1 w-full min-h-[44px] rounded-lg border app-border app-surface app-text p-2 text-sm">
                        <option value="">{generalReason ? 'استخدام السبب العام' : 'اختر سبب تصحيح البند'}</option>
                        {RETURN_CORRECTION_REASONS.map(reason => <option key={reason} value={reason}>{reason}</option>)}
                      </select>
                    </div>}
                  </div>;
                })}
              </div>
            </section>}
            {returnError && <p role="alert" className="text-xs text-rose-300">{returnError}</p>}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                disabled={actionLoading}
                onClick={closeReturn}
                className="min-h-[44px] px-4 py-2 text-sm rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={actionLoading || !effectiveReturnReason || invalidGeneralReason || invalidReturnFields || (spring && returnCatalogState !== 'ready')}
                className="min-h-[44px] px-5 py-2 text-sm font-bold rounded-lg bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {actionLoading ? 'جارٍ الحفظ...' : 'تأكيد الإعادة'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Release Review Lock Reason Dialog */}
      {showReleaseDialog && (
        <Modal
          isOpen={showReleaseDialog}
          onClose={() => setShowReleaseDialog(false)}
          title="فك حجز المراجعة"
          maxWidth="md"
        >
          <form onSubmit={handleReleaseReview} className="space-y-4" dir="rtl">
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300">
              سيتم إلغاء قفل المراجعة وتصبح المذكرة متاحة لمراجعين آخرين. يرجى توضيح سبب فك الحجز (حقل إلزامي).
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">سبب فك الحجز *</label>
              <input
                type="text"
                required
                value={releaseReason}
                onChange={(e) => setReleaseReason(e.target.value)}
                placeholder="مثال: تعذر استكمال التدقيق حالياً / تحويل لزميل آخر..."
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-teal-500 focus:outline-none"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setShowReleaseDialog(false)}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={actionLoading || !releaseReason.trim()}
                className="px-4 py-1.5 text-xs font-bold rounded-lg bg-amber-600 text-white hover:bg-amber-500 disabled:opacity-50"
              >
                {actionLoading ? 'جارٍ الحفظ...' : 'تأكيد فك الحجز'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Note Links Modal */}
      {showLinksModal && note && (
        <MemoLinksModal
          isOpen={showLinksModal}
          onClose={() => setShowLinksModal(false)}
          noteId={note.id}
          noteNumber={note.noteNumber}
          allowChanges={canEdit}
          allowSourceChanges={!readOnly && (hasRole('ADMIN') || canEditOwnDraft(user?.role, user?.id, note))}
          onViewNote={(targetId) => {
            setShowLinksModal(false);
            onNavigateNote(targetId);
          }}
          onLinksChanged={fetchNote}
        />
      )}

      {/* Note Source Modal */}
      {showNoteSourceModal && note && (
        <NoteSourceModal
          isOpen={showNoteSourceModal}
          onClose={() => setShowNoteSourceModal(false)}
          noteId={note.id}
          noteNumber={note.noteNumber}
          readOnly={readOnly || (spring ? !hasRole('ADMIN') && !canEditOwnDraft(user?.role, user?.id, note) : !canEdit || note.status === 'APPROVED')}
          onOpenLinksModal={() => {
            setShowNoteSourceModal(false);
            setShowLinksModal(true);
          }}
          onSourceChanged={fetchNote}
        />
      )}
    </>
  );
};
