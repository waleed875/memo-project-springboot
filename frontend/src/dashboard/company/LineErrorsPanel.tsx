import { useEffect, useState } from 'react'
import { api } from '../../services/api'
import { formatDate, formatNumber, formatPercent } from '../../services/format'
import type { DashboardFilters, DashboardLineErrors } from '../../types/dashboard'

type Result = { key: string; data?: DashboardLineErrors; error?: true }

export function LineErrorsPanel({ filters, refreshKey }: { filters: DashboardFilters; refreshKey: string }) {
  const [minSample,setMinSample]=useState(1)
  const [retry,setRetry]=useState(0)
  const [result,setResult]=useState<Result | null>(null)
  const key=JSON.stringify([filters,minSample,refreshKey,retry])
  useEffect(()=>{
    if (!filters.companyId) return
    const controller=new AbortController()
    api.getLineErrors(filters,minSample,controller.signal).then(data=>{
      if (!controller.signal.aborted) {
        if (data.effectiveFilters.companyId!==filters.companyId || data.lines.some(line=>line.companyId!==filters.companyId))
          setResult({key,error:true})
        else setResult({key,data})
      }
    }).catch(()=>{
      if (!controller.signal.aborted) setResult({key,error:true})
    })
    return ()=>controller.abort()
  },[filters,minSample,key])
  if (!filters.companyId) return null
  const current=result?.key===key ? result : null
  return <section className="company-table-panel app-surface" aria-label="أعلى الأخطاء لكل خط إنتاج" dir="rtl">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2>أعلى الأخطاء لكل خط إنتاج</h2>
        <p className="text-xs app-text-muted">الفترة: {filters.from ? formatDate(filters.from) : 'البداية'} — {filters.to ? formatDate(filters.to) : 'النهاية'} · {filters.dateBasis==='ArrivalDate'?'تاريخ الورود':'تاريخ التحرير'}</p>
        <p className="text-xs app-text-muted mt-1">حتى 10 بنود خاطئة لكل خط، مرتبة حسب العدد. العينة هي القيم المراجعة القابلة للتطبيق للبند؛ لا تشمل المفقودة أو غير المنطبقة.</p>
      </div>
      <label className="text-xs app-text-muted">الحد الأدنى للعينة
        <select className="app-surface app-text border app-border rounded-lg p-2 mx-2" value={minSample} onChange={e=>setMinSample(Number(e.target.value))}>
          {[1,5,10,20,50].map(n=><option key={n} value={n}>{n}</option>)}
        </select>
      </label>
    </div>
    {!current ? <p role="status" className="p-4 app-text-muted">جارٍ تحميل أخطاء خطوط الإنتاج...</p> :
      current.error ? <div role="alert" className="p-4"><p>تعذر تحميل أخطاء خطوط الإنتاج.</p><button type="button" className="btn-primary mt-2 px-3 py-2 rounded-lg" onClick={()=>setRetry(n=>n+1)}>إعادة المحاولة</button></div> :
      current.data!.lines.length===0 ? <p className="company-table-empty">لا توجد خطوط إنتاج ضمن نطاق التصفية.</p> :
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 mt-4">
        {current.data!.lines.map(line=><article key={line.lineId} aria-label={line.factoryName+' — '+line.lineName} className="rounded-xl border app-border p-3">
          <h3 className="font-bold text-sm">{line.lineName}</h3>
          <p className="text-xs app-text-muted">{line.factoryName}</p>
          <p className="text-xs mt-2 app-text">المذكرات: {formatNumber(line.noteCount)} · العينة الكلية: {formatNumber(line.reviewedItems)} · الأخطاء: {formatNumber(line.errorItems)} · غير المراجعة: {formatNumber(line.unreviewedItems)}</p>
          {line.noteCount===0 ? <p className="company-table-empty">لا توجد مذكرات في الفترة المحددة.</p> :
           line.reviewedItems===0 ? <p className="company-table-empty">لا توجد عينة مراجعة قابلة للتطبيق.</p> :
           line.errorItems===0 ? <p className="company-table-empty">لا توجد أخطاء في العينة المراجعة.</p> :
           line.topErrors.length===0 ? <p className="company-table-empty">توجد أخطاء لكن لا يوجد بند يحقق الحد الأدنى للعينة.</p> :
           <div className="company-table-scroll mt-3"><table className="company-table"><thead><tr><th>بند الفحص</th><th>الأخطاء</th><th>العينة</th><th>النسبة</th></tr></thead>
             <tbody>{line.topErrors.map(field=><tr key={field.fieldId}><th scope="row">{field.fieldName}</th><td>{formatNumber(field.errorCount)}</td><td>{formatNumber(field.sampleSize)}</td><td>{formatPercent(field.errorRate)}</td></tr>)}</tbody>
           </table></div>}
        </article>)}
      </div>}
  </section>
}
