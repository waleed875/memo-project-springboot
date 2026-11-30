# خارطة إكمال نظام المذكرات — Spring Boot + React + PostgreSQL

> خط أساس مراجَع: المستودع الجديد `waleed875/memo-project-springboot@50a2edb4` (بعد PR #67)،
> والمصدر الأصلي للقراءة فقط `waleed875/memo_project@dd8eb2ba`.
> **هذه قائمة تنفيذ وقبول، وليست ادعاء بأن الوظائف كلها تعمل في الإنتاج.**
> الحالة تُحدّث فقط مع روابط PR واختبار ناجح وبيان فرق العقود إن وُجد.

## أهداف وحدود ثابتة

1. الحفاظ على كل قواعد الأعمال والواجهات الموثقة: السلوك، DTO، رموز HTTP، الصلاحيات، تصدير الملفات، التواريخ، والمعاملات؛ أي تغيير أمني مقصود موثق ومختبر.
2. **لا تعديل إطلاقًا على المستودع الأصلي**. العمل على فروع قصيرة في المستودع الجديد، PR، اختبارات، ثم الدمج في `main`.
3. React الموجودة هي الواجهة الرسمية؛ لا يُعد وجود Java service وحده دليلًا على إنجاز وظيفة React.
4. لا نفتح `/api/internal/**` للعامة ولا نفتح المسار القديم لمجرد وجود خدمة؛ المطلوب اختبار عقده وصلاحياته أولًا.
5. PostgreSQL 001–070 هو خط الأساس؛ ممنوع تكرار تهيئته على قاعدة مليئة بالبيانات، و`down -v` محظور على البيانات الحقيقية.
6. Docker Compose للمعاينة فقط إلى أن تجتاز بوابات الإنتاج؛ يبقى Gitea مؤجلًا، وGitHub مصدر الحقيقة، وPortainer هدف النشر بعد الاختبارات.

## حالة البدء (لا تستنتج نسب إنجاز من عدد الملفات)

- **متاح في المعاينة ومختبر:** دخول المدير وحماية الجلسات وCSRF، التهيئة الأولية لمرة واحدة، Health/System Status، مخطط 070، React+Spring+PostgreSQL Compose، لوحة مؤشرات المدير `/api/dashboard/snapshot` خلف مفتاح معاينة.
- **بعض مسارات HTTP متاحة لكن التوافق النهائي يحتاج اختبار UI/DB:** قراءة وفلترة المذكرات، مراجعة/اعتماد/إرجاع، مصادر، البيانات الأساسية، التكرارات، عمليات حذف محددة.
- **منطق داخلي قيد الترحيل لا يعني وظيفة متكاملة للمستخدم:** إنشاء/تحرير كامل للمذكرة، المرفقات والروابط، مؤشرات غير مكتملة، أحداث التزامن.
- **لم يُستكمل للعامة:** إدارة المستخدمين/الأدوار/سجل التدقيق بالكامل، تقارير المؤسسة والشركات وتصدير PDF/XLSX/DOCX/HTML، التحديثات وإدارة الإصدارات، إعدادات المدير.
- **موثق للتخطيط وليس مرجع حالة حيّة:** `docs/SERVER_COMPLETION_MATRIX.md` جرده قديم (حتى PR #34). هذه الخارطة أحدث؛ يلزم تحديث سجل التوافق مع كل PR.

## مراحل التنفيذ بالترتيب (الرقم فهرس عمل، لا موعد زمني)

| المرحلة | حزمة التنفيذ / شاشات React | واجهات أصلية وعقود مطلوبة | بوابة القبول |
|---|---|---|---|
| **68A** | إدارة الهوية: عرض المستخدمين والأدوار، إنشاء حساب DATA_ENTRY آمن | `GET /api/admin/users`, `GET /api/admin/roles`, `POST /api/admin/users` | ADMIN فقط، CSRF، قيود DB، BCrypt، تدقيق، تسجيل الدخول للمستخدم الجديد، رفض الزائر/غير المدير |
| **68B** | إكمال إدارة الحسابات: تحرير الدور والحالة والاسم، إعادة تعيين كلمة المرور، تغييرها الإجباري، إبطال الجلسات | `PUT /api/admin/users/{id}`, `POST /api/admin/users/{id}/reset-password`, `POST /api/auth/change-password` | عدم فقد المدير الأخير أو السماح للمستخدم بتصعيد دوره؛ CSRF/تدقيق/تزامن، منع كلمة المرور في الرد |
| **69** | مدخل البيانات: إنشاء مذكرة، مسودة، تحديثها، حفظها ورفعها للتدقيق عبر React | `POST/PUT /api/notes`, بيانات المؤشرات، preflight، `/api/internal/notes` مرحلة داخلية | كامل DTO القديم، رفض الحقول غير المدعومة بدل ضياعها، ownership، تكرار/توقيت/ترقيم، E2E Chromium على DB |
| **70** | سير التدقيق: قائمة المراجعة، بدء التدقيق، اعتماد، إرجاع، تحرير، عدم اكتمال مؤشرات | `GET /api/notes/review-queue`, `start-review/approve/return/release-review`, `incomplete-indicators` | جدول صلاحيات ADMIN/REVIEWER/DATA_ENTRY/VIEWER، قفل وتزامن، audit، عدم تعديل المعتمد بغير تصريح |
| **71** | مرفقات ومصادر المذكرة: صور/ملفات متعددة، تنزيل وحذف وإضافة، فواتير/غنائم/إخراج ومرفقات المصادر | `/api/notes/{id}/attachment(s)`, `/source`, `/source/invoices` | تحقق ملكية المذكرة قبل البايتات، حدود الحجم والنوع، streaming، استرجاع وتنظيف transactional |
| **72** | الروابط والتكرارات: ربط/فك، ترشيح، تسوية أحداث التكرار، قواعد الإدخال والإخراج | `/link`, `/unlink`, `link-candidates`, `duplicates/check/resolve` | invariants 001–070، idempotency، عدم deadlock، اختبارات كتابة متزامنة |
| **73** | بيانات مرجعية وتعريفات المذكرة: الشركات، المصانع، خطوط الإنتاج، الأنواع، البنود الديناميكية | `/api/master/**` + preview/field definitions | تشغيل كل نماذج React، soft-delete/التبعية/القراءة فقط، عقد الحقول/الأدوار واختبارات DB |
| **74** | اللوحات والتحليلات: الرئيسية، المركزية، الشركة، التوزيعات، أداء الجودة، نشاط المراجعة، فلاتر التاريخ | `/api/dashboard/snapshot`, `/lookups`, `/company-metrics`, `/review-queue`, `/company-monthly` | مقارنة C# vs Java/JSON wire/قاعدة البيانات/Chromium؛ لا أرقام وهمية أو خرق صلاحيات |
| **75** | مركز التقارير: قائمة، إعداد هوية التقرير، استعلامات فردية، عرض وطباعة | `/api/reports`, `/{key}`, `/identity-settings` | نتائج كميات وحالات وفلاتر مطابقة على مجموعة بيانات مشتركة؛ role/security checks |
| **76** | تصدير التقارير والشركات: PDF/XLSX/HTML/DOCX والرسوم/نماذج الكفاءة | `/api/reports/{key}/export/*`, `/api/dashboard/company-report.{data,html,pdf,xlsx,docx}` | محتوى ودقة totals/date boundaries؛ MIME/filename، RTL/fonts، pagination والتدقيق |
| **77** | الإدارة التشغيلية: سجلات التدقيق/الأحداث، وضع القراءة فقط، إعدادات التقرير، التوافق مع شاشة الحالة | `/api/admin/audit-logs`, `/audit-actions`, `/system-mode`, `/database-status` | ADMIN فقط، فلاتر/ترقيم/ثبات سجل غير قابل للتلاعب، عدم كشف بيانات DB |
| **78** | الإعداد والتحديثات: استبدال واجهة الاتصال القديمة بإعدادات Docker؛ سياسات الإصدار، توقيع RSA، manifest/client checks إذا ما زالت مطلوبة | `/api/setup/**`, `/api/updates/**`, `/api/admin/updates/**`, `/packages/**` | قرار تصميم صريح لكل endpoint: نقل متوافق أو بديل Docker/Portainer موثق؛ رفض نشر غير المدير؛ تحقق توقيع |
| **79** | أمان الإنتاج: cookies+CSRF، CSP، proxy/HTTPS، حدود المعدلات، رفع آمن، متانة الجلسات، secrets، لا صلاحيات زائدة | جميع المسارات | اختبارات مصفوفة الأدوار والوصول المباشر، فحص dependency/image، اختبارات تهديد ومراجعة أمنية |
| **80** | تشغيل موثوق: مراقبة، logging، backups/restore، ترحيل/rollback، readiness، موارد، متابعة فشل | Docker/PostgreSQL/Spring/React | تجربة استعادة نسخة فعلية في معمل، عدم فقد ملفات، سياسات ترحيل بيانات موجودة |
| **81** | سلسلة نشر GitHub→Registry→Portainer بعد الموافقة؛ صور immutable وموقعة وفحوص؛ Gitea مؤجّل | CI/CD & Portainer | نشر staging ثم rollback، HTTPS، approvals، لا credentials في Git أو Docker build logs |
| **82** | قبول شامل وقطع إنتاج: مقارنة المرجع، مراجعة كل صفحة/دور/تقرير، أداء وحمل، انتقال بيانات | جميع العقود السابقة | سجل API 100% إما "مطابق مختبر" أو "مستبدل بقرار معلن"؛ توقيع قبول وظيفي وأمني |

## سجل نطاق الوظائف التي لا يجوز إسقاطها

- **المصادقة:** CSRF، login/logout/session/me، password change & forced change، session expiry/revocation، roles/users، audit.
- **المذكرات:** search/details/create/edit/delete، drafts/approved/review/returned، المؤشرات والأنواع وقواعد الترقيم والتواريخ، duplicate classification/resolution، links، المصدر والفواتير، attachment single/multi، قيود الملكية.
- **البيانات الأساسية:** الشركة/المصنع/خط الإنتاج، النوع والبنود الفنية وتفعيلها وترتيبها، معاينة التعاريف، منع حذف البيانات المرتبطة.
- **المراجعة:** queue، transitions، release review، incomplete indicator queue/completion، audit history.
- **اللوحات والتقارير:** dashboard filters/lookups/snapshot/advanced metrics، report hub، identity settings، company monthly and report exports؛ PDF وExcel وHTML وWord حيث توجد بالعقد القديم.
- **الإدارة والتشغيل:** audit logs، system mode، database status/schema، bootstrap، تحديثات signed release/manifest/packages/client check-in أو بديل تشغيلي معتمد.
- **البيئة:** PostgreSQL 070 baseline+historic upgrade، Docker Desktop Windows/Linux، CI، Portainer، TLS، Registry، backups، disaster recovery، rollback.

## قواعد إغلاق أي حزمة

لا تُعلّم الحزمة `DONE` إلا إذا اجتازت:
1. عقد React الأصلي (URI/DTO/HTTP/CSRF) موثق ومقارن مع C#؛ أو قرار تغيّر مقصود محفوظ.
2. قواعد أعمال واختبارات وحدات للنجاح والفشل والحالات الطرفية.
3. PostgreSQL **حقيقية** (بما فيها صلاحيات قاعدة البيانات، القفل، التدقيق، والعمليات الذرية).
4. سيناريوهات ADMIN/REVIEWER/DATA_ENTRY/VIEWER/anonymous مع محاولات الوصول المباشر.
5. اختبار متصفح React→Nginx→Spring→Postgres ونتيجة مستخدم مفهومة، لا Mock فقط.
6. CI أخضر، لا كلمات مرور أو بيانات حساسة مطبوعة، توثيق تشغيل وترقية/تراجع.
7. PR مدمج على `main` مع مرجع الاختبار؛ لا يُخلط نجاح المعاينة بجاهزية الإنتاج.

## حالة التتبع

- `68A` **منجزة في المعاينة ومختبرة في CI** عبر [PR #68](https://github.com/waleed875/memo-project-springboot/pull/68): ADMIN-only listing/roles/create، BCrypt، forced password change، CSRF، اختبار Docker لحساب DATA_ENTRY. لا يشمل هذا إدارة الحسابات كاملة.
- `68B` **القادمة**: تعديل المستخدم، تعطيل/تفعيل، إعادة تعيين كلمات المرور، حظر فقد آخر مدير، إبطال الجلسات والتحقق من React→PostgreSQL.
- `69`–`82`: **مخططة ولم تنجز بعد**؛ تتحول إلى شرائح صغيرة وطلبات دمج متتابعة.
- كل تحديث يضيف: رابط PR، قائمة المسارات المعتمدة، الاختبارات، والفجوات المفتوحة.
