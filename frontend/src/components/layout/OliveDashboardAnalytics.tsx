import { useEffect, useState } from 'react'
import { api } from '../../services/api'
import { formatNumber, formatPercent } from '../../services/format'
import type { DashboardFilters, DashboardLookups, DashboardSnapshot, DashboardLineErrors } from '../../types/dashboard'

const initial: DashboardFilters = { from: '', to: '', dateBasis: 'ArrivalDate', companyId: '', factoryId: '', productionLineId: '', noteTypeId: '', status: '' }

export function OliveDashboardAnalytics() {
  const [filters, setFilters] = useState(initial)
  const [lookups, setLookups] = useState<DashboardLookups | null>(null)
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null)
  const [lineErrors, setLineErrors] = useState<DashboardLineErrors | null>(null)
  const [lookupFailed, setLookupFailed] = useState(false)
  const [failed, setFailed] = useState(false)
  const [lineFailed, setLineFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [refresh, setRefresh] = useState(0)
  const invalidDates = !!filters.from && !!filters.to && filters.from > filters.to

  useEffect(() => {
    const controller = new AbortController()
    setLookupFailed(false)
    api.getLookups(controller.signal).then(value => {
      if (!controller.signal.aborted) setLookups(value)
    }).catch(() => { if (!controller.signal.aborted) setLookupFailed(true) })
    return () => controller.abort()
  }, [refresh])

  useEffect(() => {
    const controller = new AbortController()
    setSnapshot(null)
    setLineErrors(null)
    setFailed(false)
    setLineFailed(false)
    if (invalidDates) { setLoading(false); return () => controller.abort() }
    setLoading(true)
    api.getSnapshot(filters, controller.signal).then(value => {
      if (controller.signal.aborted) return
      if (!value.isHealthy) setFailed(true)
      else setSnapshot(value)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    if (filters.companyId) api.getLineErrors(filters, 1, controller.signal)
      .then(value => { if (!controller.signal.aborted) setLineErrors(value) })
      .catch(() => { if (!controller.signal.aborted) setLineFailed(true) })
    return () => controller.abort()
  }, [filters, refresh, invalidDates])

  const monthly = snapshot?.monthlyActivity ?? []
  const maximum = Math.max(1, ...monthly.map(row => row.count))
  const efficiency = snapshot?.companyMetrics?.linkEfficiencyPercentage ?? null
  const quality = snapshot?.companyMetrics?.itemQualityPercentage ?? snapshot?.fieldQuality?.accuracyRate ?? null
  const lines = (lineErrors?.lines ?? []).filter(row => !filters.factoryId || row.factoryId === filters.factoryId)
    .filter(row => row.errorItems > 0).sort((a, b) => b.errorItems - a.errorItems || a.lineName.localeCompare(b.lineName)).slice(0,5)
  return <section className="olive-dashboard" aria-label="تحليلات لوحة المعلومات">
    <div className="olive-panel">
      <div className="olive-heading mb-3"><h2>تحليل الأداء حسب الفترة والمنشأة</h2>
        <button type="button" className="btn-primary rounded-md px-3 py-1.5 text-xs" onClick={() => setRefresh(x => x + 1)}>تحديث التحليل</button>
      </div>
      <div className="olive-dashboard-filters">
        <label>الشركة<select value={filters.companyId} disabled={!lookups}
          onChange={e => setFilters(f => ({ ...f, companyId: e.target.value, factoryId: '' }))}>
          <option value="">جميع الشركات</option>{lookups?.companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></label>
        <label>المعمل<select value={filters.factoryId} disabled={!filters.companyId || !lookups}
          onChange={e => setFilters(f => ({ ...f, factoryId: e.target.value }))}>
          <option value="">جميع المعامل</option>{lookups?.factories.filter(f => f.companyId === filters.companyId).map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select></label>
        <label>من تاريخ<input type="date" value={filters.from} onChange={e => setFilters(f => ({ ...f, from: e.target.value }))}/></label>
        <label>إلى تاريخ<input type="date" value={filters.to} onChange={e => setFilters(f => ({ ...f, to: e.target.value }))}/></label>
      </div>
      <p className="app-text-muted text-xs mt-2">تطبق هذه الفلاتر على الرسوم أدناه. أساس التاريخ: الورود.</p>
      {lookupFailed && <p className="olive-error-text" role="alert">تعذر تحميل خيارات الشركات والمعامل.</p>}
      {invalidDates && <p className="olive-error-text" role="alert">تاريخ البداية يجب ألا يتجاوز تاريخ النهاية.</p>}
      {failed && <p className="olive-error-text" role="alert">تعذر تحميل التحليلات. أعد تحديث التحليل.</p>}
    </div>
    <div className="olive-chart-grid" aria-busy={loading}>
      <section className="olive-panel">
        <h2>مؤشر كفاءة الآليات</h2>
        <div className="olive-donut" style={{ background: efficiency == null ? 'var(--surface-muted)' : `conic-gradient(var(--primary) ${Math.max(0,Math.min(100,efficiency))}%, var(--surface-muted) 0)` }}>
          <div><strong>{loading ? '—' : formatPercent(efficiency)}</strong><small>كفاءة الآليات</small></div>
        </div>
        <p className="text-xs app-text-muted text-center">{!filters.companyId ? 'اختر شركة لعرض كفاءة الآليات' : efficiency == null ? 'لا توجد نسبة منطبقة' : 'مذكرات الإدخال المرتبطة من الإجمالي'}</p>
        <div className="border-t app-border pt-2 mt-2 flex justify-between text-xs"><span>نسبة صحة البنود</span><strong>{loading ? '—' : formatPercent(quality)}</strong></div>
      </section>
      <section className="olive-panel">
        <h2>نشاط المذكرات شهرياً</h2>
        {monthly.length ? <div className="olive-month-chart" aria-label="أعداد المذكرات الشهرية">
          {monthly.map(row => <div className="olive-month-column" key={row.month} title={row.monthLabel + ': ' + row.count}>
            <span>{formatNumber(row.count)}</span><div className="olive-month-track"><div className="olive-month-fill" style={{height: (row.count / maximum * 100) + '%'}}/></div>
            <span>{row.monthLabel}</span>
          </div>)}
        </div> : <p className="olive-empty">{loading ? 'جارٍ تحميل النشاط...' : failed ? 'البيانات غير متاحة' : 'لا توجد بيانات شهرية للفترة'}</p>}
      </section>
      <section className="olive-panel">
        <h2>أعلى الأخطاء حسب خط الإنتاج</h2>
        {!filters.companyId ? <p className="olive-empty">اختر شركة لعرض ترتيب الخطوط.</p> : lineFailed ? <p className="olive-error-text" role="alert">تعذر تحميل أخطاء الخطوط.</p> : !lineErrors ? <p className="olive-empty">{invalidDates ? 'حدد فترة صحيحة.' : 'جارٍ تحميل ترتيب الخطوط...'}</p> : lines.length === 0 ? <p className="olive-empty">لا توجد أخطاء مسجلة ضمن هذا النطاق.</p> :
        <div className="overflow-x-auto"><table className="olive-data-table"><thead><tr><th>خط الإنتاج</th><th>الأخطاء</th></tr></thead><tbody>
          {lines.map(line => <tr key={line.lineId}><td>{line.lineName}<small className="block app-text-muted">{line.factoryName}</small></td><td>{formatNumber(line.errorItems)}</td></tr>)}
        </tbody></table></div>}
      </section>
    </div>
  </section>
}
