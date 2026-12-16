import { formatShortDate } from '../../services/format';
import React, { useEffect, useLayoutEffect, useState, useRef } from 'react';
import { Modal } from '../../components/common/Modal';
import { api, ApiRequestError } from '../../services/api';
import { prepareBasicCreate, type BasicCreateAttempt, type CompanyDuplicateResolution } from '../../services/basicNoteCreate';
import { calculateNoteDelay } from '../../utils/noteDelay';
import {
  IndicatorValue,
  type CompanyModel,
  type CounterpartTypeModel,
  type FactoryModel,
  type NoteModel,
  type NoteTypeFieldModel,
  type NoteTypeModel,
  type ProductionLineModel,
  type NoteStatus,
  type NoteAttachmentModel,
  type NoteLinkCandidateModel,
  type NoteDuplicateModel,
  type DuplicateClassification,
} from '../../types/memo';
import { CreateCounterpartPicker } from './CreateCounterpartPicker';
import { MemoLinksModal } from './MemoLinksModal';
import { NoteSourceModal } from './NoteSourceModal';
import { LocalAttachmentPreview } from './LocalAttachmentPreview';
import { DuplicateResolutionModal } from './DuplicateResolutionModal';

interface MemoEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  noteId?: string | null;
  onSaved: () => void;
}

function getDefaultDates() {
  const now = new Date();
  const arrival = new Date(now);
  arrival.setDate(now.getDate() - 1);
  const writing = new Date(arrival);
  writing.setDate(arrival.getDate() - 3);

  const pad = (n: number) => String(n).padStart(2, '0');
  const format = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  return {
    arrivalAt: format(arrival),
    writingDate: format(writing),
  };
}

