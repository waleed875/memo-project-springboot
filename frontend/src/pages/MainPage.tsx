import React, { useEffect, useState, useCallback, useRef } from 'react';
import { formatNumber, formatShortDate } from '../services/format';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { NavigationIcon } from '../components/layout/NavigationIcon';
import { OliveDashboardAnalytics } from '../components/layout/OliveDashboardAnalytics';
import { normalizeNoteStatus, type NoteDetailsModel } from '../types/memo';
import type { ActiveNavView } from '../components/layout/AppLayout';
import { MemoEditorModal } from './memos/MemoEditorModal';

interface MainPageProps {
  onNavigate: (view: ActiveNavView | 'analytics') => void;
}

export const MainPage: React.FC<MainPageProps> = ({ onNavigate }) => {
  const { user, role, isAdmin, isReviewer, isDataEntry } = useAuth();
  const [loading, setLoading] = useState(true);
  const canReview = isAdmin || isReviewer;
  const canOpenMaster = isAdmin || isReviewer;
  const requestVersion = useRef(0);
  const [pulseError, setPulseError] = useState(false);
  const [isNewMemoOpen, setIsNewMemoOpen] = useState(false);

  // High-level pulse statistics
  const [stats, setStats] = useState<{
    totalMemos: number | null;
    approvedMemos: number | null;
    pendingReview: number | null;
    activeCompanies: number | null;
    activeFactories: number | null;
  }>({
    totalMemos: null,
    approvedMemos: null,
    pendingReview: null,
    activeCompanies: null,
    activeFactories: null,
  });

  const [recentNotes, setRecentNotes] = useState<NoteDetailsModel[]>([]);

  const loadDashboardPulse = useCallback(async () => {
    const version = ++requestVersion.current;
    setLoading(true);
    setPulseError(false);
    try {
      const [memosRes, approvedRes, reviewRes, companiesRes, factoriesRes] = await Promise.allSettled([
        api.searchNotes({ page: 1, pageSize: 5 }),
        api.searchNotes({ status: 'APPROVED', page: 1, pageSize: 1 }),
        canReview ? api.getReviewQueueItems() : Promise.resolve(null),
        api.getCompanies(),
        api.getFactories(),
      ]);

      if (version !== requestVersion.current) return;
      setPulseError([memosRes, approvedRes, reviewRes, companiesRes, factoriesRes].some(result => result.status === 'rejected'));
      const recentItems = memosRes.status === 'fulfilled' ? memosRes.value.items || [] : [];
      const totalCount = memosRes.status === 'fulfilled' ? memosRes.value.totalCount : null;
      const approvedCount = approvedRes.status === 'fulfilled' ? approvedRes.value.totalCount : null;
      const pendingCount = reviewRes.status === 'fulfilled' ? reviewRes.value?.length ?? null : null;
      const compCount = companiesRes.status === 'fulfilled' ? companiesRes.value.filter((c) => c.isActive).length : null;
      const factCount = factoriesRes.status === 'fulfilled' ? factoriesRes.value.filter((f) => f.isActive).length : null;

      setStats({
        totalMemos: totalCount,
        approvedMemos: approvedCount,
        pendingReview: pendingCount,
        activeCompanies: compCount,
        activeFactories: factCount,
      });
      setRecentNotes(recentItems);
    } catch (err) {
      if (version !== requestVersion.current) return;
      console.error('Failed to load main page pulse', err);
      setStats({ totalMemos: null, approvedMemos: null, pendingReview: null, activeCompanies: null, activeFactories: null });
      setRecentNotes([]);
      setPulseError(true);
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [canReview]);

  useEffect(() => {
    void loadDashboardPulse();
    return () => { ++requestVersion.current; };
  }, [loadDashboardPulse]);

  const getRoleArabicName = (r?: string | null) => {
    switch (r) {
      case 'ADMIN':
        return 'مدير النظام';
      case 'REVIEWER':
        return 'مدقق معتمد';
      case 'DATA_ENTRY':
        return 'مدخل بيانات';
      case 'VIEWER':
        return 'مشاهد ومطلع';
      default:
        return r || 'مستخدم النظام';
    }
  };

  const getStatusBadge = (status: unknown) => {
    const normalized = normalizeNoteStatus(status);
    switch (normalized) {
      case 'APPROVED':
        return <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300">معتمدة</span>;
      case 'UNDER_REVIEW':
        return <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-blue-800 dark:bg-blue-950/80 dark:text-blue-300">قيد التدقيق</span>;
      case 'NEEDS_REVIEW':
        return <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300">بانتظار التدقيق</span>;
      case 'RETURNED_FOR_CORRECTION':
        return <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300">معادة للتصحيح</span>;
      case 'HAS_ERRORS':
        return <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-orange-100 text-orange-800 dark:bg-orange-950/80 dark:text-orange-300">تحوي أخطاء</span>;
      case 'COMPLETE':
        return <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-teal-100 text-teal-800 dark:bg-teal-950/80 dark:text-teal-300">مكتملة</span>;
      case 'DRAFT':
        return <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">مسودة</span>;
      default:
        return <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-600">غير معروف</span>;
    }
  };

  const todayStr = new Intl.DateTimeFormat('ar-SY-u-nu-latn', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(new Date());

  const modules: {view:ActiveNavView|'analytics';title:string;description:string;visible:boolean;detail?:string}[] = [
    {view:'memos',title:'سجل المذكرات',description:'استعراض المذكرات والبحث والمرفقات',visible:true},
    {view:'review',title:'طابور التدقيق والاعتماد',description:'مراجعة البنود والاعتماد والإرجاع',visible:canReview,detail:loading?'جارٍ التحميل...':stats.pendingReview===null?'غير متاح حالياً':stats.pendingReview>0?`${stats.pendingReview} مذكرة معلقة`:'مكتمل حالياً'},
    {view:'master',title:'البيانات الأساسية',description:'الشركات والمعامل وخطوط الإنتاج والبنود',visible:canOpenMaster},
    {view:'reports',title:'مركز التقارير والكشوفات',description:'التقارير الرسمية والتصدير والطباعة',visible:true},
    {view:'incomplete',title:'استكمال المؤشرات',description:'متابعة بنود التفتيش غير المكتملة',visible:isDataEntry||isReviewer||isAdmin},
    {view:'analytics',title:'الرسوم البيانية والتحليلات',description:'تحليل المؤشرات ومقارنة الأداء',visible:import.meta.env.VITE_MEMO_BACKEND!=='spring'||isAdmin},
  ];

  return (
    <div className="olive-dashboard olive-home max-w-[1900px] mx-auto" dir="rtl">
      {/* Welcome Hero Banner */}
      <section className="olive-heading relative overflow-hidden py-2">
        <div className="absolute top-0 left-0 w-48 h-full bg-gradient-to-r from-amber-500/5 to-transparent pointer-events-none" />
        <div className="flex flex-wrap items-center justify-between gap-6 relative z-10">
          <div className="flex items-center gap-4 min-w-0">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-amber-700 dark:text-amber-400 tracking-wide">الجمهورية العربية السورية</span>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 font-semibold">
                  الإصدار 2.0.2
                </span>
              </div>
              <h1 className="text-2xl font-bold app-text mt-1">لوحة المعلومات</h1>
              <h2 className="text-xs app-text-muted">نظام تدقيق المذكرات والرقابة والتفتيش الصناعي</h2>
              <p className="text-xs app-text-muted mt-1">
                مرحباً بك، <strong className="app-text font-bold">{user?.fullName || user?.username}</strong> ({getRoleArabicName(role)}) — اليوم هو {todayStr}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
          {isAdmin && import.meta.env.VITE_MEMO_BACKEND === 'spring' && (
            <a
              href="/?systemStatus=1"
              className="inline-flex items-center rounded-xl border app-border app-surface-muted px-3 py-2 text-xs font-semibold app-text"
            >
              حالة النظام
            </a>
          )}
            {(isDataEntry || isAdmin) && (
              <button
                type="button"
                onClick={() => setIsNewMemoOpen(true)}
                className="btn-primary flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm shadow-sm transition-all"
              >
                <span className="text-lg leading-none">+</span>
                <span>تسجيل مذكرة جديدة</span>
              </button>
            )}
            <button
              type="button"
              onClick={loadDashboardPulse}
              disabled={loading}
              title="تحديث البيانات السريعة"
              className="p-2.5 rounded-xl border app-border app-surface-muted app-hover app-text text-sm transition-colors"
            >
              🔄
            </button>
          </div>
        </div>
      </section>

      {!loading && pulseError && (
        <p role="alert" className="app-surface rounded-xl border app-border p-3 text-sm app-text">
          تعذر تحميل بعض مؤشرات الصفحة الرئيسية. أعد تحديث البيانات للتحقق من القيم غير المتاحة.
        </p>
      )}

      <h2 className="text-sm font-bold app-text">ملخص المذكرات العام</h2>
      {/* Summary KPI Cards */}
      <section className="olive-kpis olive-home-kpis">
        {/* Card 1: Total Memos */}
        <div
          onClick={() => onNavigate('memos')}
          className="app-surface rounded-2xl border app-border p-5 shadow-sm hover:shadow-md transition-shadow cursor-pointer group"
        >
          <div className="olive-kpi-heading flex flex-col-reverse items-center gap-2">
            <span className="text-xs font-semibold app-text-muted">إجمالي المذكرات المسجلة</span>
            <span className="text-xl p-2 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600"><svg className="olive-kpi-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3h11l3 3v15H6z M16 3v4h4 M9 11h8 M9 15h8"/></svg></span>
          </div>
          <div className="olive-kpi-reading mt-3 flex flex-col items-center gap-1">
            <span className="text-3xl font-bold app-text font-mono" dir="ltr">
              {loading || stats.totalMemos === null ? '—' : formatNumber(stats.totalMemos)}
            </span>
            <span className="text-xs app-text-muted">مذكرة تفتيشية</span>
          </div>
          <p className="mt-2 text-[11px] text-blue-600 dark:text-blue-400 group-hover:underline">استعراض السجل الكامل ←</p>
        </div>

        {/* Card 2: Approved Memos */}
        <div
          onClick={() => onNavigate('memos')}
          className="app-surface rounded-2xl border app-border p-5 shadow-sm hover:shadow-md transition-shadow cursor-pointer group"
        >
          <div className="olive-kpi-heading flex flex-col-reverse items-center gap-2">
            <span className="text-xs font-semibold app-text-muted">المذكرات المعتمدة</span>
            <span className="text-xl p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600"><svg className="olive-kpi-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M5 3h12l3 3v15H5z M8 12l3 3 6-7"/></svg></span>
          </div>
          <div className="olive-kpi-reading mt-3 flex flex-col items-center gap-1">
            <span className="text-3xl font-bold text-emerald-600 dark:text-emerald-400 font-mono" dir="ltr">
              {loading || stats.approvedMemos === null ? '—' : formatNumber(stats.approvedMemos)}
            </span>
            <span className="text-xs app-text-muted">مكتملة ومدققة</span>
          </div>
          <p className="mt-2 text-[11px] text-emerald-600 dark:text-emerald-400 group-hover:underline">عرض المذكرات المعتمدة ←</p>
        </div>

        {/* Card 3: Pending Review */}
        {canReview && <div
          onClick={() => onNavigate('review')}
          className="app-surface rounded-2xl border app-border p-5 shadow-sm hover:shadow-md transition-shadow cursor-pointer group"
        >
          <div className="olive-kpi-heading flex flex-col-reverse items-center gap-2">
            <span className="text-xs font-semibold app-text-muted">قيد التدقيق والمراجعة</span>
            <span className="text-xl p-2 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-600"><svg className="olive-kpi-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M5 3h11v11H5z M8 7h5 M8 10h5 M15 17a3 3 0 1 0 6 0 3 3 0 0 0-6 0z M20 20l2 2"/></svg></span>
          </div>
          <div className="olive-kpi-reading mt-3 flex flex-col items-center gap-1">
            <span className="text-3xl font-bold text-amber-600 dark:text-amber-400 font-mono" dir="ltr">
              {loading || stats.pendingReview === null ? '—' : formatNumber(stats.pendingReview)}
            </span>
            <span className="text-xs app-text-muted">تحتاج إجراء</span>
          </div>
          <p className="mt-2 text-[11px] text-amber-600 dark:text-amber-400 group-hover:underline">فتح طابور التدقيق ←</p>
        </div>}

        {/* Card 4: Active Facilities */}
        <div
          onClick={canOpenMaster ? () => onNavigate('master') : undefined}
          className={`app-surface rounded-2xl border app-border p-5 shadow-sm ${canOpenMaster ? 'hover:shadow-md transition-shadow cursor-pointer group' : ''}`}
        >
          <div className="olive-kpi-heading flex flex-col-reverse items-center gap-2">
            <span className="text-xs font-semibold app-text-muted">المنشآت الصناعية الفعالة</span>
            <span className="text-xl p-2 rounded-xl bg-purple-50 dark:bg-purple-950/50 text-purple-600"><svg className="olive-kpi-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 21V10l6 3V7l6 3V3h5v18z M6 17h2 M11 17h2 M16 17h2"/></svg></span>
          </div>
          <div className="olive-kpi-reading mt-3 flex flex-col items-center gap-1">
            <span className="text-3xl font-bold text-purple-600 dark:text-purple-400 font-mono" dir="ltr">
              {loading ? '—' : `${formatNumber(stats.activeCompanies)} / ${formatNumber(stats.activeFactories)}`}
            </span>
            <span className="text-xs app-text-muted">شركة / معمل</span>
          </div>
          {canOpenMaster && <p className="mt-2 text-[11px] text-purple-600 dark:text-purple-400 group-hover:underline">إدارة البيانات الأساسية ←</p>}
        </div>
      </section>

      {isAdmin && import.meta.env.VITE_MEMO_BACKEND === 'spring' && <OliveDashboardAnalytics />}

      {/* Recent Activity Mini-Feed */}
      <section className="olive-panel space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-lg">🕒</span>
            <h3 className="text-sm font-bold app-text">أحدث مذكرات التفتيش المسجلة بالنظام</h3>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('memos')}
            className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline"
          >
            عرض الكل ({loading ? '—' : stats.totalMemos ?? '—'}) ←
          </button>
        </div>

        {loading ? (
          <div className="p-8 text-center app-text-muted text-xs">جارٍ تحميل المذكرات الأخيرة...</div>
        ) : stats.totalMemos === null ? (
          <div className="p-8 text-center app-text-muted text-xs">تعذر تحميل المذكرات الأخيرة.</div>
        ) : recentNotes.length === 0 ? (
          <div className="p-8 text-center app-text-muted text-xs">لا توجد مذكرات مسجلة بعد.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="olive-data-table">
              <thead>
                <tr className="border-b app-border bg-slate-50/50 dark:bg-slate-900/50 text-slate-500 font-semibold">
                  <th className="p-3">رقم المذكرة</th>
                  <th className="p-3">نوع المذكرة</th>
                  <th className="p-3">الشركة / المعمل</th>
                  <th className="p-3">تاريخ الوصول</th>
                  <th className="p-3">الحالة</th>
                  <th className="p-3 text-center">الإجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y app-border">
                {recentNotes.map((note) => (
                  <tr key={note.noteId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="p-3 font-mono font-bold text-blue-600 dark:text-blue-400">{note.noteNumber}</td>
                    <td className="p-3 font-medium app-text">{note.noteTypeName}</td>
                    <td className="p-3 app-text-muted">
                      <span>{note.companyName}</span>
                      {note.factoryName && <span className="text-[11px] block text-slate-400">{note.factoryName}</span>}
                    </td>
                    <td className="p-3 font-mono text-[11px] app-text-muted">
                      {formatShortDate(note.arrivalAt)}
                    </td>
                    <td className="p-3">{getStatusBadge(note.status)}</td>
                    <td className="p-3 text-center">
                      <button
                        type="button"
                        onClick={() => onNavigate('memos')}
                        className="px-3 py-1 rounded-lg border app-border app-surface-muted app-hover app-text text-[11px] font-semibold"
                      >
                        معاينة
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="olive-quick-access" aria-labelledby="quick-access-heading">
        <div className="olive-quick-access-heading">
          <h2 id="quick-access-heading">بوابة الوصول السريع للوحدات</h2>
          <p>الانتقال المباشر إلى أقسام النظام</p>
        </div>
        <div className="olive-module-grid">
          {modules.filter(item=>item.visible).map(item=>(
            <button type="button" key={item.view} className="olive-module" onClick={()=>onNavigate(item.view)}
              aria-label={item.title}>
              <span className="olive-module-icon"><NavigationIcon view={item.view}/></span>
              <span className="olive-module-copy">
                <span className="olive-module-title">{item.title}</span>
                <span className="olive-module-description">{item.description}</span>
                {item.detail&&<span className="olive-module-detail">{item.detail}</span>}
              </span>
              <svg className="olive-module-arrow" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="m14 6-6 6 6 6"/></svg>
            </button>
          ))}
        </div>
      </section>

      {/* New Memo Modal */}
      {isNewMemoOpen && (
        <MemoEditorModal
          isOpen={isNewMemoOpen}
          noteId={null}
          onClose={() => setIsNewMemoOpen(false)}
          onSaved={() => {
            setIsNewMemoOpen(false);
            loadDashboardPulse();
          }}
        />
      )}
    </div>
  );
};
