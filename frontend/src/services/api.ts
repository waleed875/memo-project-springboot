import type { DashboardLineErrors, CompanyMetrics, CompanyMonthlyRow, DashboardFilters, DashboardLookups, DashboardSnapshot, ReviewQueueResult } from '../types/dashboard'
import type {
  CompanyModel,
  CounterpartTypeModel,
  FactoryModel,
  ProductionLineModel,
  NoteTypeModel,
  NoteTypeFieldModel,
  NoteTypeFieldDefinitionModel,
  NoteModel,
  NoteDetailsModel,
  PagedResult,
  UserModel,
  RoleModel,
  AuditLogModel,
  IncompleteIndicatorQueueItemModel,
  ReviewQueueItemModel,
  ReportMeta,
  IndicatorValue,
  NoteLinkCandidateModel,
  NoteAttachmentModel,
  ReportIdentitySettingsModel,
  CompanyReportDataModel,
  NoteSourceModel,
  SaveNoteSourceRequest,
  NoteDuplicateModel
} from '../types/memo'
import { t } from '../i18n'
import { decodeNoteIndicators } from './indicatorValues'
import type { BasicCreateAttempt } from './basicNoteCreate'
import type { OwnerDraftBody } from './ownerDraftEdit'

export interface SetupPayload {
  host: string
  port: number
  database: string
  username: string
  organizationName: string
  subOrganizationName: string
  password: string
  dashboardVersion: number
  sslMode: string
  applyMigrations?: boolean
}

export interface SetupConfig {
  host: string
  port: number
  database: string
  username: string
  organizationName?: string | null
  subOrganizationName?: string | null
  dashboardVersion?: number
  sslMode?: string
}

export interface SetupResult {
  success: boolean
  message?: string
  databaseVersion?: string
  applicationVersion?: string
  requiresUpgrade?: boolean
  databaseIsNewer?: boolean
  isCompatible?: boolean
}

let csrfToken: string | null = null
export type ApiRequestFailureKind = 'http' | 'network' | 'invalid-json' | 'invalid-response'

export class ApiRequestError extends Error {
  readonly status: number | null
  readonly code: string | null
  readonly correlationId: string | null
  readonly kind: ApiRequestFailureKind

  constructor(message: string, status: number | null, code: string | null, correlationId: string | null, kind: ApiRequestFailureKind = 'http') {
    super(message)
    this.name = 'ApiRequestError'
    this.status = status
    this.code = code
    this.correlationId = correlationId
    this.kind = kind
  }
}

async function ensureCsrfToken(forceRefresh = false): Promise<string> {
  if (csrfToken && !forceRefresh) return csrfToken
  const response = await fetch('/api/admin/csrf', { credentials: 'same-origin' })
  const body = (await response.json().catch(() => null)) as { token?: string } | null
  if (!response.ok || !body?.token) {
    throw new Error(t('common.requestFailed', { status: response.status }))
  }
  csrfToken = body.token
  return csrfToken
}

async function requestJson<T>(path: string, init?: RequestInit, isRetry = false): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase()
  let requestInit = { ...init, credentials: 'same-origin' as RequestCredentials }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const token = await ensureCsrfToken()
    const headers = new Headers(init?.headers)
    headers.set('X-CSRF-TOKEN', token)
    requestInit = { ...requestInit, headers }
  }

  let response: Response
  try {
    response = await fetch(path, requestInit)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new ApiRequestError(t('snapshot.networkError'), null, 'network_error', null, 'network')
  }

  const correlationId = response.headers.get('X-Correlation-ID')
  // The reverse proxy may return an HTML 413 before the command reaches Spring.
  // A size rejection is definitive for this attempt, not an unknown commit.
  if (response.status === 413) {
    throw new ApiRequestError(t('common.requestTooLarge'), 413, 'request_too_large', correlationId)
  }
  const raw = await response.text()
  let body: unknown = null
  if (raw.trim()) {
    try {
      body = JSON.parse(raw) as unknown
    } catch {
      throw new ApiRequestError(response.ok && /^(?:\/api\/(?:internal\/)?dashboard)\//.test(path)
        ? t('snapshot.invalidResponse')
        : t('common.invalidServerResponse', { status: response.status }), response.status, 'invalid_json', correlationId, 'invalid-json')
    }
  }

  // If 400 Bad Request due to stale/invalid CSRF token, auto-refresh and retry once
  if (!response.ok && response.status === 400 && !isRetry && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const record = body && typeof body === 'object' ? body as Record<string, unknown> : null
    const msg = typeof record?.message === 'string' ? record.message : ''
    if (msg.includes('حماية') || msg.toLowerCase().includes('csrf') || msg.toLowerCase().includes('antiforgery')) {
      await ensureCsrfToken(true)
      return requestJson<T>(path, init, true)
    }
  }

  if (!response.ok) {
    const record = body && typeof body === 'object' ? body as Record<string, unknown> : null
    const message = typeof record?.message === 'string'
      ? record.message
      : typeof record?.title === 'string'
        ? record.title
        : typeof record?.detail === 'string'
          ? record.detail
          : t('common.requestFailed', { status: response.status })
    const code = typeof record?.code === 'string' ? record.code : null
    throw new ApiRequestError(message, response.status, code, correlationId, 'http')
  }

  if (response.status === 204) return undefined as T
  if (body === null) {
    throw new ApiRequestError(t('snapshot.invalidResponse'), response.status, 'empty_response', correlationId, 'invalid-response')
  }
  return body as T
}
export function buildFilterQuery(filters: DashboardFilters): string {
  const params = new URLSearchParams()
  if (filters.from) params.set('from', filters.from)
  if (filters.to) params.set('to', filters.to)
  if (filters.dateBasis) params.set('dateBasis', filters.dateBasis)
  if (filters.companyId) params.set('companyId', filters.companyId)
  if (filters.factoryId) params.set('factoryId', filters.factoryId)
  if (filters.productionLineId) params.set('productionLineId', filters.productionLineId)
  if (filters.noteTypeId) params.set('noteTypeId', filters.noteTypeId)
  if (filters.status) params.set('status', filters.status)
  if (filters.entryCutoffDate) params.set('entryCutoffDate', filters.entryCutoffDate)
  const query = params.toString()
  return query ? `?${query}` : ''
}