export const MemoEditorModal: React.FC<MemoEditorModalProps> = ({
  isOpen,
  onClose,
  noteId,
  onSaved,
}) => {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const basicCreate = import.meta.env.VITE_MEMO_BACKEND === 'spring' && !noteId;
  const [transferLinksEnabled, setTransferLinksEnabled] = useState(false);
  useEffect(() => {
    setTransferLinksEnabled(false);
    if (!basicCreate || !isOpen) return;
    let active = true;
    void (async () => {
      try {
        const capabilities = await api.getNoteLinkCapabilities();
        if (active) setTransferLinksEnabled(capabilities.transferLinksEnabled === true);
      } catch { /* Fail closed: retain the legacy ENTRY/EXIT controls. */ }
    })();
    return () => { active = false; };
  }, [basicCreate, isOpen]);
  const createAttempt = useRef<BasicCreateAttempt | null>(null);
  const createInFlight = useRef(false);
  const [decisionUncertain, setDecisionUncertain] = useState(false);
  const [loadedFieldType, setLoadedFieldType] = useState<string | null>(null);
  const [fieldLoadFailed, setFieldLoadFailed] = useState(false);
  const [lookupRetry, setLookupRetry] = useState(0);
  const requestClose = () => {
    if (createInFlight.current || saving) return;
    if (basicCreate && (createAttempt.current || decisionUncertain) && !window.confirm('نتيجة الحفظ غير مؤكدة. تحقق من سجل المذكرات قبل إعادة الإدخال. هل تريد الإغلاق؟')) return;
    onClose();
  };

  // Lookups
  const [companies, setCompanies] = useState<CompanyModel[]>([]);
  const [factories, setFactories] = useState<FactoryModel[]>([]);
  const [lines, setLines] = useState<ProductionLineModel[]>([]);
  const [noteTypes, setNoteTypes] = useState<NoteTypeModel[]>([]);
  const [fields, setFields] = useState<NoteTypeFieldModel[]>([]);

  // Form State
  const defaultDates = getDefaultDates();
  const [noteNumber, setNoteNumber] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [factoryId, setFactoryId] = useState('');
  const [productionLineId, setProductionLineId] = useState('');
  const [noteTypeId, setNoteTypeId] = useState('');
  const [writingDate, setWritingDate] = useState(defaultDates.writingDate);
  const [arrivalAt, setArrivalAt] = useState(defaultDates.arrivalAt);
  const [notesText, setNotesText] = useState('');
  const [duplicateReason, setDuplicateReason] = useState('');
  const [retainForNext, setRetainForNext] = useState(false);

  // Entry/Exit Note Linking & Flags
  const [isLoot, setIsLoot] = useState(false);
  const [isInvoice, setIsInvoice] = useState(false);
  const [relatedNoteIds, setRelatedNoteIds] = useState<string[]>([]);
  const [alternative, setAlternative] = useState<CounterpartTypeModel | null>(null);
  const [alternativeOpen, setAlternativeOpen] = useState(false);
  const [alternativeRows, setAlternativeRows] = useState<CounterpartTypeModel[]>([]);
  const [alternativeLoading, setAlternativeLoading] = useState(false);
  const [alternativeError, setAlternativeError] = useState('');
  const [alternativeRetry, setAlternativeRetry] = useState(0);
  useEffect(() => {
    setAlternative(null); setAlternativeOpen(false); setAlternativeRows([]); setAlternativeError('');
  }, [basicCreate, isOpen, companyId, noteTypeId, isLoot]);
  useEffect(() => {
    if (!basicCreate || !isOpen || !alternativeOpen) return;
    const abort = new AbortController();
    let active = true;
    setAlternativeLoading(true); setAlternativeError(''); setAlternativeRows([]);
    api.getCounterpartTypes(false, abort.signal).then(rows => {
      if (!active) return;
      if (!Array.isArray(rows) || rows.some(r => !r || typeof r.id !== 'string' ||
          typeof r.nameAr !== 'string' || r.isActive !== true ||
          !Number.isSafeInteger(r.revision) || r.revision < 1)) throw new Error('استجابة أنواع المقابل غير صالحة.');
      setAlternativeRows(rows);
    }).catch(err => {
      if (active) setAlternativeError(err instanceof Error ? err.message : 'تعذر تحميل أنواع المقابل.');
    }).finally(() => { if (active) setAlternativeLoading(false); });
    return () => { active = false; abort.abort(); };
  }, [basicCreate, isOpen, alternativeOpen, alternativeRetry, companyId, noteTypeId]);
  const [linkCandidates, setLinkCandidates] = useState<NoteLinkCandidateModel[]>([]);

  // Concurrency & status tracking from loaded note
  const [expectedUpdatedAt, setExpectedUpdatedAt] = useState<string | null>(null);
  const [existingStatus, setExistingStatus] = useState<NoteStatus | null>(null);
  const [returnReason, setReturnReason] = useState<string | null>(null);

  // Field indicators state (Defaults to Correct)
  const [fieldValues, setFieldValues] = useState<Record<string, { value: IndicatorValue; reason: string }>>({});

  // Attachments state
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [previewFile, setPreviewFile] = useState<File | null>(null);
  const [widePreview, setWidePreview] = useState(false);
  const activePreview = isOpen && previewFile && selectedFiles.includes(previewFile) ? previewFile : null;
  const [duplicatePreviewUrl, setDuplicatePreviewUrl] = useState<string | null>(null);
  const [existingAttachments, setExistingAttachments] = useState<NoteAttachmentModel[]>([]);

  // Duplicates Warning & Detailed Matches
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
  const [duplicatesList, setDuplicatesList] = useState<NoteDuplicateModel[]>([]);
  const [duplicateLookupRetry, setDuplicateLookupRetry] = useState(0);
  const [showDuplicateResolution, setShowDuplicateResolution] = useState(false);
  const duplicateKey = JSON.stringify([noteNumber.trim(), companyId, noteTypeId, writingDate, isInvoice]);
  const [duplicateChoice, setDuplicateChoice] = useState<{key: string; resolution: CompanyDuplicateResolution} | null>(null);
  const selectedResolution = duplicateChoice?.key === duplicateKey ? duplicateChoice.resolution : null;

  // Modals for Links and Note Source
  const [showCreatePicker, setShowCreatePicker] = useState(false);
  const [initialCounterpartPreview, setInitialCounterpartPreview] = useState<NoteLinkCandidateModel | null>(null);
  const [showLinksModal, setShowLinksModal] = useState(false);
  const [showNoteSourceModal, setShowNoteSourceModal] = useState(false);
  const [linkFilterQuery, setLinkFilterQuery] = useState('');
  const [selectedLinkLabels, setSelectedLinkLabels] = useState<Record<string, NoteLinkCandidateModel>>({});
  const pickerActive = Boolean(isOpen && basicCreate && showCreatePicker && companyId && noteTypeId && !isLoot && !alternative);
  const editorWorkspace = useRef<HTMLDivElement>(null);
  const pickerOrigin = useRef<{ button: HTMLButtonElement; scrollTop: number } | null>(null);
  const openPicker = (button: HTMLButtonElement, candidate: NoteLinkCandidateModel | null = null) => {
    pickerOrigin.current = { button, scrollTop: editorWorkspace.current?.closest('.olive-modal-content')?.scrollTop ?? 0 };
    setInitialCounterpartPreview(candidate);
    setShowCreatePicker(true);
  };
  const closePicker = () => { setInitialCounterpartPreview(null); setShowCreatePicker(false); };
  useLayoutEffect(() => {
    const content = editorWorkspace.current?.closest('.olive-modal-content');
    if (!isOpen) { pickerOrigin.current = null; return; }
    if (pickerActive) {
      if (content) content.scrollTop = 0;
      editorWorkspace.current?.querySelector<HTMLInputElement>('input[aria-label="البحث عن مذكرة مقابلة"]')?.focus({ preventScroll: true });
    } else if (pickerOrigin.current) {
      const origin = pickerOrigin.current;
      pickerOrigin.current = null;
      if (origin.button.isConnected) origin.button.focus({ preventScroll: true });
      if (content) content.scrollTop = origin.scrollTop;
    }
  }, [isOpen, pickerActive]);

  // Load initial lookups
  useEffect(() => {
    if (!isOpen) return;
    api.getCompanies().then(setCompanies).catch(console.error);
    api.getNoteTypes().then(setNoteTypes).catch(console.error);
  }, [isOpen]);

  // Load factories when company changes
  useEffect(() => {
    if (!companyId) {
      setFactories([]);
      setFactoryId('');
      return;
    }
    let active = true;
    api.getFactories(companyId).then(data => { if (active) setFactories(data); }).catch(console.error);
    return () => { active = false; };
  }, [companyId]);

  // Load lines when factory changes
  useEffect(() => {
    if (!factoryId) {
      setLines([]);
      setProductionLineId('');
      return;
    }
    let active = true;
    api.getProductionLines(factoryId).then(data => { if (active) setLines(data); }).catch(console.error);
    return () => { active = false; };
  }, [factoryId]);

  // Never let a previous type's field request replace the current type.
  useEffect(() => {
    let active = true;
    setLoadedFieldType(null);
    setFieldLoadFailed(false);
    setFields([]);
    if (!isOpen || !noteTypeId) return;
    api.getNoteTypeFields(noteTypeId).then((data) => {
      if (!active) return;
      const visible = basicCreate ? data.filter(field => field.isActive) : data;
      setFields(visible);
      setFieldValues((prev) => {
        const next = basicCreate ? {} as typeof prev : { ...prev };
        for (const f of visible) {
          next[f.fieldId] = prev[f.fieldId] ?? { value: IndicatorValue.Correct, reason: '' };
        }
        return next;
      });
      setLoadedFieldType(noteTypeId);
    }).catch(() => {
      if (active) setFieldLoadFailed(true);
    });
    return () => { active = false; };
  }, [isOpen, noteTypeId, basicCreate, lookupRetry]);

  // Initial candidates are bounded and role-scoped by the server; search by number remains available.
  useEffect(() => {
    if (!basicCreate) return;
    setLinkCandidates([]);
    setRelatedNoteIds([]);
    setSelectedLinkLabels({});
    setLinkFilterQuery('');
    setShowCreatePicker(false);
  }, [basicCreate, isOpen, companyId, noteTypeId, isLoot]);

  // Fetch link candidates for Entry/Exit notes when company or noteTypeId changes
  useEffect(() => {
    if (basicCreate) return;
    if (!companyId || !noteTypeId) {
      setLinkCandidates([]);
      setRelatedNoteIds([]);
      return;
    }
    const currentType = noteTypes.find((t) => t.id === noteTypeId);
    if (currentType && (currentType.code === 'ENTRY' || currentType.code === 'EXIT')) {
      api.getAvailableLinkCandidates(companyId, noteTypeId, noteId || undefined)
        .then((data) => {
          setLinkCandidates(data);
          if (!noteId) {
            const alreadyLinked = data.filter((c) => c.isLinked).map((c) => c.noteId);
            if (alreadyLinked.length > 0) {
              setRelatedNoteIds(alreadyLinked);
            }
          }
        })
        .catch(console.error);
    } else {
      setLinkCandidates([]);
      setRelatedNoteIds([]);
    }
  }, [companyId, noteTypeId, noteTypes, noteId, basicCreate]);

  // Invalidate prior decisions and the comparison dialog on any key change.
  useEffect(() => {
    setDuplicateChoice(null);
    setShowDuplicateResolution(false);
  }, [duplicateKey]);

  // Check duplicates
  useEffect(() => {
    let active = true;
    setDuplicateWarning(null);
    setDuplicatesList([]);
    if (!isOpen || !noteNumber.trim() || !companyId || !noteTypeId) {
      setDuplicateWarning(null);
      setDuplicatesList([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const currentType = noteTypes.find((t) => t.id === noteTypeId);
        const isExitInvoice = currentType?.code === 'EXIT' && isInvoice;
        const dups = await api.checkDuplicates({
          noteNumber: noteNumber.trim(),
          companyId,
          noteTypeId,
          writingDate: writingDate || undefined,
          currentNoteId: noteId || undefined,
          isInvoice: isExitInvoice,
        });
        if (!active) return;
        setDuplicatesList(dups || []);
        if (dups && dups.length > 0) {
          setDuplicateWarning(basicCreate ? `تنبيه: يوجد ${dups.length} مذكرة بنفس الرقم والشركة. اختر مقارنة المذكرات لتسجيل قرار التكرار.` : `تنبيه: يوجد ${dups.length} مذكرة بنفس الرقم والشركة في النظام. يرجى تدوين سبب الاستمرار أدناه.`);
        } else {
          setDuplicateWarning(null);
        }
      } catch {
        // ignore check errors
      }
    }, 400);
    return () => { active = false; clearTimeout(timer); };
  }, [isOpen, noteNumber, companyId, noteTypeId, writingDate, noteId, isInvoice, noteTypes, basicCreate, duplicateLookupRetry]);

  const handleResolveDuplicateDecision = async (
    classification: DuplicateClassification,
    matchedNoteId: string,
    customReason?: string
  ) => {
    if (basicCreate) {
      if (createInFlight.current || createAttempt.current || decisionUncertain || saving) return;
      if (!duplicatesList.some(d => d.noteId === matchedNoteId && d.companyId === companyId && d.noteTypeId === noteTypeId)) {
        setError('يجب اختيار تصنيف مدعوم ومذكرة مطابقة من القائمة الحالية.');
        return;
      }
      if (classification === 'COMPANY_DUPLICATE_NUMBER') {
        setDuplicateChoice({key: duplicateKey, resolution: {classification, matchedNoteId}});
        setShowDuplicateResolution(false);
        setError(null);
        return;
      }
      createInFlight.current = true;
      setSaving(true);
      setError(null);
      try {
        const result = await api.recordDuplicateDecision({
          classification, matchedNoteId, noteNumber: noteNumber.trim(), companyId, noteTypeId,
          factoryId: factoryId || null, productionLineId: productionLineId || null,
          writingDate: writingDate || null,
          isInvoice: noteTypes.find(t => t.id === noteTypeId)?.code === 'EXIT' && isInvoice,
        });
        setShowDuplicateResolution(false);
        alert(result.message);
        onSaved();
        onClose();
      } catch (err: unknown) {
        const explicitRejection = err instanceof ApiRequestError && err.kind === 'http' && [400,401,403,409].includes(err.status ?? 0);
        if (!explicitRejection) setDecisionUncertain(true);
        setShowDuplicateResolution(false);
        setError(explicitRejection ? err.message : 'نتيجة تسجيل القرار غير مؤكدة. تحقق من سجل العمليات قبل إعادة الإدخال. لن تُعاد المحاولة تلقائياً.');
      } finally {
        createInFlight.current = false;
        setSaving(false);
      }
      return;
    }
    if (customReason) {
      setDuplicateReason(customReason);
    }
    if (classification === 'COMPANY_DUPLICATE_NUMBER') {
      setShowDuplicateResolution(false);
    } else {
      try {
        setSaving(true);
        await api.resolveDuplicate({
          note: {
            noteNumber: noteNumber.trim(),
            companyId,
            factoryId: factoryId || null,
            productionLineId: productionLineId || null,
            noteTypeId,
            writingDate: writingDate || null,
            arrivalAt,
            notes: notesText.trim() || null,
            duplicateReason: customReason || duplicateReason || null,
          },
          resolution: {
            classification,
            matchedNoteId,
          },
          saveAsDraft: false,
          relatedNoteId: relatedNoteIds[0] || null,
        });
        setShowDuplicateResolution(false);
        onClose();
        onSaved();
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'فشلت معالجة التكرار.');
      } finally {
        setSaving(false);
      }
    }
  };

  useEffect(() => {
    if (!activePreview) setWidePreview(false);
    if (!isOpen || (previewFile && !selectedFiles.includes(previewFile))) setPreviewFile(null);
  }, [activePreview, isOpen, previewFile, selectedFiles]);

  // Duplicate dialog previously allocated a new URL on every render.
  useEffect(() => {
    const file = selectedFiles[0];
    setDuplicatePreviewUrl(null);
    if (!isOpen || !showDuplicateResolution || !file ||
        !/\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name)) return;
    const url = URL.createObjectURL(file);
    setDuplicatePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [isOpen, showDuplicateResolution, selectedFiles]);

  // Load existing note if editing
  useEffect(() => {
    if (!isOpen || !noteId) {
      createAttempt.current = null;
      setDecisionUncertain(false);
      setDuplicateChoice(null);
      if (!retainForNext) {
        const defs = getDefaultDates();
        setNoteNumber('');
        setCompanyId('');
        setFactoryId('');
        setProductionLineId('');
        setNoteTypeId('');
        setWritingDate(defs.writingDate);
        setArrivalAt(defs.arrivalAt);
      } else {
        setNoteNumber('');
      }
      setNotesText('');
      setDuplicateReason('');
      setFieldValues({});
      setSelectedFiles([]);
      setExistingAttachments([]);
      setIsLoot(false);
      setIsInvoice(false);
      setRelatedNoteIds([]);
      setExpectedUpdatedAt(null);
      setExistingStatus(null);
      setReturnReason(null);
      setError(null);
      return;
    }

    setLoading(true);
    Promise.all([
      api.getNote(noteId),
      api.getNoteAttachments(noteId).catch(() => []),
      api.getLinkCandidates(noteId, false).catch(() => []),
    ]).then(([n, atts, linked]) => {
      setNoteNumber(n.noteNumber);
      setCompanyId(n.companyId);
      setFactoryId(n.factoryId || '');
      setProductionLineId(n.productionLineId || '');
      setNoteTypeId(n.noteTypeId);
      setWritingDate(n.writingDate || '');
      setArrivalAt(n.arrivalAt?.slice(0, 10) || '');
      setNotesText(n.notes || '');
      setDuplicateReason(n.duplicateReason || '');
      setIsLoot(Boolean(n.isLoot));
      setIsInvoice(Boolean(n.isInvoice));
      setExistingAttachments(atts);
      if (n.relatedNoteIds && n.relatedNoteIds.length > 0) {
        setRelatedNoteIds(n.relatedNoteIds);
      } else if (linked && linked.length > 0) {
        setRelatedNoteIds(linked.map((l) => l.noteId));
      } else {
        setRelatedNoteIds([]);
      }
      setExpectedUpdatedAt(n.updatedAt);
      setExistingStatus(n.status);
      setReturnReason(n.returnReason || null);

      const map: Record<string, { value: IndicatorValue; reason: string }> = {};
      for (const val of n.fieldValues) {
        map[val.fieldId] = { value: val.fieldValue, reason: val.inactiveReason || '' };
      }
      setFieldValues(map);
    }).catch((err) => {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات المذكرة.');
    }).finally(() => setLoading(false));
  }, [isOpen, noteId]);

  const handleMarkAllCorrect = () => {
    setFieldValues((prev) => {
      const next = { ...prev };
      for (const f of fields) {
        next[f.fieldId] = { value: IndicatorValue.Correct, reason: prev[f.fieldId]?.reason || '' };
      }
      return next;
    });
  };

  const handleFieldChange = (fieldId: string, value: IndicatorValue, reason = '') => {
    setFieldValues((prev) => ({
      ...prev,
      [fieldId]: { value, reason: reason ?? prev[fieldId]?.reason ?? '' },
    }));
  };

  const isDefectiveValue = (val: IndicatorValue) => {
    return [
      IndicatorValue.Incorrect,
      IndicatorValue.Missing,
      IndicatorValue.Unclear,
      IndicatorValue.Incomplete,
    ].includes(val);
  };

  const handleDeleteExistingAttachment = async (attachmentId: string, fileName: string) => {
    if (!noteId) return;
    if (!window.confirm(`هل أنت متأكد من حذف المرفق «${fileName}»؟`)) return;
    try {
      await api.deleteNoteAttachment(noteId, attachmentId);
      setExistingAttachments((prev) => prev.filter((a) => a.id !== attachmentId));
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'فشل حذف المرفق.');
    }
  };

  const handleSave = async (saveAsDraft: boolean) => {
    if (saving || createInFlight.current) return;
    setError(null);
    const trimmedNumber = noteNumber.trim();
    if (!trimmedNumber) {
      setError('رقم المذكرة مطلوب.');
      return;
    }

    // Convert Arabic and Persian indic digits to Latin digits for numeric validation
    const normalizedDigits = trimmedNumber
      .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
      .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString());
    if (!/^\d+$/.test(normalizedDigits) || parseInt(normalizedDigits, 10) <= 0) {
      setError('رقم المذكرة يجب أن يكون عدداً صحيحاً موجباً (أرقام فقط مثل: 1234 أو ٥٦٧٨).');
      return;
    }

    if (!companyId) {
      setError('يرجى اختيار الشركة.');
      return;
    }
    if (!noteTypeId) {
      setError('يرجى اختيار نوع المذكرة.');
      return;
    }
    if (!arrivalAt) {
      setError('تاريخ الورود مطلوب.');
      return;
    }

    const dateParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const todayIso = ['year', 'month', 'day'].map(key => dateParts.find(part => part.type === key)?.value).join('-');
    if (arrivalAt > todayIso) {
      setError('تاريخ الورود لا يمكن أن يكون في المستقبل.');
      return;
    }

    if (writingDate && arrivalAt < writingDate) {
      setError('تاريخ كتابة المذكرة لا يمكن أن يكون أحدث من تاريخ الورود.');
      return;
    }

    if (!noteId && selectedFiles.length === 0) {
      setError('يجب إرفاق صورة أو ملف PDF واحد على الأقل لحفظ المذكرة الجديدة.');
      return;
    }

    if (basicCreate && decisionUncertain) {
      setError('تحقق من سجل العمليات قبل بدء عملية حفظ جديدة.');
      return;
    }

    // If duplicate warning exists or duplicateReason already set, enforce duplicateReason
    if (!basicCreate && duplicateWarning && !duplicateReason.trim()) {
      setError('يوجد تكرار لرقم المذكرة مع نفس الشركة. يرجى تدوين سبب الاستمرار رغم التكرار.');
      return;
    }

    if (basicCreate && alternativeOpen && !alternative) {
      setError('اختر نوع المقابل البديل أو ألغِ هذا الاختيار قبل الحفظ.');
      return;
    }
    // Indicator notes/reasons are always optional as requested
    if (basicCreate && loadedFieldType !== noteTypeId) {
      setError('لا يمكن الحفظ قبل تحميل بنود الفحص للنوع المحدد بنجاح.');
      return;
    }
    if (basicCreate) createInFlight.current = true;
    setSaving(true);
    try {
      const fieldList = fields.map((f) => ({
        id: '00000000-0000-0000-0000-000000000000',
        noteId: noteId || '00000000-0000-0000-0000-000000000000',
        fieldId: f.fieldId,
        fieldName: f.fieldNameAr,
        fieldValue: fieldValues[f.fieldId]?.value ?? IndicatorValue.Correct,
        inactiveReason: fieldValues[f.fieldId]?.reason?.trim() || null,
      }));

      const currentType = noteTypes.find((t) => t.id === noteTypeId);
      const isEntry = currentType?.code === 'ENTRY';
      const isExit = currentType?.code === 'EXIT';

      const notePayload: NoteModel = {
        id: noteId || '00000000-0000-0000-0000-000000000000',
        noteNumber: noteNumber.trim(),
        noteTypeId,
        noteTypeName: currentType?.nameAr || '',
        companyId,
        companyName: companies.find((c) => c.id === companyId)?.name || '',
        factoryId: factoryId || null,
        productionLineId: productionLineId || null,
        writingDate: writingDate || null,
        arrivalAt,
        notes: notesText.trim() || null,
        duplicateReason: duplicateReason.trim() || null,
        status: saveAsDraft ? 'DRAFT' : 'NEEDS_REVIEW',
        createdAt: new Date().toISOString(),
        updatedAt: expectedUpdatedAt || new Date().toISOString(),
        fieldValues: fieldList,
        reviewHistory: [],
        isLoot: isEntry ? isLoot : false,
        isInvoice: isExit ? isInvoice : false,
        relatedNoteIds: (isEntry && isLoot) ? [] : relatedNoteIds,
      };

      const primaryRelatedId = (!isLoot && relatedNoteIds.length > 0) ? relatedNoteIds[0] : undefined;
      const targetRelatedIds = (isEntry && isLoot) ? [] : relatedNoteIds;

      let savedNoteId: string;
      if (noteId) {
        const res = await api.updateNote(noteId, {
          note: notePayload,
          saveAsDraft,
          relatedNoteId: primaryRelatedId,
          relatedNoteIds: targetRelatedIds,
        });
        savedNoteId = res.id;
      } else if (basicCreate) {
        const previous = createAttempt.current;
        const attempt = prepareBasicCreate({
          note: notePayload, saveAsDraft,
          selectedFileCount: selectedFiles.length,
          selectedFiles,
          duplicateDetected: Boolean(duplicateWarning),
          duplicateResolution: selectedResolution,
          alternativeCounterpart: isEntry && !isLoot && alternative ? { id: alternative.id, revision: alternative.revision } : null,
        }, previous);
        createAttempt.current = attempt;
        try {
          const result = await api.createBasicNote(attempt.command, attempt.attachments);
          savedNoteId = result.id;
          createAttempt.current = null;
        } catch (err) {
          // An explicit rejection of the first attempt permits correction.
          // Ambiguous outcomes keep the same command IDs, including after a
          // later rejected retry; never silently create a different operation.
          if (!previous && err instanceof ApiRequestError && err.kind === 'http' && [400, 401, 403, 409, 413].includes(err.status ?? 0)) {
            createAttempt.current = null;
            if (err.status === 409) {
              setDuplicateChoice(null);
              setDuplicateWarning(null);
              setDuplicatesList([]);
              setDuplicateLookupRetry(n => n + 1);
              if (alternative) {
                setAlternative(null);
                setAlternativeRetry(n => n + 1);
              }
            }
          }
          throw err;
        }
      } else {
        const res = await api.saveNote({
          note: notePayload,
          saveAsDraft,
          relatedNoteId: primaryRelatedId,
          relatedNoteIds: targetRelatedIds,
        });
        savedNoteId = res.id;
      }

      // Upload multiple attachments if selected
      if (!basicCreate && selectedFiles.length > 0) {
        try {
          await api.uploadNoteAttachments(savedNoteId, selectedFiles);
        } catch (uploadErr: unknown) {
          console.error('Failed to upload attachments:', uploadErr);
          alert('تم حفظ المذكرة بنجاح، لكن تعذر رفع بعض المرفقات: ' + (uploadErr instanceof Error ? uploadErr.message : ''));
        }
      }

      onSaved();

      if (!noteId && retainForNext) {
        // Retain shared fields for next entry
        setNoteNumber('');
        setNotesText('');
        setDuplicateReason('');
        setSelectedFiles([]);
        setExistingAttachments([]);
        setIsLoot(false);
        setIsInvoice(false);
        setRelatedNoteIds([]);
        setAlternative(null); setAlternativeOpen(false);
        setDuplicateWarning(null);
        setDuplicateChoice(null);
        // Reset indicators to Correct
        setFieldValues((prev) => {
          const next = { ...prev };
          for (const f of fields) {
            next[f.fieldId] = { value: IndicatorValue.Correct, reason: '' };
          }
          return next;
        });
        alert('تم حفظ المذكرة بنجاح! تم الإبقاء على بيانات المنشأة والتاريخ لتسريع إدخال المذكرة التالية.');
      } else {
        onClose();
      }
    } catch (err: unknown) {
      setError((err instanceof Error ? err.message : 'فشل حفظ المذكرة.') + (basicCreate && createAttempt.current ? ' — نتيجة العملية غير مؤكدة؛ أعد المحاولة دون تغيير البيانات.' : ''));
    } finally {
      createInFlight.current = false;
      setSaving(false);
    }
  };

  const delayAssessment = calculateNoteDelay(writingDate, arrivalAt);
  const currentNoteType = noteTypes.find((t) => t.id === noteTypeId);
  const isEntryNote = currentNoteType?.code === 'ENTRY';
  const isTransferNote = basicCreate && transferLinksEnabled && currentNoteType?.code === 'TRANSFER';
  const multiLink = isEntryNote || isTransferNote;
  const filteredLinkCandidates = linkCandidates.filter((c) => {
    if (basicCreate || !linkFilterQuery.trim()) return true;
    const q = linkFilterQuery.toLowerCase();
    return (
      c.noteNumber.toLowerCase().includes(q) ||
      c.noteTypeName.toLowerCase().includes(q) ||
      (c.factoryName && c.factoryName.toLowerCase().includes(q))
    );
  });

  return (
    <>
      <Modal
      isOpen={isOpen}
      onClose={pickerActive ? closePicker : requestClose}
      closeLabel={pickerActive ? 'العودة إلى بيانات المذكرة' : undefined}
      title={noteId ? `تعديل مذكرة التدقيق (${noteNumber || ''})` : 'إدخال مذكرة تدقيق جديدة'}
      maxWidth={activePreview || pickerActive ? "full" : "4xl"}
    >
      <div ref={editorWorkspace}>
      <div hidden={pickerActive}>
      <div className={activePreview ? `memo-detail-split ${widePreview ? "memo-detail-split-wide" : ""}` : ""} dir="rtl">
      {loading ? (
        <div className="py-12 text-center text-slate-400">جارٍ تحميل بيانات المذكرة...</div>
      ) : (
        <fieldset disabled={saving} className="memo-detail-pane space-y-6 min-w-0 border-0 p-0" dir="rtl" aria-label="بيانات المذكرة">
          {basicCreate && <p role="status" className="rounded-lg border app-border p-3 text-xs app-text-muted">الإنشاء: حفظ البيانات والمؤشرات والملاحظات والروابط المدعومة وتصنيف التكرار والغنائم والفواتير، مع مرفق واحد مطلوب على الأقل ضمن عملية الحفظ. مرفقات المصادر غير متاحة هنا بعد.</p>}
          {error && (
            <div role="alert" className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-400 font-semibold">
              {error}
            </div>
          )}

          {/* Multiple Attachments Upload & Management */}
          <div className="rounded-xl border border-slate-800 bg-slate-800/40 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <label className="text-xs font-bold text-slate-200 block">{basicCreate ? 'مرفقات المذكرة (حتى عشرة ملفات)' : 'مرفقات المذكرة (صور أو ملفات PDF متعددة)'}{!noteId && <span className="text-rose-400"> * مطلوب مرفق واحد على الأقل</span>}</label>
                <p className="text-[11px] text-slate-400">{basicCreate ? 'حتى عشرة ملفات PDF أو صور مدعومة بإجمالي 10 ميغابايت. تحفظ مع المذكرة في عملية واحدة. آخر ملف هو المرفق الأساسي.' : 'يمكنك رفع أكثر من ملف (PDF أو صور JPG/PNG/WEBP بحجم يصل إلى 20 ميغابايت لكل ملف)'}</p>
              </div>
              <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold shadow-sm transition-all self-start sm:self-auto">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
                <span>إضافة ملفات</span>
                <input
                  type="file"
                  multiple
                  disabled={saving || (basicCreate && Boolean(createAttempt.current))}
                  accept={basicCreate ? '.pdf,.png,.jpg,.jpeg,.bmp,.gif,.tif,.tiff' : '.pdf,image/png,image/jpeg,image/jpg,image/webp'}
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      const newFiles = Array.from(e.target.files);
                      setSelectedFiles((prev) => [...prev, ...newFiles]);
                      setPreviewFile(newFiles[0]);
                    }
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            {/* Existing Attachments (When editing) */}
            {existingAttachments.length > 0 && (
              <div className="space-y-1.5">
                <span className="text-[11px] font-semibold text-slate-300">المرفقات المسجلة حالياً ({existingAttachments.length}):</span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {existingAttachments.map((att) => (
                    <div key={att.id} className="flex items-center justify-between p-2 rounded-lg border border-slate-700 bg-slate-900/80 text-xs">
                      <div className="flex items-center gap-2 truncate">
                        <span className="text-teal-400">{att.contentType.includes('pdf') ? '📄' : '🖼️'}</span>
                        <span className="text-slate-200 truncate font-medium" title={att.fileName}>{att.fileName}</span>
                        <span className="text-[10px] text-slate-400">({(att.fileSize / 1024).toFixed(0)} KB)</span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <a
                          href={api.getAttachmentUrl(noteId!, att.id)}
                          target="_blank"
                          rel="noreferrer"
                          className="px-2 py-1 rounded text-[11px] bg-slate-800 border border-slate-700 text-teal-300 hover:bg-slate-750"
                        >
                          معاينة
                        </a>
                        <button
                          type="button"
                          onClick={() => handleDeleteExistingAttachment(att.id, att.fileName)}
                          className="px-2 py-1 rounded text-[11px] bg-rose-500/15 border border-rose-500/30 text-rose-400 hover:bg-rose-500/25"
                        >
                          حذف
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Newly Staged Files */}
            {selectedFiles.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-slate-700/50">
                <span className="text-[11px] font-semibold text-amber-300">ملفات جديدة محددة للرفع عند الحفظ ({selectedFiles.length}):</span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {selectedFiles.map((file, idx) => (
                    <div key={idx} className="flex items-center justify-between p-2 rounded-lg border border-amber-500/30 bg-amber-950/20 text-xs">
                      <div className="flex items-center gap-2 truncate">
                        <span className="text-amber-400">{file.type.includes('pdf') ? '📄' : '🖼️'}</span>
                        <span className="text-amber-100 truncate font-medium" title={file.name}>{file.name}</span>
                        <span className="text-[10px] text-amber-400/80">({(file.size / 1024).toFixed(0)} KB)</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                      <button type="button" className="central-btn min-h-[44px]" aria-label={`معاينة ${file.name}`}
                        onClick={() => setPreviewFile(file)}>معاينة</button>
                      <button
                        type="button"
                        disabled={saving || (basicCreate && Boolean(createAttempt.current))}
                        onClick={() => {
                          const remaining = selectedFiles.filter((_, i) => i !== idx);
                          setSelectedFiles(remaining);
                          if (previewFile === file) setPreviewFile(remaining[Math.min(idx, remaining.length - 1)] ?? null);
                        }}
                        className="text-rose-400 hover:text-rose-300 px-2 py-0.5 text-xs font-bold"
                        title="إلغاء هذا الملف"
                      >
                        ✕
                      </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Return reason banner if returned for correction */}
          {existingStatus === 'RETURNED_FOR_CORRECTION' && returnReason && (
            <div className="rounded-xl bg-rose-950/30 border border-rose-500/40 p-3.5 text-xs text-rose-300 space-y-1">
              <span className="font-bold text-rose-200 flex items-center gap-1.5">
                <span>⚠️</span>
                <span>المذكرة معادة للتصحيح بواسطة المراجع:</span>
              </span>
              <p className="pr-5 font-semibold text-rose-300 leading-relaxed">{returnReason}</p>
            </div>
          )}

          {basicCreate && selectedResolution && (
            <p role="status" className="rounded-lg border border-amber-500/40 p-3 text-sm app-text">تم اختيار حفظ مذكرة مستقلة برقم مكرر من الشركة. احفظ المذكرة أو أرسلها للمراجعة لتسجيل المخالفة.</p>
          )}
          {duplicateWarning && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <svg className="w-5 h-5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                <span>{duplicateWarning}</span>
              </div>
              {duplicatesList.length > 0 && !decisionUncertain && !createAttempt.current && (
                <button
                  type="button"
                  onClick={() => setShowDuplicateResolution(true)}
                  className="px-3 py-1 rounded-lg bg-amber-600/30 border border-amber-500/40 text-xs font-semibold text-amber-200 hover:bg-amber-600/40 transition-colors whitespace-nowrap cursor-pointer self-start sm:self-auto"
                >
                  🔍 مقارنة المذكرات المتطابقة ({duplicatesList.length})
                </button>
              )}
            </div>
          )}

          {/* Core Info Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">رقم المذكرة *</label>
              <input
                type="text"
                required
                value={noteNumber}
                onChange={(e) => setNoteNumber(e.target.value)}
                placeholder="أرقام فقط مثال: 1234 أو ٥٦٧٨"
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">نوع المذكرة *</label>
              <select
                value={noteTypeId}
                onChange={(e) => {
                  if (basicCreate) { setFieldValues({}); setFields([]); setLoadedFieldType(null); }
                  setNoteTypeId(e.target.value);
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:border-teal-500 focus:outline-none"
              >
                <option value="">-- اختر نوع المذكرة --</option>
                {noteTypes.map((nt) => (
                  <option key={nt.id} value={nt.id}>{nt.nameAr}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">الشركة *</label>
              <select
                value={companyId}
                onChange={(e) => {
                  if (basicCreate) { setFactoryId(''); setProductionLineId(''); setFactories([]); setLines([]); }
                  setCompanyId(e.target.value);
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:border-teal-500 focus:outline-none"
              >
                <option value="">-- اختر الشركة --</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">المعمل (اختياري)</label>
              <select
                value={factoryId}
                disabled={!companyId}
                onChange={(e) => {
                  if (basicCreate) { setProductionLineId(''); setLines([]); }
                  setFactoryId(e.target.value);
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:border-teal-500 focus:outline-none disabled:opacity-40"
              >
                <option value="">-- كافة المعامل / غير محدد --</option>
                {factories.map((f) => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">خط الإنتاج (اختياري)</label>
              <select
                value={productionLineId}
                disabled={!factoryId}
                onChange={(e) => setProductionLineId(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:border-teal-500 focus:outline-none disabled:opacity-40"
              >
                <option value="">-- كافة الخطوط / غير محدد --</option>
                {lines.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                تاريخ التحرير / الكتابة (افتراضياً قبل الورود بـ 3 أيام)
              </label>
              <input
                type="date"
                value={writingDate}
                onChange={(e) => setWritingDate(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                تاريخ الورود / الوصول * (افتراضياً بالأمس)
              </label>
              <input
                type="date"
                required
                value={arrivalAt}
                onChange={(e) => setArrivalAt(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-300 mb-1">حالة التأخير التقديرية</label>
              <div className="py-2 px-3 rounded-lg border border-slate-700/80 bg-slate-800/60 text-xs flex items-center gap-2">
                <span className="text-slate-400">تقييم المدة:</span>
                <span
                  className={`font-semibold px-2 py-0.5 rounded text-[11px] ${
                    !delayAssessment.hasWritingDate
                      ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                      : delayAssessment.isDelayed
                      ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                      : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                  }`}
                >
                  {delayAssessment.displayText}
                </span>
              </div>
            </div>

            {/* Entry Note Flag: Loot & Imports (غنائم ومستوردات) */}
            {isEntryNote && (
              <div className="md:col-span-3 rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-4 transition-all">
                <label className="flex items-start gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={isLoot}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setIsLoot(checked);
                      if (checked) {
                        setRelatedNoteIds([]);
                      }
                    }}
                    className="mt-0.5 h-5 w-5 rounded border-emerald-500/60 bg-slate-900 text-emerald-500 focus:ring-emerald-400 cursor-pointer"
                  />
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-emerald-300">مذكرة غنائم ومستوردات</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        معفية من مذكرة الإخراج المقابلة
                      </span>
                    </div>
                    <p className="text-xs text-emerald-200/80 leading-relaxed">
                      عند تفعيل هذا الخيار، تعتبر المذكرة نظامية ولا تتطلب وجود مذكرة إخراج مقابلة، ويتم احتسابها تلقائياً كإجراء سليم ومطابق في مؤشر كفاءة الآليات ولا تعتبر خللاً غير مربوط.
                    </p>
                  </div>
                </label>
              </div>
            )}

            {/* Exit Note Flag: Invoice Exit (خروج بموجب فاتورة) */}
            {currentNoteType?.code === 'EXIT' && (
              <div className="md:col-span-3 rounded-xl border border-sky-500/40 bg-sky-950/20 p-4 transition-all">
                <label className="flex items-start gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={isInvoice}
                    onChange={(e) => setIsInvoice(e.target.checked)}
                    className="mt-0.5 h-5 w-5 rounded border-sky-500/60 bg-slate-900 text-sky-500 focus:ring-sky-400 cursor-pointer"
                  />
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-sky-300">خروج بموجب فاتورة</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-sky-500/20 text-sky-300 border border-sky-500/30">
                        فاتورة رسمية بدلاً من مذكرة إخراج
                      </span>
                    </div>
                    <p className="text-xs text-sky-200/80 leading-relaxed">
                      تُعامل معاملة مذكرة الإخراج للربط مع مذكرات الإدخال، مع السماح بتكرار رقم الفاتورة للشركة وتجاوز تنبيه التكرار إلا في حال تطابق تاريخ التحرير لنفس الفاتورة تماماً.
                    </p>
                  </div>
                </label>
              </div>
            )}

            {/* Note Source Management for ENTRY notes */}
            {isEntryNote && !isLoot && (
              <div className="md:col-span-3 rounded-xl border border-sky-500/40 bg-sky-950/20 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-bold text-sky-300 flex items-center gap-1.5">
                    <span>📦</span>
                    <span>مصدر مذكرة الإدخال (مذكرات إخراج، فواتير، غنائم ومضبوطات، مصدر آخر)</span>
                  </div>
                  <p className="text-[11px] text-sky-200/80 mt-0.5">
                    {noteId
                      ? 'يمكنك توثيق مراجع مذكرات الإخراج أو إدخال الفواتير والمرفقات ومصادر المذكرة بدقة.'
                      : 'احفظ المذكرة أولاً لتتمكن من إضافة تفاصيل ومرفقات المصدر.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!noteId}
                  onClick={() => setShowNoteSourceModal(true)}
                  className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap transition-all shadow-sm cursor-pointer"
                >
                  إدارة مصدر المذكرة
                </button>
              </div>
            )}

            {basicCreate && isEntryNote && !isLoot && companyId && (
              <section className="md:col-span-3 rounded-xl border app-border app-surface p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold app-text">نوع مقابل بديل</h3>
                  <button type="button" disabled={saving || Boolean(createAttempt.current) || relatedNoteIds.length > 0}
                    className="rounded-lg border app-border app-hover px-3 py-2 text-sm app-text"
                    onClick={() => { setAlternativeOpen(v => !v); setAlternative(null); }}>
                    {alternativeOpen ? 'إلغاء اختيار المقابل البديل' : 'اختيار نوع مقابل بديل'}
                  </button>
                </div>
                <p className="text-xs app-text-muted">للمذكرة التي لا مقابل لها من مذكرات الإخراج أو المناقلة. يُحتسب المقابل البديل المسجل ضمن كفاءة الآليات دون الحاجة إلى مذكرة مقابلة. عند تفعيل أنواع المقابل في قاعدة البيانات، يلزم تحديد مقابل صحيح قبل الإرسال للتدقيق؛ ويمكن حفظ المسودة دون مقابل.</p>
                {alternativeOpen && <>
                  {alternativeLoading && <p role="status" className="text-xs app-text-muted">جارٍ تحميل أنواع المقابل...</p>}
                  {alternativeError && <div role="alert" className="text-sm app-text">{alternativeError} <button type="button" disabled={saving} className="underline" onClick={() => setAlternativeRetry(n => n + 1)}>إعادة تحميل أنواع المقابل</button></div>}
                  {!alternativeLoading && !alternativeError && <label className="block text-sm app-text">نوع المقابل البديل
                    <select disabled={saving || Boolean(createAttempt.current)} value={alternative?.id ?? ''} className="block w-full rounded-lg border app-border app-surface app-text p-2 mt-1"
                      onChange={e => setAlternative(alternativeRows.find(row => row.id === e.target.value) ?? null)}>
                      <option value="">اختر نوع المقابل</option>
                      {alternativeRows.map(row => <option key={row.id} value={row.id}>{row.nameAr}</option>)}
                    </select>
                  </label>}
                  {!alternativeLoading && !alternativeError && alternativeRows.length === 0 && <p className="text-xs app-text-muted">لا توجد أنواع مقابلة فعالة. يمكن للمدير تعريفها من البيانات الأساسية.</p>}
                </>}
              </section>
            )}

            {/* Entry/Exit Note Linking during Creation or Editing */}
            {isLoot ? (
              <div className="md:col-span-3 rounded-xl border border-emerald-500/40 bg-emerald-950/25 p-3.5 flex items-center gap-3">
                <span className="text-2xl">🛡️</span>
                <div className="text-xs text-emerald-200 leading-relaxed">
                  <span className="font-bold text-emerald-300">ملاحظة الربط:</span> المذكرة مصنفة كـ «غنائم ومستوردات» وهي معفية نظامياً من الربط بمذكرات إخراج، وتُحتسب مطابقة تلقائياً في مؤشر كفاءة الآليات.
                </div>
              </div>
            ) : (
              (linkCandidates.length > 0 || ((noteId || basicCreate) && companyId && (currentNoteType?.code === 'ENTRY' || currentNoteType?.code === 'EXIT' || isTransferNote))) && (
                <div className="md:col-span-3 rounded-xl border border-teal-500/40 bg-teal-950/20 p-3.5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <label className="text-xs font-bold text-teal-300 flex items-center gap-1.5">
                      <span>🔗</span>
                      <span>
                        {isEntryNote
                          ? (transferLinksEnabled ? 'ربط مذكرة الإدخال بمذكرات الإخراج أو المناقلة لنفس الشركة' : 'ربط مذكرة الإدخال بمذكرات الإخراج المقابلة (مذكرة، مذكرتان، أو أكثر لنفس الشركة)')
                          : isTransferNote ? 'ربط مذكرة المناقلة بمذكرات الإدخال لنفس الشركة' : 'ربط مذكرة الإخراج بمذكرة الإدخال المقابلة لنفس الشركة'}
                      </span>
                    </label>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-teal-400 font-semibold">({basicCreate ? relatedNoteIds.length + " محددة" : linkCandidates.length + " نتيجة"})</span>
                      {noteId && (
                        <button
                          type="button"
                          onClick={() => setShowLinksModal(true)}
                          className="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-teal-600/30 border border-teal-500/40 text-teal-200 hover:bg-teal-600/40 transition-colors cursor-pointer"
                        >
                          فتح نافذة الربط المتقدمة
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Selected Linked Notes Chips */}
                  {relatedNoteIds.length > 0 && (
                    <div className="space-y-1.5">
                      <span className="text-[11px] font-semibold text-slate-300">
                        {multiLink ? `المذكرات المقابلة المرتبطة (${relatedNoteIds.length}):` : 'المذكرة المقابلة المرتبطة:'}
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {relatedNoteIds.map((rId) => {
                          const cand = linkCandidates.find((c) => c.noteId === rId) ?? selectedLinkLabels[rId];
                          return (
                            <span
                              key={rId}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-teal-900/50 border border-teal-500/50 text-teal-200 text-xs font-semibold"
                            >
                              <span>🔗 مذكرة رقم {cand ? cand.noteNumber : rId.slice(0, 8)}{cand && ` (${cand.noteTypeName})`}</span>
                              {cand?.isInvoice && (
                                <span className="px-1 py-0.2 rounded text-[9px] bg-sky-500/20 text-sky-300 border border-sky-500/30 font-normal">
                                  فاتورة
                                </span>
                              )}
                              {cand && <span className="text-[10px] text-teal-300/70">({formatShortDate(cand.arrivalAt)})</span>}
                              {basicCreate && cand && <button type="button" className="central-btn" aria-label={`معاينة المقابل المحدد ${cand.noteNumber}`} disabled={saving || alternativeOpen || Boolean(createAttempt.current)} onClick={event => openPicker(event.currentTarget, cand)}>معاينة</button>}
                              <button
                                type="button"
                                onClick={() => setRelatedNoteIds((prev) => prev.filter((id) => id !== rId))}
                                className="mr-1 text-teal-300 hover:text-rose-400 font-bold text-sm cursor-pointer"
                                title="إلغاء الربط بهذه المذكرة"
                              >
                                ×
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {basicCreate ? (
                    <button type="button" className="btn-primary rounded-lg px-4 py-2 text-sm" disabled={saving || alternativeOpen || Boolean(createAttempt.current)} onClick={event=>openPicker(event.currentTarget)}>اختيار المذكرات المقابلة</button>
                  ) : (
                  <div className="space-y-1.5">
                    {(linkCandidates.length > 3) && (
                      <input
                        type="text"
                        value={linkFilterQuery}
                        onChange={(e) => setLinkFilterQuery(e.target.value)}
                        aria-label="البحث عن مذكرة مقابلة"
                        maxLength={100}
                        placeholder="تصفية المذكرات المقابلة بالرقم أو المصنع..."
                        className="w-full rounded-lg border border-teal-500/30 bg-slate-900/80 px-2.5 py-1 text-xs text-slate-200 placeholder-slate-500 focus:border-teal-400 focus:outline-none"
                      />
                    )}
                    <select
                      aria-label="اختيار المذكرة المقابلة"
                      value={!multiLink ? (relatedNoteIds[0] || '') : ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val) {
                          if (!multiLink) setRelatedNoteIds([]);
                          return;
                        }
                        if (multiLink) {
                          if (!relatedNoteIds.includes(val)) {
                            setRelatedNoteIds((prev) => [...prev, val]);
                          }
                        } else {
                          setRelatedNoteIds([val]);
                        }
                      }}
                      className="w-full rounded-lg border border-teal-500/50 bg-slate-900 px-3 py-2 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
                    >
                      <option value="">
                        {isEntryNote
                          ? (transferLinksEnabled ? '+ اختر مذكرة إخراج أو مناقلة...' : '+ اختر مذكرة إخراج لإضافتها إلى قائمة المذكرات المرتبطة...')
                          : isTransferNote ? '+ اختر مذكرة إدخال لإضافتها...' : '-- اختر مذكرة إدخال للربط معها (أو اختر هذا الخيار لإلغاء الربط) --'}
                      </option>
                      {filteredLinkCandidates
                        .filter((c) => multiLink ? !relatedNoteIds.includes(c.noteId) : true)
                        .map((c) => (
                          <option key={c.noteId} value={c.noteId}>
                            مذكرة رقم {c.noteNumber} ({c.noteTypeName}) {c.isInvoice ? '[فاتورة] ' : ''}— تاريخ الورود: {formatShortDate(c.arrivalAt)} {c.factoryName ? `— ${c.factoryName}` : ''} {c.isLinked ? '✓ [مرتبطة حالياً]' : ''}
                          </option>
                        ))}
                    </select>
                  </div>


                  )}

                  <p className="text-[11px] text-teal-300/80 leading-relaxed">
                    {isEntryNote
                      ? (transferLinksEnabled ? 'يمكن اختيار مذكرات إخراج ومناقلة معاً. يتم توثيق الروابط عند الحفظ.' : 'يمكن ربط مذكرة الإدخال بأكثر من مذكرة إخراج. يتم توثيق الربط وحساب كفاءة الآليات تلقائياً فور الحفظ.')
                      : isTransferNote ? 'يمكن اختيار عدة مذكرات إدخال من الشركة نفسها. يتم توثيق الروابط عند الحفظ.' : 'سيتم إنشاء الربط الثنائي بين المذكرتين تلقائياً وتوثيق ذلك في سجل التدقيق فور الحفظ.'}
                  </p>
                </div>
              )
            )}

            <div className="md:col-span-3">
              <label className="block text-xs font-semibold text-slate-300 mb-1">ملاحظات مدخل البيانات</label>
              <input
                type="text"
                value={notesText}
                onChange={(e) => setNotesText(e.target.value)}
                placeholder="أي ملاحظات عامة حول المذكرة أو استثناءات..."
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:border-teal-500 focus:outline-none"
              />
            </div>

            {/* Duplicate Reason input if duplicate is detected or already has value */}
            {!basicCreate && (duplicateWarning || duplicateReason) && (
              <div className="md:col-span-3 rounded-xl border border-amber-500/40 bg-amber-950/20 p-3.5 space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <label className="block text-xs font-bold text-amber-300">
                    سبب الاستمرار رغم تكرار رقم المذكرة مع نفس الشركة *
                  </label>
                  {duplicatesList.length > 0 && !decisionUncertain && !createAttempt.current && (
                    <button
                      type="button"
                      onClick={() => setShowDuplicateResolution(true)}
                      className="px-3 py-1 rounded-lg bg-amber-600/30 border border-amber-500/40 text-xs font-semibold text-amber-200 hover:bg-amber-600/40 transition-colors whitespace-nowrap cursor-pointer self-start sm:self-auto"
                    >
                      🔍 مقارنة المذكرات المتطابقة ({duplicatesList.length})
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  required
                  value={duplicateReason}
                  onChange={(e) => setDuplicateReason(e.target.value)}
                  placeholder="مثال: مذكرة تعديلية رسمية / محضر إلحاقي برقم مختلف..."
                  className="w-full rounded-lg border border-amber-500/50 bg-slate-900 px-3 py-2 text-sm text-amber-100 placeholder-amber-500/50 focus:border-amber-400 focus:outline-none"
                />
              </div>
            )}
          </div>

          {/* Dynamic Indicators Section with Default Correct and Non-Mandatory Reason for Correct */}
          <div className="rounded-xl border border-slate-800 bg-slate-800/30 p-4">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-200">حقول المؤشرات المطلوبة للمراجعة</h3>
                <p className="text-xs text-slate-400">جميع المؤشرات مهيأة كـ «صحيح» افتراضياً. ملاحظات البنود اختيارية.</p>
              </div>
              {fields.length > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllCorrect}
                  className="rounded-lg bg-emerald-600/20 border border-emerald-500/30 px-3 py-1 text-xs font-semibold text-emerald-400 hover:bg-emerald-600/30"
                >
                  ✓ تعيين الكل صحيح
                </button>
              )}
            </div>

            {fieldLoadFailed ? (
              <div role="alert" className="p-3 text-xs app-text-muted">تعذر تحميل بنود الفحص. <button type="button" className="underline" onClick={() => setLookupRetry(value => value + 1)}>إعادة تحميل البنود</button></div>
            ) : noteTypeId && loadedFieldType !== noteTypeId ? (
              <p role="status" className="p-3 text-xs app-text-muted">جارٍ تحميل بنود الفحص...</p>
            ) : fields.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">
                {noteTypeId ? 'لا توجد حقول مؤشرات معرفة لهذا النوع.' : 'يرجى اختيار نوع المذكرة أولاً لعرض المؤشرات.'}
              </div>
            ) : (
              <div className="space-y-3">
                {fields.map((f) => {
                  const current = fieldValues[f.fieldId]?.value ?? IndicatorValue.Correct;
                  const isDefective = isDefectiveValue(current);
                  return (
                    <div
                      key={f.fieldId}
                      className="p-3 rounded-lg border border-slate-700/60 bg-slate-800/60 space-y-2"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-medium text-slate-200">{f.fieldNameAr}</span>
                          {f.isRequired && <span className="text-rose-400 text-xs">*</span>}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleFieldChange(f.fieldId, IndicatorValue.Correct)}
                            className={`px-2.5 py-1 text-xs rounded-md font-semibold transition-all ${
                              current === IndicatorValue.Correct
                                ? 'bg-emerald-600 text-white shadow-sm'
                                : 'bg-slate-700/60 text-slate-300 hover:bg-slate-700'
                            }`}
                          >
                            صحيح
                          </button>
                          <button
                            type="button"
                            onClick={() => handleFieldChange(f.fieldId, IndicatorValue.Incorrect)}
                            className={`px-2.5 py-1 text-xs rounded-md font-semibold transition-all ${
                              current === IndicatorValue.Incorrect
                                ? 'bg-rose-600 text-white shadow-sm'
                                : 'bg-slate-700/60 text-slate-300 hover:bg-slate-700'
                            }`}
                          >
                            غير صحيح
                          </button>
                          <button
                            type="button"
                            onClick={() => handleFieldChange(f.fieldId, IndicatorValue.Missing)}
                            className={`px-2.5 py-1 text-xs rounded-md font-semibold transition-all ${
                              current === IndicatorValue.Missing
                                ? 'bg-amber-600 text-white shadow-sm'
                                : 'bg-slate-700/60 text-slate-300 hover:bg-slate-700'
                            }`}
                          >
                            مفقود
                          </button>
                          <button
                            type="button"
                            onClick={() => handleFieldChange(f.fieldId, IndicatorValue.Incomplete)}
                            className={`px-2.5 py-1 text-xs rounded-md font-semibold transition-all ${
                              current === IndicatorValue.Incomplete
                                ? 'bg-orange-600 text-white shadow-sm'
                                : 'bg-slate-700/60 text-slate-300 hover:bg-slate-700'
                            }`}
                          >
                            غير مكتمل
                          </button>
                          <button
                            type="button"
                            onClick={() => handleFieldChange(f.fieldId, IndicatorValue.Unclear)}
                            className={`px-2.5 py-1 text-xs rounded-md font-semibold transition-all ${
                              current === IndicatorValue.Unclear
                                ? 'bg-purple-600 text-white shadow-sm'
                                : 'bg-slate-700/60 text-slate-300 hover:bg-slate-700'
                            }`}
                          >
                            غير واضح
                          </button>
                          <button
                            type="button"
                            onClick={() => handleFieldChange(f.fieldId, IndicatorValue.NotApplicable)}
                            className={`px-2.5 py-1 text-xs rounded-md font-semibold transition-all ${
                              current === IndicatorValue.NotApplicable
                                ? 'bg-slate-600 text-white shadow-sm'
                                : 'bg-slate-700/60 text-slate-300 hover:bg-slate-700'
                            }`}
                          >
                            غير منطبق
                          </button>
                          <button
                            type="button"
                            onClick={() => handleFieldChange(f.fieldId, IndicatorValue.Unreviewed)}
                            className={`px-2.5 py-1 text-xs rounded-md font-semibold transition-all ${
                              current === IndicatorValue.Unreviewed
                                ? 'bg-slate-500 text-white shadow-sm'
                                : 'bg-slate-700/30 text-slate-400 hover:bg-slate-700'
                            }`}
                          >
                            غير مدقق
                          </button>
                        </div>
                      </div>

                      {/* Reason Input: Always optional as requested */}
                      <div className="pt-2 border-t border-slate-700/30 flex flex-col sm:flex-row sm:items-center gap-2">
                        <label className={`text-xs sm:w-44 flex-shrink-0 ${isDefective ? 'font-medium text-rose-300' : 'text-slate-400'}`}>
                          {isDefective ? 'سبب عدم الصلاحية (اختياري)' : 'ملاحظة إضافية (اختيارية)'}
                        </label>
                        <input
                          type="text"
                          value={fieldValues[f.fieldId]?.reason || ''}
                          onChange={(e) => handleFieldChange(f.fieldId, current, e.target.value)}
                          placeholder={isDefective ? 'أدخل سبب عدم الصلاحية أو الملاحظة (اختياري)...' : 'ملاحظة للبند إن وجدت (اختياري، لا يعيق الحفظ)...'}
                          className={`w-full rounded-lg border px-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none ${
                            isDefective
                              ? 'border-rose-500/40 bg-slate-900 focus:border-rose-400'
                              : 'border-slate-700/60 bg-slate-900/60 focus:border-teal-500'
                          }`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Retain for Next Entry Checkbox (Only when creating new note) */}
          {!noteId && (
            <div className="flex items-center gap-2 p-3 rounded-xl border border-slate-800 bg-slate-800/30">
              <input
                type="checkbox"
                id="retainForNext"
                checked={retainForNext}
                onChange={(e) => setRetainForNext(e.target.checked)}
                className="w-4 h-4 rounded border-slate-700 text-teal-600 focus:ring-teal-500 bg-slate-800 cursor-pointer"
              />
              <label htmlFor="retainForNext" className="text-xs text-slate-300 cursor-pointer select-none">
                الاحتفاظ بالبيانات المشتركة (الشركة، المعمل، الخط، التاريخ) لتسريع إدخال المذكرة التالية
              </label>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-4 border-t border-slate-800">
            <button
              type="button"
              onClick={requestClose}
              className="w-full sm:w-auto rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800"
            >
              إلغاء
            </button>

            <div className="flex items-center gap-3 w-full sm:w-auto">
              <button
                type="button"
                disabled={saving || (basicCreate && (!noteTypeId || loadedFieldType !== noteTypeId))}
                onClick={() => handleSave(true)}
                className="flex-1 sm:flex-none rounded-lg border border-slate-600 bg-slate-700/50 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                حفظ كمسودة
              </button>
              <button
                type="button"
                disabled={saving || (basicCreate && (!noteTypeId || loadedFieldType !== noteTypeId))}
                onClick={() => handleSave(false)}
                className="flex-1 sm:flex-none rounded-lg bg-teal-600 px-5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-teal-500 disabled:opacity-50"
              >
                {saving ? 'جارٍ الحفظ...' : 'إرسال للمراجعة'}
              </button>
            </div>
          </div>
        </fieldset>
      )}
      {!loading && activePreview && <section className="memo-preview-pane rounded-xl border app-border app-surface p-3 space-y-3" aria-label="معاينة المرفق قبل الحفظ">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold text-sm">معاينة المرفق قبل الحفظ</h3>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="central-btn min-h-[44px]" onClick={() => setWidePreview(v => !v)}>{widePreview ? 'عرض متوازن' : 'توسيع المعاينة'}</button>
            <button type="button" className="central-btn min-h-[44px]" onClick={() => setPreviewFile(null)}>إغلاق المعاينة</button>
          </div>
        </div>
        <p className="text-xs app-text-muted">معاينة محلية — لا يُرسل الملف إلى الخادم إلا عند الحفظ.</p>
        <div className="flex flex-wrap gap-2" aria-label="اختيار المرفق للمعاينة">
          {selectedFiles.map((file, index) => <button type="button" key={index} aria-pressed={file === activePreview}
            className="central-btn min-h-[44px] max-w-full break-all" onClick={() => setPreviewFile(file)}>{index + 1}. {file.name}</button>)}
        </div>
        <LocalAttachmentPreview key={selectedFiles.indexOf(activePreview)} file={activePreview}/>
      </section>}
      </div>
      </div>
      {pickerActive && (
      <CreateCounterpartPicker embedded key={companyId+':'+noteTypeId} companyId={companyId} noteTypeId={noteTypeId} sourceNumber={noteNumber}
        companyName={companies.find(c=>c.id===companyId)?.name||''} factories={factories} multi={multiLink} transferEnabled={transferLinksEnabled}
        initial={relatedNoteIds.map(id=>selectedLinkLabels[id]).filter(Boolean)} initialPreview={initialCounterpartPreview}
        sourceFiles={selectedFiles} sourceFileIndex={activePreview ? selectedFiles.indexOf(activePreview) : Math.max(0,selectedFiles.length-1)}
        onClose={closePicker}
        onApply={items=>{setRelatedNoteIds(items.map(c=>c.noteId));setSelectedLinkLabels(Object.fromEntries(items.map(c=>[c.noteId,c])));closePicker();}}
      />
      )}
      </div>
    </Modal>

    {showDuplicateResolution && (
      <DuplicateResolutionModal
        isOpen={showDuplicateResolution}
        springMode={basicCreate}
        busy={saving}
        onClose={() => setShowDuplicateResolution(false)}
        currentNote={{
          noteNumber: noteNumber.trim(),
          companyName: companies.find((c) => c.id === companyId)?.name,
          factoryName: factories.find((f) => f.id === factoryId)?.name,
          productionLineName: lines.find((l) => l.id === productionLineId)?.name,
          noteTypeName: currentNoteType?.nameAr,
          writingDate,
          arrivalAt,
          duplicateReason,
          attachmentPreviewUrl: duplicatePreviewUrl,
          attachmentFileName: selectedFiles.length > 0 ? selectedFiles[0].name : existingAttachments[0]?.fileName,
        }}
        duplicates={duplicatesList}
        onApplyDecision={handleResolveDuplicateDecision}
      />
    )}

    {showNoteSourceModal && noteId && (
      <NoteSourceModal
        isOpen={showNoteSourceModal}
        onClose={() => setShowNoteSourceModal(false)}
        noteId={noteId}
        noteNumber={noteNumber}
        onOpenLinksModal={() => {
          setShowNoteSourceModal(false);
          setShowLinksModal(true);
        }}
      />
    )}

    {showLinksModal && noteId && (
      <MemoLinksModal
        isOpen={showLinksModal}
        onClose={() => setShowLinksModal(false)}
        noteId={noteId}
        noteNumber={noteNumber}
        allowChanges={true}
        onLinksChanged={() => {
          if (companyId && noteTypeId) {
            api.getAvailableLinkCandidates(companyId, noteTypeId, noteId).then((data) => {
              setLinkCandidates(data);
              const alreadyLinked = data.filter((c) => c.isLinked).map((c) => c.noteId);
              setRelatedNoteIds(alreadyLinked);
            }).catch(console.error);
          }
        }}
      />
    )}
  </>
  );
};
