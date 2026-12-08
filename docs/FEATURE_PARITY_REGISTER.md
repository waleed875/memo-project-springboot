# سجل تتبّع العقود (يُحدّث مع كل PR)

مرجع المصدر: `docs/API_INVENTORY.md` والمصدر C# المقيّد أعلاه.
الأوضاع: **Verified (مُختبر HTTP+DB+UI)**، **Partial**، **Internal**، **Gap**، **Replaced**.
وجود Controller لا يساوي Verified.

مصفوفة قبول الشاشات والأدوار وأدلة الاختبارات السابقة: [SCREEN_ACCEPTANCE_MATRIX_68C.md](SCREEN_ACCEPTANCE_MATRIX_68C.md). حالة التنفيذ الحية في Issue #72.

| مجموعة المسارات | حالة التحقق المرحلية (main بعد PR #132) | العمل/البوابة |
|---|---|---|
| `/api/auth/**` و`/api/admin/login/session` | Verified (preview login/session/rotation/invalidation); Partial overall | #72 browser lifecycle؛ logout المحلي الصريح والأمن الإنتاجي #83 |
| `/api/admin/users` و`/roles` | Partial — 68A list/roles/create tested in Docker, PR #68 | 68B merged PR #71: HTTP/DB edit/reset, session invalidation and last-admin protection tested; concurrency verified and merged PR #90; real browser lifecycle verified and merged PR #89 (run 46843167238); role/screen read acceptance completed in #72; production security #83 |
| `/api/admin/audit-logs`, `/audit-actions`, `/system-mode` | Verified preview HTTP/DB/UI — PR #129 merged, 7/7; Partial overall | #81 / MEMO-77؛ source-derived audit acceptance and synthetic volume check; production performance and live C# differential pending |
| `/api/master/**` | Verified preview CRUD and definitions — PR #126 merged, 7/7 | #77؛ اختبار المتصفح 48013845051؛ قبول الإنتاج متبقٍ |
| `GET /api/notes`, `/{id}` | Verified preview reads (PR #94) | #73؛ اكتمال رحلة الإنشاء والتعديل |
| `POST/PUT /api/notes` | Internal only / legacy denied | 69؛ React SaveNote contract |
| `DELETE /api/notes/{id}` | Verified scoped preview — PR #131 merged, 6/6 | #73؛ الحذف الفعلي والتراجع والصلاحيات |
| `GET /api/notes/review-queue` | Verified preview list/detail/self-exclusion (PR #100) | #74؛ دورة التدقيق الكاملة |
| `/api/notes/{id}/start-review/approve/return/release-review` | Partial | 70 |
| `/api/notes/incomplete-indicators` | Verified scoped preview search/completion — PR #132 merged, 7/7 | #74؛ قبول محلي متبقٍ |
| `/api/notes/{id}/attachment(s)` | Internal/partial | 71 |
| `/api/notes/{id}/source/**` | Verified scoped preview — PR #130 merged, 3/3; invoice/loot/other lifecycle | #75؛ قبول المرفقات والإنشاء الأوسع |
| `/api/notes/**/link*`, `duplicates/**` | Verified scoped preview — PRs #109/#112/#113/#114/#125 merged; TRANSFER conditional | #76؛ 7/7 على c7c54577، تفعيل 002 صريح وقبول الإنتاج متبقٍ |
| `/api/dashboard/snapshot`, `lookups` | Verified ADMIN-only preview (PR #99), no production release | #78 full roles/filters parity |
| `/api/dashboard/company-metrics/review-queue/company-monthly` | Verified scoped preview — PR #127 merged, 7/7; internal Spring routes | #78؛ قبول الإنتاج والأداء متبقٍ |
| `/api/reports/**` | Verified scoped preview — PR #128 merged, 7/7 | #79/#80؛ المطابقة البصرية والتقارير المتبقية |
| `/api/dashboard/company-report.*` | Verified scoped preview PDF/XLSX/HTML/DOCX/data — PR #128 | #80؛ قبول المناقلة والمطابقة البصرية |
| `/api/system/health`, `/api/admin/system-status` | Verified preview, all five access states (PR #92) | #81/#84 production observability |
| `/api/setup/**` | Replaced in Spring browser with Docker config | #82؛ [جرد العقود](SETUP_UPDATE_CONTRACTS.md)، قبول التشغيل متبقٍ |
| `/api/updates/**`, `/api/admin/updates/**`, `/packages/**` | Deferred / denied | #82؛ [جرد العقود](SETUP_UPDATE_CONTRACTS.md)، قرار دعم العملاء متبقٍ |
| Docker/CI/Portainer | Preview CI works; production not deployed | 79–82 |

**لا توسم أي خانة Verified قبل اختبار الواجهة وقاعدة البيانات في نطاقها المحدد.** نجاح القراءة لا يعني قبول الكتابة. جميع الأدلة المرحلية في مصفوفة القبول، والتحقق النهائي لنفس SHA في #72. بيئة Windows المحلية والإنتاج غير معتمدتين من CI.

### MEMO-77 — حدود المطابقة

- سجل التدقيق يعيد المعرفات الكبيرة كنص لمنع فقدان الدقة في JavaScript. البحث في الوصف حرفي (بما فيه `%` و`_`) خلافاً لأنماط `ILIKE` القديمة، ويقبل غياب حدود التاريخ بدلاً من نطاق إلزامي، ويضيف مرشح الجدول.
- مقارنة المخطط الكامل مشتقة من اختبار C# الأصلي، وليست تشغيل خدمة C# ومقارنة مخرجاتها مباشرة. اختبار 100 ألف سجل اصطناعي يقيس صحة الصفحات ويسجل الزمن؛ لا يُعد اعتماداً لأداء الإنتاج.
- وضع القراءة فقط يخص معاملات Spring Boot، ولا يمنع أدوات الصيانة والكتابة الخارجية. لا يُفعّل التبديل في الإعدادات المحلية؛ يعيد المدير التفعيل في بيئة الخادم المصرح لها فقط.
