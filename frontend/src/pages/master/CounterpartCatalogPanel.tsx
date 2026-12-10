import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiRequestError } from '../../services/api';
import { Modal } from '../../components/common/Modal';
import type { CounterpartTypeModel } from '../../types/memo';

type Draft = { id: string | null; nameAr: string; isActive: boolean; revision?: number };
const blank = (): Draft => ({ id: null, nameAr: '', isActive: true });

/** Mounted only for Spring administrators; server checks every command independently. */
export function CounterpartCatalogPanel() {
  const [rows, setRows] = useState<CounterpartTypeModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [blocked, setBlocked] = useState(false);
  const [notice, setNotice] = useState('');
  const busy = useRef(false);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const version = ++generation.current;
    setLoading(true); setLoadError('');
    try {
      const result = await api.getCounterpartTypes(true, abort.signal);
      if (version !== generation.current) return;
      if (!Array.isArray(result) || result.some(row => !row || typeof row.id !== 'string' ||
        typeof row.nameAr !== 'string' || typeof row.isActive !== 'boolean' ||
        !Number.isSafeInteger(row.revision) || row.revision < 1)) throw new Error('استجابة أنواع المقابل غير صالحة.');
      setRows(result);
    } catch (err) {
      if (version !== generation.current) return;
      setRows([]);
      setLoadError(err instanceof Error ? err.message : 'تعذر تحميل أنواع المقابل.');
    } finally {
      if (version === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => { ++generation.current; controller.current?.abort(); };
  }, [load]);

  const open = (row?: CounterpartTypeModel) => {
    if (busy.current || loading || loadError) return;
    setSaveError(''); setBlocked(false); setNotice('');
    setDraft(row ? { ...row } : blank());
  };
  const close = () => {
    if (busy.current) return;
    setDraft(null); setSaveError(''); setBlocked(false);
    if (blocked) void load();
  };
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft || blocked || busy.current || loading || loadError) return;
    const nameAr = draft.nameAr.trim();
    if (!nameAr || nameAr.length > 150) return;
    busy.current = true; setSaving(true); setSaveError('');
    const version = generation.current;
    try {
      const value = { nameAr, isActive: draft.isActive };
      if (draft.id) await api.updateCounterpartType(draft.id, { ...value, expectedRevision: draft.revision! });
      else await api.createCounterpartType(value);
      if (version !== generation.current) return;
      setDraft(null);
      setNotice('تم حفظ نوع المقابل بنجاح.');
      await load();
    } catch (err) {
      if (version !== generation.current) return;
      // A conflict or uncertain write must not be blindly retried with a stale revision.
      const message = err instanceof Error ? err.message : 'تعذر حفظ نوع المقابل.';
      const uncertain = !(err instanceof ApiRequestError) || err.kind !== 'http' ||
        err.status === null || err.status >= 500 || err.status === 409;
      setBlocked(uncertain);
      setSaveError(uncertain ? message + ' أغلق النافذة وأعد تحميل القائمة للتحقق قبل المحاولة مجدداً.' : message);
    } finally {
      busy.current = false; setSaving(false);
    }
  };

  const visible = rows.filter(row => row.nameAr.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()) &&
    (filter === 'all' || row.isActive === (filter === 'active')));

  return <section aria-label="إدارة أنواع المقابل" className="space-y-4" dir="rtl">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-bold app-text">أنواع المقابل</h2>
        <p className="text-sm app-text-muted mt-1">تعريف المقابل غير المتمثل بمذكرة، مثل المياه أو الكهرباء. يمكن تعطيل النوع دون حذفه.</p>
      </div>
      <button type="button" className="btn-primary px-4 py-2 rounded-xl text-sm font-bold" disabled={loading || !!loadError || saving} onClick={() => open()}>إضافة نوع مقابل</button>
    </div>
    <div className="flex flex-wrap items-end gap-3">
      <label className="flex-1 min-w-[180px] text-sm app-text">بحث باسم نوع المقابل
        <input value={search} onChange={e => setSearch(e.target.value)} className="block w-full mt-1 rounded-lg border app-border app-surface app-text p-2" />
      </label>
      <label className="text-sm app-text">حالة النوع
        <select value={filter} onChange={e => setFilter(e.target.value)} className="block mt-1 rounded-lg border app-border app-surface app-text p-2">
          <option value="all">الكل</option><option value="active">فعال</option><option value="inactive">معطل</option>
        </select>
      </label>
      <button type="button" disabled={loading || saving || !!draft} onClick={() => void load()} className="rounded-lg border app-border app-surface app-text app-hover px-3 py-2 text-sm">تحديث أنواع المقابل</button>
    </div>
    {notice && <p role="status" className="text-sm app-text">{notice}</p>}
    {loading && <p role="status" className="text-sm app-text-muted">جارٍ تحميل أنواع المقابل...</p>}
    {loadError && <p role="alert" className="rounded-lg border app-border app-surface p-3 text-sm app-text">{loadError}</p>}
    {!loading && !loadError && <div className="overflow-x-auto rounded-xl border app-border app-surface">
      <table className="w-full text-sm text-right app-text">
        <thead className="app-surface-muted"><tr><th className="p-3">الاسم</th><th className="p-3">الحالة</th><th className="p-3">الإجراءات</th></tr></thead>
        <tbody>
          {visible.map(row => <tr key={row.id} className="border-t app-border">
            <td className="p-3 font-semibold">{row.nameAr}</td>
            <td className="p-3">{row.isActive ? 'فعال' : 'معطل'}</td>
            <td className="p-3"><button type="button" disabled={saving} className="rounded-lg border app-border app-hover px-3 py-2" onClick={() => open(row)} aria-label={'تعديل نوع المقابل '+row.nameAr}>تعديل</button></td>
          </tr>)}
          {!visible.length && <tr><td colSpan={3} className="p-6 text-center app-text-muted">{rows.length ? 'لا توجد نتائج مطابقة.' : 'لا توجد أنواع مقابل معرفة بعد.'}</td></tr>}
        </tbody>
      </table>
    </div>}
    <Modal isOpen={!!draft} onClose={close} title={draft?.id ? 'تعديل نوع المقابل' : 'إضافة نوع مقابل'} maxWidth="md">
      {draft && <form onSubmit={save} className="space-y-4">
        <label className="block text-sm font-semibold app-text">اسم نوع المقابل
          <input required maxLength={150} disabled={saving || blocked} value={draft.nameAr} onChange={e => setDraft({ ...draft, nameAr: e.target.value })} className="block w-full mt-1 rounded-lg border app-border app-surface app-text p-3" />
        </label>
        <label className="flex items-center gap-2 text-sm app-text"><input type="checkbox" checked={draft.isActive} disabled={saving || blocked} onChange={e => setDraft({ ...draft, isActive: e.target.checked })} /> فعال</label>
        <p className="text-xs app-text-muted">تعطيل النوع يمنع اختياره مستقبلاً، ولا يحذف تعريفه أو يلغي احتساب المذكرات المسجلة به ضمن كفاءة الآليات.</p>
        {saveError && <p role="alert" className="rounded-lg border app-border p-3 text-sm app-text">{saveError}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={saving} onClick={close} className="rounded-lg border app-border app-hover px-4 py-2">إلغاء</button>
          <button type="submit" disabled={saving || blocked || !draft.nameAr.trim()} className="btn-primary rounded-lg px-4 py-2 font-bold">{saving ? 'جارٍ الحفظ...' : 'حفظ نوع المقابل'}</button>
        </div>
      </form>}
    </Modal>
  </section>;
}
