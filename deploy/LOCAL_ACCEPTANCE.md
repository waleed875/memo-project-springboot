# تجربة التعديلات محلياً (Windows / Docker Desktop)

هذه بيئة اختبار قابلة للكتابة، وليست إعداد نشر. لا تتصل بقاعدة الإنتاج أو بحجم المعاينة السابق. تحتاج Docker Compose 2.24.4 أو أحدث. استخدم بيانات تجريبية فقط.

## التشغيل لأول مرة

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

## تحديث النسخة التجريبية

بعد مراجعة التغييرات المحلية وسحب الفرع الذي تم اعتماده:

```powershell
docker compose @compose build memo-api memo-frontend
docker compose @compose up -d --no-deps memo-api memo-frontend
docker compose @compose ps
```

لا تغير كلمة مرور PostgreSQL بعد تهيئة الحجم. لا تستخدم down -v. إن كان الحجم موجوداً ولا يحوي جدول التصحيحات، يتطلب مراجعة ترقية معزولة؛ لا تشغّل migrations الأصلية مرة أخرى ولا تتجاهل فحص الصحة.

## قبول يدوي مقترح

1. أنشئ حساب مدخل بيانات وحساب مدقق من حساب المدير، ثم جهز مذكرة تجريبية.
2. احجز المذكرة بحساب المدقق وأرجعها مع سبب عام وملاحظات بنود. تحقق من ظهور السبب والبنود عند المالك، ثم احفظ وأعد الإرسال.
3. ارفع PDF تجريبياً من حساب المدير في تفاصيل المذكرة. تحقق من الصفحات، التكبير والتصغير، التبديل بين ملفين وعدم تنزيل الملف تلقائياً.
4. تحقق من أن المدخل الآخر لا يستطيع قراءة مرفق المذكرة، وأن المدير وحده يمكنه حذف المرفق المؤكد.
5. تحقق من حفظ البيانات بعد إعادة تشغيل الخادم دون حذف الحجم.

هذه قائمة اختبار لا شهادة قبول. يجب التحقق من إنشاء المذكرات والوظائف المذكورة على النسخة المدمجة. إعداد المعاينة العادي وبيئة CI لا يتغيران. لا تستخدم هذا الإعداد للإنتاج.
