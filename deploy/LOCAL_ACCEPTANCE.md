# تجربة التعديلات محلياً (Linux / Windows)

هذه بيئة اختبار قابلة للكتابة، وليست إعداد نشر. لا تتصل بقاعدة الإنتاج أو بحجم المعاينة السابق. تحتاج Docker Compose 2.24.4 أو أحدث. استخدم بيانات تجريبية فقط.

## التشغيل على Linux (Bash)

تأكد من تثبيت Docker Engine وملحق Docker Compose وإمكانية استخدام Docker بحسابك. لا تحتاج تثبيت Java أو Node.js أو PostgreSQL على الجهاز إذا كنت ستبني وتشغّل المشروع داخل Docker.

```bash
docker version
docker compose version
# أنشئ ملف البيئة مرة واحدة فقط، دون استبدال ملف موجود.
test -e deploy/.env.acceptance || (umask 077; cp deploy/.env.acceptance.example deploy/.env.acceptance)
chmod 600 deploy/.env.acceptance
nano deploy/.env.acceptance
```

عيّن كلمة مرور PostgreSQL فريدة في الملف، ولا تعدّلها بعد تهيئة الحجم.

```bash
compose=( -p memo-springboot-acceptance --env-file deploy/.env.acceptance -f deploy/compose.preview.yaml -f deploy/compose.frontend-preview.yaml -f deploy/compose.acceptance.yaml )
docker compose "${compose[@]}" config --quiet
docker compose "${compose[@]}" up --build -d
docker compose "${compose[@]}" ps
```

بعد أن تصبح PostgreSQL healthy، فعّل المدير مرة واحدة فقط إذا كانت القاعدة جديدة وخالية:

```bash
bash deploy/bootstrap-preview-admin.sh --acceptance
```

افتح http://127.0.0.1:8084. سجّل الدخول باسم admin وكلمة المرور التي أدخلتها في السكربت. لا تحتاج PowerShell. في الجلسات اللاحقة أعد تعريف مصفوفة compose أعلاه، وعند تحديث الكود نفّذ:

```bash
docker compose "${compose[@]}" build memo-api memo-frontend
docker compose "${compose[@]}" up -d --no-deps memo-api memo-frontend
docker compose "${compose[@]}" ps
```

لا تحذف حجم البيانات أو تستخدم down -v. راجع سجل PostgreSQL عند أي خطأ في التهيئة. هذا الإعداد لا ينقل بيانات جهازك القديم تلقائياً، ولا يربط قاعدة إنتاجية.

## التشغيل لأول مرة على Windows

نفّذ من جذر المستودع بعد التأكد من الفرع المطلوب ونجاح CI:

```powershell
docker compose version
Copy-Item deploy/.env.acceptance.example deploy/.env.acceptance
notepad deploy/.env.acceptance
```

ضع كلمة مرور PostgreSQL قوية وفريدة في الملف. لا تستخدم كلمة مرور قاعدة أخرى. لا ترفع الملف إلى Git.

```powershell
$compose = @('-p','memo-springboot-acceptance','--env-file','deploy/.env.acceptance','-f','deploy/compose.preview.yaml','-f','deploy/compose.frontend-preview.yaml','-f','deploy/compose.acceptance.yaml')
docker compose @compose config --quiet
docker compose @compose up --build -d
docker compose @compose ps
```

انتظر حتى تصبح PostgreSQL healthy. حجم البيانات مستقل: `memo-springboot-acceptance-data`. في قاعدة جديدة فقط، تنفذ migrations الأصلية 001–070 ثم migration التصحيحات الإضافية. يتوقف الخادم عن بدء التشغيل إذا لم تصبح قاعدة البيانات سليمة. لا يُعاد تنفيذ سكربتات التهيئة على حجم موجود؛ لا تحذف أي حجم عند فشل التهيئة. راجع السجلات باستخدام `docker compose @compose logs postgres`.

فعّل حساب المدير مرة واحدة في القاعدة الجديدة الفارغة:

```powershell
powershell -NoProfile -File .\deploy\bootstrap-preview-admin.ps1 -Acceptance
```

أدخل كلمة مرور مدير جديدة وفق تعليمات السكربت. لن يعيد تعيين حساب موجود. افتح http://127.0.0.1:8084 وسجل الدخول باسم admin وكلمة المرور التي اخترتها. API على 8083. يمكن تعديل المنفذين في ملف البيئة المنفصل. لا تستخدم بيانات اعتماد الإنتاج.

## تحديث النسخة التجريبية على Windows

بعد مراجعة التغييرات المحلية وسحب الفرع الذي تم اعتماده:

```powershell
docker compose @compose build memo-api memo-frontend
docker compose @compose up -d --no-deps memo-api memo-frontend
docker compose @compose ps
```

لا تغير كلمة مرور PostgreSQL بعد تهيئة الحجم. لا تستخدم down -v. إن كان الحجم موجوداً ولا يحوي جدول التصحيحات، يتطلب مراجعة ترقية معزولة؛ لا تشغّل migrations الأصلية مرة أخرى ولا تتجاهل فحص الصحة.

## قبول يدوي مقترح

استخدم [قائمة قبول MEMO-69–71](../docs/LOCAL_ACCEPTANCE_CHECKLIST_69_71.md) لتسجيل نتائج التجربة الفعلية لكل دور وحالة، دون اعتبار القائمة بديلاً عن CI.

1. أنشئ حساب مدخل بيانات وحساب مدقق من حساب المدير، ثم جهز مذكرة تجريبية.
2. احجز المذكرة بحساب المدقق وأرجعها مع سبب عام وملاحظات بنود. تحقق من ظهور السبب والبنود عند المالك، ثم احفظ وأعد الإرسال.
3. ارفع PDF تجريبياً من حساب المدير في تفاصيل المذكرة. تحقق من الصفحات، التكبير والتصغير، التبديل بين ملفين وعدم تنزيل الملف تلقائياً.
4. تحقق من أن المدخل الآخر لا يستطيع قراءة مرفق المذكرة، وأن المدير وحده يمكنه حذف المرفق المؤكد.
5. تحقق من حفظ البيانات بعد إعادة تشغيل الخادم دون حذف الحجم.

هذه قائمة اختبار لا شهادة قبول. يجب التحقق من إنشاء المذكرات والوظائف المذكورة على النسخة المدمجة. إعداد المعاينة العادي وبيئة CI لا يتغيران. لا تستخدم هذا الإعداد للإنتاج.