export interface CompanyReportIssueParams {
  title?: string
  letterNumber?: string
  city?: string
  hijriDate?: string
  gregorianDate?: string
  recipient?: string
  issuerName?: string
  formEfficiency?: string
}

export function buildCompanyReportUrl(kind: 'pdf' | 'xlsx' | 'docx' | 'html', filters: DashboardFilters, issue: CompanyReportIssueParams = {}): string {
  const params = new URLSearchParams(buildFilterQuery(filters).replace(/^\?/, ''))
  params.delete('status')
  params.delete('factoryId')
  params.delete('productionLineId')
  params.delete('noteTypeId')
  if (issue.title) params.set('title', issue.title)
  if (issue.letterNumber) params.set('letterNumber', issue.letterNumber)
  if (issue.city) params.set('city', issue.city)
  if (issue.hijriDate) params.set('hijriDate', issue.hijriDate)
  if (issue.gregorianDate) params.set('gregorianDate', issue.gregorianDate)
  if (issue.recipient) params.set('recipient', issue.recipient)
  if (issue.issuerName) params.set('issuerName', issue.issuerName)
  if (issue.formEfficiency) params.set('formEfficiency', issue.formEfficiency)
  return `/api/dashboard/company-report.${kind}?${params}`
}

export async function downloadCompanyReport(kind: 'pdf' | 'xlsx' | 'docx', filters: DashboardFilters, issue: CompanyReportIssueParams = {}): Promise<void> {
  const response = await fetch(buildCompanyReportUrl(kind, filters, issue), { credentials: 'same-origin' })
  if (!response.ok) {
    throw new Error(t('report.downloadFailed'))
  }
  const blob = await response.blob()
  const objectUrl = URL.createObjectURL(blob)
  try {
    const anchor = document.createElement('a')
    anchor.href = objectUrl
    anchor.download = `company-report.${kind}`
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export interface AdminSession {
  authenticated: boolean
  mustChangePassword?: boolean
  message?: string
  id?: string
  username?: string
  fullName?: string | null
  role?: string
}


export interface ServerHealth {
  status?: string
  database?: string
  message?: string
}
export interface UpdateHealth {
  service?: string
  status?: string
  configured?: boolean
  publishingConfigured?: boolean
  checkInConfigured?: boolean
  publicBaseUrlValid?: boolean
}
export const api = {
  getLineErrors(filters: DashboardFilters, minSample = 1, signal?: AbortSignal): Promise<DashboardLineErrors> {
    const params = new URLSearchParams(buildFilterQuery(filters).replace(/^\\?/, ''))
    params.set('minSample', String(minSample))
    return requestJson<DashboardLineErrors>(`/api/internal/dashboard/line-errors?${params}`, { signal })
  },
  getSnapshot(filters: DashboardFilters, signal?: AbortSignal): Promise<DashboardSnapshot> {
    return requestJson<DashboardSnapshot>(`/api/dashboard/snapshot${buildFilterQuery(filters)}`, { signal })
  },
  getLookups(signal?: AbortSignal): Promise<DashboardLookups> {
    return requestJson<DashboardLookups>('/api/dashboard/lookups', { signal })
  },
  async getHealth(signal?: AbortSignal): Promise<ServerHealth> {
    if (import.meta.env.VITE_MEMO_BACKEND === 'spring') {
      const result = await requestJson<{ backend: string }>('/api/system/health', { signal })
      return { status: result.backend === 'UP' ? 'ok' : 'error' }
    }
    return requestJson<ServerHealth>('/health', { signal })
  },
  getCompanyMetrics(companyId: string, from: string, to: string, signal?: AbortSignal, entryCutoffDate?: string): Promise<CompanyMetrics> {
    const params = new URLSearchParams({ companyId })
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    if (entryCutoffDate) params.set('entryCutoffDate', entryCutoffDate)
    return requestJson<CompanyMetrics>(`/api/dashboard/company-metrics?${params}`, { signal })
  },
  getReviewQueue(filters: DashboardFilters, limit = 50, offset = 0, signal?: AbortSignal): Promise<ReviewQueueResult> {    const params = new URLSearchParams(buildFilterQuery(filters).replace(/^\?/, ''))
    params.delete('status')
    params.set('limit', String(Math.min(Math.max(limit, 1), 200)))
    params.set('offset', String(Math.max(0, offset)))
    const base = import.meta.env.VITE_MEMO_BACKEND === 'spring' ? '/api/internal/dashboard/review-queue' : '/api/dashboard/review-queue'
    return requestJson<ReviewQueueResult>(`${base}?${params}`, { signal })
  },
  getCompanyMonthly(
    companyId: string,
    scope: Pick<DashboardFilters, 'from' | 'to' | 'dateBasis' | 'entryCutoffDate'> & Partial<Pick<DashboardFilters, 'factoryId' | 'productionLineId' | 'noteTypeId' | 'status'>>,
    signal?: AbortSignal,
  ): Promise<CompanyMonthlyRow[]> {
    const params = new URLSearchParams({ companyId })
    if (scope.from) params.set('from', scope.from)
    if (scope.to) params.set('to', scope.to)
    if (scope.dateBasis) params.set('dateBasis', scope.dateBasis)
    if (scope.entryCutoffDate) params.set('entryCutoffDate', scope.entryCutoffDate)
    const spring = import.meta.env.VITE_MEMO_BACKEND === 'spring'
    if (spring) {
      for (const key of ['factoryId','productionLineId','noteTypeId','status'] as const) {
        if (scope[key]) params.set(key, scope[key]!)
      }
    }
    const base = spring ? '/api/internal/dashboard/company-monthly' : '/api/dashboard/company-monthly'
    return requestJson<CompanyMonthlyRow[]>(`${base}?${params}`, { signal })
  },
getSetupStatus(): Promise<{ isConfigured: boolean; internalNetworkSetup?: boolean }> {
    return requestJson<{ isConfigured: boolean; internalNetworkSetup?: boolean }>('/api/setup/status')
  },
  getSetupConfig(): Promise<SetupConfig> {
    return requestJson<SetupConfig>('/api/setup/config')
  },
  testConnection(payload: SetupPayload, setupToken?: string): Promise<SetupResult> {
    return requestJson<SetupResult>('/api/setup/test-connection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(setupToken ? { 'X-Setup-Token': setupToken } : {}) },
      body: JSON.stringify(payload),
    })
  },
  saveSetup(payload: SetupPayload, setupToken?: string): Promise<SetupResult> {
    return requestJson<SetupResult>('/api/setup/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(setupToken ? { 'X-Setup-Token': setupToken } : {}) },
      body: JSON.stringify(payload),
    })
  },
  applyMigrations(setupToken?: string): Promise<SetupResult> {
    return requestJson<SetupResult>('/api/setup/apply-migrations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(setupToken ? { 'X-Setup-Token': setupToken } : {}) },
    })
  },
  getDatabaseStatus(): Promise<{ databaseVersion: string; applicationVersion: string; requiresUpgrade: boolean; databaseIsNewer: boolean; isCompatible: boolean }> {
    return requestJson('/api/admin/database-status')
  },
  applyAdminMigrations(): Promise<{ success: boolean; databaseVersion?: string; applicationVersion?: string; message?: string }> {
    return requestJson('/api/admin/apply-migrations', { method: 'POST' })
  },
  getAdminSession(): Promise<AdminSession> {
    return requestJson<AdminSession>('/api/admin/session')
  },
  async loginAdmin(username: string, password: string): Promise<AdminSession> {
    csrfToken = null
    const res = await requestJson<AdminSession>('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    })
    csrfToken = null
    return res
  },
  async logoutAdmin(): Promise<void> {
    csrfToken = null
    await requestJson<void>('/api/admin/logout', { method: 'POST' })
    csrfToken = null
  },
  getUpdateHealth(): Promise<UpdateHealth> {
    return requestJson<UpdateHealth>('/api/admin/updates/health')
  },
  publishUpdate(form: FormData): Promise<Record<string, unknown>> {
    return requestJson<Record<string, unknown>>('/api/admin/updates/releases', { method: 'POST', body: form })
  },
  changePassword(currentPassword: string, newPassword: string, username?: string): Promise<{ success: boolean; message: string }> {
    return requestJson<{ success: boolean; message: string }>('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword, newPassword, username }),
    })
  },

  // ---------------- Master Data ----------------
  getCompanies(): Promise<CompanyModel[]> {
    return requestJson<CompanyModel[]>('/api/master/companies')
  },
  getCompany(id: string): Promise<CompanyModel> {
    return requestJson<CompanyModel>(`/api/master/companies/${id}`)
  },
  saveCompany(model: Partial<CompanyModel>): Promise<CompanyModel> {
    return requestJson<CompanyModel>('/api/master/companies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(model),
    })
  },
  createCompany(model: Partial<CompanyModel>): Promise<CompanyModel> {
    return this.saveCompany(model)
  },
  updateCompany(id: string, model: Partial<CompanyModel>): Promise<CompanyModel> {
    return requestJson<CompanyModel>(`/api/master/companies/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(model),
    })
  },
  deleteCompany(id: string): Promise<void> {
    return requestJson<void>(`/api/master/companies/${id}`, { method: 'DELETE' })
  },

  getFactories(companyId?: string): Promise<FactoryModel[]> {
    const q = companyId ? `?companyId=${companyId}` : ''
    return requestJson<FactoryModel[]>(`/api/master/factories${q}`)
  },
  saveFactory(model: Partial<FactoryModel>): Promise<FactoryModel> {
    return requestJson<FactoryModel>('/api/master/factories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(model),
    })
  },
  createFactory(model: Partial<FactoryModel>): Promise<FactoryModel> {
    return this.saveFactory(model)
  },
  updateFactory(id: string, model: Partial<FactoryModel>): Promise<FactoryModel> {
    return requestJson<FactoryModel>(`/api/master/factories/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(model),
    })
  },
  deleteFactory(id: string): Promise<void> {
    return requestJson<void>(`/api/master/factories/${id}`, { method: 'DELETE' })
  },

  getProductionLines(factoryId?: string): Promise<ProductionLineModel[]> {
    const q = factoryId ? `?factoryId=${factoryId}` : ''
    return requestJson<ProductionLineModel[]>(`/api/master/production-lines${q}`)
  },
  saveProductionLine(model: Partial<ProductionLineModel>): Promise<ProductionLineModel> {
    return requestJson<ProductionLineModel>('/api/master/production-lines', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(model),
    })
  },
  createProductionLine(model: Partial<ProductionLineModel>): Promise<ProductionLineModel> {
    return this.saveProductionLine(model)
  },
  updateProductionLine(id: string, model: Partial<ProductionLineModel>): Promise<ProductionLineModel> {
    return requestJson<ProductionLineModel>(`/api/master/production-lines/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(model),
    })
  },
  deleteProductionLine(id: string): Promise<void> {
    return requestJson<void>(`/api/master/production-lines/${id}`, { method: 'DELETE' })
  },
  toggleProductionLine(id: string, isActive: boolean): Promise<void> {
    return requestJson<void>(`/api/master/production-lines/${id}/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive }),
    })
  },

  getCounterpartTypes(includeInactive = false, signal?: AbortSignal): Promise<CounterpartTypeModel[]> {
    return requestJson<CounterpartTypeModel[]>(`/api/master/counterpart-types?includeInactive=${includeInactive}`, { signal })
  },
  createCounterpartType(value: Pick<CounterpartTypeModel, 'nameAr' | 'isActive'>): Promise<CounterpartTypeModel> {
    return requestJson<CounterpartTypeModel>('/api/master/counterpart-types', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
    })
  },
  updateCounterpartType(id: string, value: Pick<CounterpartTypeModel, 'nameAr' | 'isActive'> & { expectedRevision: number }): Promise<CounterpartTypeModel> {
    return requestJson<CounterpartTypeModel>(`/api/master/counterpart-types/${encodeURIComponent(id)}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
    })
  },
  getNoteTypes(): Promise<NoteTypeModel[]> {
    return requestJson<NoteTypeModel[]>('/api/master/note-types')
  },
  getNoteTypeFields(noteTypeId: string): Promise<NoteTypeFieldModel[]> {
    return requestJson<NoteTypeFieldModel[]>(`/api/master/note-types/${noteTypeId}/fields`)
  },
  getFieldDefinitions(noteTypeId: string): Promise<NoteTypeFieldModel[]> {
    return this.getNoteTypeFields(noteTypeId)
  },
  previewFieldDefinition(definition: NoteTypeFieldDefinitionModel): Promise<Record<string, unknown>> {
    return requestJson<Record<string, unknown>>('/api/master/note-types/fields/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(definition),
    })
  },
  saveFieldDefinition(definition: NoteTypeFieldDefinitionModel): Promise<NoteTypeFieldDefinitionModel> {
    return requestJson<NoteTypeFieldDefinitionModel>('/api/master/note-types/fields', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(definition),
    })
  },
  deleteFieldDefinition(fieldId: string): Promise<void> {
    return requestJson<void>(`/api/master/note-types/fields/${fieldId}`, { method: 'DELETE' })
  },

  // ---------------- Notes / Memos ----------------
  searchNotes(filters: Record<string, unknown>): Promise<PagedResult<NoteDetailsModel>> {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined && value !== null && value !== '') {
        params.set(key, String(value))
      }
    }
    return requestJson<PagedResult<NoteDetailsModel>>(`/api/notes?${params}`)
  },
  async getNote(id: string): Promise<NoteModel> {
    const projection = import.meta.env.VITE_MEMO_BACKEND === 'spring' ? '?includeAttachmentData=false' : ''
    const note = await requestJson<Parameters<typeof decodeNoteIndicators>[0]>(`/api/notes/${id}${projection}`)
    try {
      return decodeNoteIndicators(note)
    } catch (error) {
      throw new ApiRequestError(error instanceof Error ? error.message : t('snapshot.invalidResponse'), 200, 'invalid_indicator_value', null, 'invalid-response')
    }
  },
  getNoteById(id: string): Promise<NoteModel> {
    return this.getNote(id)
  },
  async createBasicNote(command: BasicCreateAttempt['command'], attachments: readonly File[] = []): Promise<{ id: string; message: string }> {
    let init: RequestInit
    if (attachments.length) {
      const form = new FormData()
      form.append('command', new Blob([JSON.stringify(command)], { type: 'application/json' }))
      for (const file of attachments) form.append('file', file)
      init = { method: 'POST', body: form }
    } else {
      init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command) }
    }
    const result = await requestJson<{ id: string; message: string }>('/api/internal/notes', init)
    if (result?.id !== command.noteId) {
      throw new ApiRequestError('تعذر تأكيد نتيجة حفظ المذكرة. أعد المحاولة بالبيانات نفسها.', 200, 'invalid_create_result', null, 'invalid-response')
    }
    return result
  },
  editAdminNoteText(id: string, expectedUpdatedAt: string, notes: string | null): Promise<{ id: string; updatedAt: string; message: string }> {
    return requestJson(`/api/internal/notes/${encodeURIComponent(id)}/admin/text`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedUpdatedAt, notes }),
    })
  },
  async editOwnerDraft(id: string, command: OwnerDraftBody, attachments: readonly File[] = []): Promise<{ id: string; status: string; updatedAt: string; message: string }> {
    let init: RequestInit
    if (attachments.length) {
      const form = new FormData()
      form.append('command', new Blob([JSON.stringify(command)], { type: 'application/json' }))
      for (const file of attachments) form.append('file', file)
      init = { method: 'PUT', body: form }
    } else {
      init = { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command) }
    }
    const result = await requestJson<{ id: string; status: string; updatedAt: string; message: string }>(`/api/internal/notes/${id}/draft`, init)
    if (result?.id !== id || typeof result.updatedAt !== 'string' || !(command.saveAsDraft ? ['DRAFT', 'RETURNED_FOR_CORRECTION'] : ['COMPLETE', 'HAS_ERRORS']).includes(result.status)) {
      throw new ApiRequestError('تعذر تأكيد نتيجة التعديل. تحقق من المذكرة بعد إعادة التحميل.', 200, 'invalid_edit_result', null, 'invalid-response')
    }
    return result
  },
  editAdminApprovedMetadata(id: string, expectedUpdatedAt: string, metadata: {
    noteNumber: string; companyId: string; noteTypeId: string; factoryId: string | null;
    productionLineId: string | null; writingDate: string | null; arrivalAt: string;
  }): Promise<{ id: string; updatedAt: string; message: string }> {
    return requestJson(`/api/internal/notes/${encodeURIComponent(id)}/admin/approved-metadata`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedUpdatedAt, metadata }),
    })
  },
  editAdminNoteIndicators(id: string, expectedUpdatedAt: string,
    fieldValues: { fieldId: string; value: string; inactiveReason: string | null }[]): Promise<{ id: string; updatedAt: string; message: string }> {
    return requestJson(`/api/internal/notes/${encodeURIComponent(id)}/admin/indicators`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedUpdatedAt, markAllIndicatorsCorrect: false, fieldValues }),
    })
  },
  saveNote(request: { note: NoteModel; saveAsDraft?: boolean; relatedNoteId?: string; markAllIndicatorsCorrect?: boolean; relatedNoteIds?: string[] }): Promise<{ id: string; message: string }> {
    return requestJson<{ id: string; message: string }>('/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    })
  },
  updateNote(id: string, request: { note: NoteModel; saveAsDraft?: boolean; relatedNoteId?: string; markAllIndicatorsCorrect?: boolean; relatedNoteIds?: string[] }): Promise<{ id: string; message: string }> {
    return requestJson<{ id: string; message: string }>(`/api/notes/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    })
  },
  deleteNote(id: string, expectedUpdatedAt: string): Promise<void> {
    return requestJson<void>(`/api/notes/${id}?expectedUpdatedAt=${encodeURIComponent(expectedUpdatedAt)}`, { method: 'DELETE' })
  },
  startReview(id: string, expectedUpdatedAt?: string): Promise<void> {
    return requestJson<void>(`/api/notes/${id}/start-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedUpdatedAt }),
    })
  },
  approveNote(id: string, expectedUpdatedAt?: string): Promise<void> {
    return requestJson<void>(`/api/notes/${id}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedUpdatedAt }),
    })
  },
  returnNote(id: string, reason: string, expectedUpdatedAt?: string,
    fields?: { fieldId: string; remark: string }[]): Promise<void> {
    return requestJson<void>(`/api/notes/${id}/return`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason, expectedUpdatedAt, ...(fields?.length ? { fields } : {}) }),
    })
  },
  releaseReview(id: string, reason: string): Promise<void> {
    return requestJson<void>(`/api/notes/${id}/release-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    })
  },
  getReviewQueueItems(): Promise<ReviewQueueItemModel[]> {
    return requestJson<ReviewQueueItemModel[]>('/api/notes/review-queue')
  },
  getIncompleteIndicators(filters: Record<string, unknown>): Promise<PagedResult<IncompleteIndicatorQueueItemModel>> {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined && value !== null && value !== '') {
        params.set(key, String(value))
      }
    }
    return requestJson<PagedResult<IncompleteIndicatorQueueItemModel>>(`/api/notes/incomplete-indicators?${params}`)
  },
  completeIndicator(request: { noteId: string; fieldId: string; value: IndicatorValue; expectedUpdatedAt: string; reason?: string }): Promise<void> {
    return requestJson<void>('/api/notes/incomplete-indicators/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    })
  },
  checkDuplicates(params: { noteNumber: string; noteTypeId: string; companyId: string; writingDate?: string; currentNoteId?: string; isInvoice?: boolean }): Promise<NoteDuplicateModel[]> {
    const q = new URLSearchParams({
      noteNumber: params.noteNumber,
      noteTypeId: params.noteTypeId,
      companyId: params.companyId,
    })
    if (params.writingDate) q.set('writingDate', params.writingDate)
    if (params.currentNoteId) q.set('currentNoteId', params.currentNoteId)
    if (params.isInvoice !== undefined) q.set('isInvoice', String(params.isInvoice))
    return requestJson<NoteDuplicateModel[]>(`/api/notes/duplicates/check?${q}`)
  },
  async recordDuplicateDecision(request: {
    classification: 'COMPANY_RESEND' | 'DATA_ENTRY_DUPLICATE_ATTEMPT'
    matchedNoteId: string; noteNumber: string; companyId: string; noteTypeId: string
    factoryId: string | null; productionLineId: string | null; writingDate: string | null
    isInvoice: boolean
  }): Promise<{ noteSaved: false; message: string }> {
    const result = await requestJson<{ noteSaved: false; message: string }>('/api/internal/notes/duplicates/decision', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request),
    })
    if (result?.noteSaved !== false || typeof result.message !== 'string') {
      throw new ApiRequestError('تعذر تأكيد نتيجة تصنيف التكرار. تحقق من سجل العمليات قبل إعادة المحاولة.', 200, 'invalid_duplicate_decision', null, 'invalid-response')
    }
    return result
  },
  resolveDuplicate(request: Record<string, unknown>): Promise<Record<string, unknown>> {
    return requestJson<Record<string, unknown>>('/api/notes/duplicates/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    })
  },
  getNoteLinkSnapshot(id: string, includeCandidates = true): Promise<{ updatedAt: string; sourceTypeCode: string; canChange: boolean; linked: NoteLinkCandidateModel[]; candidates: NoteLinkCandidateModel[] }> {
    return requestJson(`/api/internal/notes/${encodeURIComponent(id)}/link-snapshot${includeCandidates ? "" : "?includeCandidates=false"}`, { cache: 'no-store' })
  },
  getNoteLinkCandidatePage(id:string,search:string,type:string,status:string,page:number,pageSize:number,signal?:AbortSignal):Promise<{items:NoteLinkCandidateModel[];page:number;pageSize:number;hasMore:boolean}> {
    const q=new URLSearchParams({search,type,page:String(page),pageSize:String(pageSize)})
    if(status)q.set('status',status)
    return requestJson(`/api/internal/notes/${encodeURIComponent(id)}/link-candidates/page?${q}`,{cache:'no-store',signal})
  },
  syncAdminNoteLinks(id: string, expectedUpdatedAt: string, expectedRelatedNoteIds: string[], relatedNoteIds: string[]): Promise<{ id: string; relatedNoteIds: string[]; updatedAt: string; added: number; removed: number; message: string }> {
    return requestJson(`/api/internal/notes/${encodeURIComponent(id)}/admin/links`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedUpdatedAt, expectedRelatedNoteIds, relatedNoteIds }),
    })
  },
  getLinkCandidates(id: string, includeUnlinked = false): Promise<NoteLinkCandidateModel[]> {
    return requestJson<NoteLinkCandidateModel[]>(`/api/notes/${id}/link-candidates?includeUnlinked=${includeUnlinked}`)
  },
  getNoteLinkCapabilities(): Promise<{ transferLinksEnabled: boolean }> {
    return requestJson('/api/internal/notes/link-capabilities', { cache: 'no-store' })
  },
  searchCreateLinkCandidates(companyId: string, noteTypeId: string, noteNumberSearch: string): Promise<NoteLinkCandidateModel[]> {
    const q = new URLSearchParams({ companyId, noteTypeId, noteNumberSearch })
    return requestJson<NoteLinkCandidateModel[]>(`/api/internal/notes/create-link-candidates?${q}`, { cache: 'no-store' })
  },
  getCreateLinkCandidatePage(companyId: string, noteTypeId: string, filters: { noteNumberSearch: string; targetType: string; factoryId: string; status: string; from: string; to: string }, page: number, pageSize: number, signal?: AbortSignal): Promise<{items: NoteLinkCandidateModel[]; page: number; pageSize: number; hasMore: boolean}> {
    const q = new URLSearchParams({companyId,noteTypeId,page:String(page),pageSize:String(pageSize)})
    Object.entries(filters).forEach(([key,value])=>{if(value.trim()) q.set(key,value.trim())})
    return requestJson(`/api/internal/notes/create-link-candidates/page?${q}`, {cache:'no-store',signal})
  },
  getAvailableLinkCandidates(companyId: string, noteTypeId: string, currentNoteId?: string): Promise<NoteLinkCandidateModel[]> {
    const q = new URLSearchParams({ companyId, noteTypeId })
    if (currentNoteId) q.set('currentNoteId', currentNoteId)
    return requestJson<NoteLinkCandidateModel[]>(`/api/notes/link-candidates?${q}`)
  },
  linkNotes(id: string, relatedNoteId: string | string[]): Promise<void> {
    const payload = Array.isArray(relatedNoteId)
      ? { relatedNoteIds: relatedNoteId }
      : { relatedNoteId };
    return requestJson<void>(`/api/notes/${id}/link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  },
  unlinkNotes(id: string, relatedNoteId: string): Promise<void> {
    return requestJson<void>(`/api/notes/${id}/unlink/${relatedNoteId}`, { method: 'DELETE' })
  },
  async getNoteSource(id: string): Promise<NoteSourceModel | null> {
    const query = import.meta.env.VITE_MEMO_BACKEND === 'spring' ? '?versioned=true' : ''
    return (await requestJson<NoteSourceModel | null>(`/api/notes/${id}/source${query}`)) ?? null
  },
  saveNoteSource(id: string, request: SaveNoteSourceRequest): Promise<{ message: string }> {
    return requestJson<{ message: string }>(`/api/notes/${id}/source`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    })
  },
  removeNoteSource(id: string, expectedSourceVersion?: string): Promise<{ message: string }> {
    const query = expectedSourceVersion === undefined ? '' : `?expectedSourceVersion=${encodeURIComponent(expectedSourceVersion)}`
    return requestJson<{ message: string }>(`/api/notes/${id}/source${query}`, { method: 'DELETE' })
  },
  getNoteSourceInvoiceAttachmentUrl(id: string, invoiceId: string, download = false): string {
    if (import.meta.env.VITE_MEMO_BACKEND === 'spring') return `/api/internal/notes/${encodeURIComponent(id)}/source/invoices/${encodeURIComponent(invoiceId)}/attachment`
    return `/api/notes/${id}/source/invoices/${invoiceId}/attachment${download ? '?download=true' : ''}`
  },
  getAttachmentUrl(id: string, attachmentId?: string, download = false): string {
    if (import.meta.env.VITE_MEMO_BACKEND === 'spring') {
      return `/api/internal/notes/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId || 'primary')}`
    }
    const base = attachmentId
      ? `/api/notes/${id}/attachments/${attachmentId}`
      : `/api/notes/${id}/attachment`
    return download ? `${base}?download=true` : base
  },
  getNoteAttachments(id: string): Promise<NoteAttachmentModel[]> {
    const base = import.meta.env.VITE_MEMO_BACKEND === 'spring' ? '/api/internal/notes' : '/api/notes'
    return requestJson<NoteAttachmentModel[]>(`${base}/${encodeURIComponent(id)}/attachments`)
  },
  async getPdfPreview(id: string, attachmentId: string, signal: AbortSignal, invoice = false): Promise<Blob> {
    const url = invoice
      ? `/api/internal/notes/${encodeURIComponent(id)}/source/invoices/${encodeURIComponent(attachmentId)}/attachment?preview=true`
      : `/api/internal/notes/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}?preview=true`
    const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', signal })
    if (!response.ok) {
      if (response.status === 401 || response.status === 403 || response.status === 404) {
        throw new Error('المرفق غير متاح أو لا تملك صلاحية الوصول إليه.')
      }
      if (response.status === 415) throw new Error('الملف ليس مستند PDF صالحاً للمعاينة.')
      throw new Error('تعذر تحميل ملف PDF.')
    }
    const mime = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
    const limit = 10 * 1024 * 1024
    if (mime !== 'application/pdf' || Number(response.headers.get('Content-Length')) > limit) {
      throw new Error('نوع المرفق أو حجمه غير صالح للمعاينة.')
    }
    const blob = await response.blob()
    if (!blob.size || blob.size > limit) throw new Error('حجم ملف PDF غير صالح للمعاينة.')
    if (await blob.slice(0, 5).text() !== '%PDF-') throw new Error('محتوى الملف لا يطابق PDF.')
    return new Blob([blob], { type: 'application/pdf' })
  },
  async getImagePreview(id: string, attachmentId: string, signal: AbortSignal, invoice = false): Promise<Blob> {
    const url = invoice
      ? `/api/internal/notes/${encodeURIComponent(id)}/source/invoices/${encodeURIComponent(attachmentId)}/attachment?preview=true`
      : `/api/internal/notes/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}?preview=true`
    const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', signal })
    if (!response.ok) {
      if ([401,403,404].includes(response.status)) throw new Error('المرفق غير متاح أو لا تملك صلاحية الوصول إليه.')
      if (response.status === 415) throw new Error('الصورة غير صالحة للمعاينة أو نوعها غير مدعوم.')
      throw new Error('تعذر تحميل الصورة.')
    }
    const mime = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() || ''
    const signatures: Record<string, number[][]> = {
      'image/png': [[137,80,78,71,13,10,26,10]],
      'image/jpeg': [[255,216,255]],
      'image/gif': [[71,73,70,56,55,97],[71,73,70,56,57,97]],
      'image/bmp': [[66,77]],
    }
    const limit = 10 * 1024 * 1024
    if (!Object.prototype.hasOwnProperty.call(signatures,mime) || Number(response.headers.get('Content-Length')) > limit)
      throw new Error('نوع المرفق أو حجمه غير صالح للمعاينة.')
    const blob = await response.blob()
    if (!blob.size || blob.size > limit) throw new Error('حجم الصورة غير صالح للمعاينة.')
    const header = new Uint8Array(await blob.slice(0,8).arrayBuffer())
    if (!signatures[mime].some(signature => signature.every((byte,i)=>header[i]===byte)))
      throw new Error('محتوى الصورة لا يطابق نوع الملف.')
    return new Blob([blob], {type:mime})
  },
  uploadAdminAttachment(id: string, expectedUpdatedAt: string, file: File): Promise<{ id: string; updatedAt: string; contentType: string; fileSize: number; message: string }> {
    const form = new FormData()
    form.append('expectedUpdatedAt', expectedUpdatedAt)
    form.append('file', file)
    return requestJson(`/api/internal/notes/${encodeURIComponent(id)}/admin/attachments`, { method: 'POST', body: form })
  },
  async uploadAdminAttachmentBatch(id: string, expectedUpdatedAt: string, files: File[]): Promise<{ ids: string[]; updatedAt: string; message: string }> {
    const form = new FormData()
    form.append('expectedUpdatedAt', expectedUpdatedAt)
    for (const file of files) form.append('files', file)
    const result = await requestJson<{ ids: string[]; updatedAt: string; message: string }>(`/api/internal/notes/${encodeURIComponent(id)}/admin/attachments/batch`, { method: 'POST', body: form })
    if (!Array.isArray(result?.ids) || result.ids.length !== files.length || new Set(result.ids).size !== files.length ||
        result.ids.some(value => typeof value !== 'string' || !value) || typeof result.updatedAt !== 'string' || !result.updatedAt) {
      throw new ApiRequestError('تعذر تأكيد نتيجة رفع الدفعة. تحقق من المرفقات قبل إعادة الرفع.', 200, 'invalid_batch_result', null, 'invalid-response')
    }
    return result
  },
  async replaceAdminAttachment(id: string, attachmentId: string, expectedUpdatedAt: string, file: File): Promise<{ id: string; updatedAt: string; contentType: string; fileSize: number; message: string }> {
    const form = new FormData()
    form.append('expectedUpdatedAt', expectedUpdatedAt)
    form.append('file', file)
    const result = await requestJson<{ id: string; updatedAt: string; contentType: string; fileSize: number; message: string }>(`/api/internal/notes/${encodeURIComponent(id)}/admin/attachments/${encodeURIComponent(attachmentId)}/replace`, { method: 'POST', body: form })
    if (!result?.id || result.id === attachmentId || typeof result.updatedAt !== 'string' || !result.updatedAt) {
      throw new ApiRequestError('تعذر تأكيد نتيجة الاستبدال. تحقق من المرفقات قبل إعادة المحاولة.', 200, 'invalid_replace_result', null, 'invalid-response')
    }
    return result
  },
  deleteAdminAttachment(id: string, attachmentId: string, expectedUpdatedAt: string): Promise<{ id: string; updatedAt: string; message: string }> {
    return requestJson(`/api/internal/notes/${encodeURIComponent(id)}/admin/attachments/${encodeURIComponent(attachmentId)}?expectedUpdatedAt=${encodeURIComponent(expectedUpdatedAt)}`, { method: 'DELETE' })
  },
  async replaceOwnerAttachment(id: string, attachmentId: string, expectedUpdatedAt: string, file: File): Promise<{ id: string; updatedAt: string; contentType: string; fileSize: number; message: string }> {
    const form = new FormData()
    form.append('expectedUpdatedAt', expectedUpdatedAt)
    form.append('file', file)
    const result = await requestJson<{ id: string; updatedAt: string; contentType: string; fileSize: number; message: string }>(`/api/internal/notes/${encodeURIComponent(id)}/owner/attachments/${encodeURIComponent(attachmentId)}/replace`, { method: 'POST', body: form })
    if (!result?.id || result.id === attachmentId || typeof result.updatedAt !== 'string' || !result.updatedAt) {
      throw new ApiRequestError('تعذر تأكيد نتيجة الاستبدال. تحقق من المرفقات قبل إعادة المحاولة.', 200, 'invalid_replace_result', null, 'invalid-response')
    }
    return result
  },
  deleteOwnerAttachment(id: string, attachmentId: string, expectedUpdatedAt: string): Promise<{ id: string; updatedAt: string; message: string }> {
    return requestJson(`/api/internal/notes/${encodeURIComponent(id)}/owner/attachments/${encodeURIComponent(attachmentId)}?expectedUpdatedAt=${encodeURIComponent(expectedUpdatedAt)}`, { method: 'DELETE' })
  },
  async uploadAttachment(id: string, file: File): Promise<{ fileName: string; contentType: string; size: number; message: string }> {
    const form = new FormData()
    form.append('file', file)
    const token = await ensureCsrfToken()
    const response = await fetch(`/api/notes/${id}/attachment`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-CSRF-TOKEN': token },
      body: form,
    })
    if (!response.ok) {
      const err = await response.json().catch(() => ({})) as { message?: string }
      throw new Error(err.message || 'فشل رفع المرفق.')
    }
    return response.json()
  },
  async uploadNoteAttachments(id: string, files: File[]): Promise<{ uploaded: Array<{ id: string; fileName: string; contentType: string; fileSize: number }>; message: string }> {
    const form = new FormData()
    for (const f of files) {
      form.append('files', f)
    }
    const token = await ensureCsrfToken()
    const response = await fetch(`/api/notes/${id}/attachments`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-CSRF-TOKEN': token },
      body: form,
    })
    if (!response.ok) {
      const err = await response.json().catch(() => ({})) as { message?: string }
      throw new Error(err.message || 'فشل رفع المرفقات.')
    }
    return response.json()
  },
  deleteNoteAttachment(id: string, attachmentId: string): Promise<void> {
    return requestJson<void>(`/api/notes/${id}/attachments/${attachmentId}`, { method: 'DELETE' })
  },

  // ---------------- Reports ----------------
  getReportsCatalog(): Promise<ReportMeta[]> {
    return requestJson<ReportMeta[]>('/api/reports')
  },
  getReportData(key: string, filter: Record<string, unknown>, signal?: AbortSignal): Promise<{ reportKey: string; title: string; columns: { key: string; name: string; caption: string; type: string }[]; rows: Record<string, unknown>[]; rowCount: number }> {
    return requestJson(`/api/reports/${key}/data`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(filter),
    })
  },
  async exportReportExcel(key: string, filter: Record<string, unknown>): Promise<void> {
    const token = await ensureCsrfToken()
    const response = await fetch(`/api/reports/${key}/export/excel`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body: JSON.stringify(filter),
    })
    if (!response.ok) throw new Error('فشل تصدير ملف Excel.')
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${key}_${new Date().toISOString().slice(0, 10)}.xlsx`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  },
  async exportReportPdf(key: string, filter: Record<string, unknown>): Promise<void> {
    const token = await ensureCsrfToken()
    const response = await fetch(`/api/reports/${key}/export/pdf`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body: JSON.stringify(filter),
    })
    if (!response.ok) throw new Error('فشل تصدير ملف PDF.')
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${key}_${new Date().toISOString().slice(0, 10)}.pdf`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  },
  getReportIdentitySettings(): Promise<ReportIdentitySettingsModel> {
    return requestJson<ReportIdentitySettingsModel>('/api/reports/identity-settings')
  },
  async saveReportIdentitySettings(settings: ReportIdentitySettingsModel): Promise<void> {
    const token = await ensureCsrfToken()
    await requestJson('/api/reports/identity-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body: JSON.stringify(settings),
    })
  },
  getCompanyReportData(params: Record<string, string>, signal?: AbortSignal): Promise<CompanyReportDataModel> {
    const q = new URLSearchParams(params).toString()
    return requestJson<CompanyReportDataModel>(`/api/dashboard/company-report.data?${q}`, { signal })
  },

  // ---------------- Admin ----------------
  getUsers(): Promise<UserModel[]> {
    return requestJson<UserModel[]>('/api/admin/users')
  },
  getRoles(): Promise<RoleModel[]> {
    return requestJson<RoleModel[]>('/api/admin/roles')
  },
  saveUser(user: Partial<UserModel>, newPassword?: string): Promise<void> {
    return requestJson<void>('/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user, newPassword }),
    })
  },
  updateUser(id: string, user: Partial<UserModel>, newPassword?: string): Promise<void> {
    return requestJson<void>(`/api/admin/users/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user, newPassword }),
    })
  },
  resetPassword(userId: string, newPassword: string): Promise<void> {
    return requestJson<void>(`/api/admin/users/${userId}/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPassword }),
    })
  },
  getAuditLogs(filters: Record<string, unknown>, signal?: AbortSignal): Promise<PagedResult<AuditLogModel>> {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined && value !== null && value !== '') {
        params.set(key, String(value))
      }
    }
    return requestJson<PagedResult<AuditLogModel>>(`/api/admin/audit-logs?${params}`, { signal })
  },
  getAuditActions(): Promise<string[]> {
    return requestJson<string[]>('/api/admin/audit-actions')
  },
  getSystemMode(): Promise<{ mode: string; canSwitch?: boolean }> {
    return requestJson<{ mode: string; canSwitch?: boolean }>('/api/admin/system-mode')
  },
  setSystemMode(mode: 'SERVER' | 'LOCAL_READONLY'): Promise<void> {
    return requestJson<void>('/api/admin/system-mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: mode === 'SERVER' ? 0 : 1 }),
    })
  },
}
