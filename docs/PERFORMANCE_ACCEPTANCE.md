# MEMO-PERF-01 — قبول الأداء (10 مستخدمين)
مرجع الحالة الحية: [#162](https://github.com/waleed875/memo-project-springboot/issues/162).
## نطاق الشريحة الأولى
اختبار HTTP عبر Nginx إلى Spring Boot وPostgreSQL، عشرة حسابات اختبار مستقلة؛ تسجيل الدخول متتابع قبل القياس، دورة إحماء غير محسوبة، ثم دورات قراءة متزامنة. لا رفع ولا تعديل ولا حذف للمذكرات. واجهة المعاينة المحلية ليست حملاً على API. هذا ليس اختباراً مختلطاً كاملاً ولا اختباراً للمتصفح.
## قبل التشغيل
- استخدم نسخة acceptance معزولة وبيانات اصطناعية فقط، وليس نسخة عمل المستخدم. تحقق من أن 127.0.0.1:8084 يشير إلى النسخة المعزولة. لا تستخدم بيانات الإنتاج ولو كان المنفذ صحيحاً.
- أنشئ عشرة حسابات اختبار مختلفة (مثلاً 1 ADMIN و2 REVIEWER و7 DATA_ENTRY) وغيّر كلمات المرور الابتدائية. كل حساب يحتاج مذكرات مرئية في فترة الاختبار بحسب صلاحياته. اختر نفس التوزيع والبيانات في كل قياس.
- أنشئ ملف JSON خاصاً خارج المستودع، بصلاحية 600؛ الحقول baseURL (http://127.0.0.1:8084)، iterations (20..100)، from/to (YYYY-MM-DD)، accounts (عشرة عناصر لكل منها username وpassword). لا تحفظ كلمات المرور في Git أو سجل النتائج.
- من tools/dashboard-live-server-e2e شغّل npm ci إن توفر lockfile وإلا npm install؛ ثم:
```bash
node --test read-load-metrics.test.mjs
MEMO_CONFIRM_ISOLATED_LOAD=YES node read-load.mjs /path/to/private-test-config.json > /path/to/load-result.json
```
## النتائج
لكل عملية عدد الطلبات والأخطاء وp50/p95/p99 لطلبات ناجحة. الحد الأدنى 20 عينة لكل عملية، وصفر أخطاء. p95 البحث والتفاصيل وقائمة المرفقات ≤1000ms، لوحة ADMIN ≤3000ms. النتائج تشمل زمن HTTP وقراءة JSON لا زمن رسم React. الاختبار يعيد رمز فشل عند تجاوز الحدود. سجل Git SHA ومواصفات الجهاز وحجم البيانات ووقت التشغيل وCPU/RAM/IO وdocker stats وقياسات PostgreSQL بجانب JSON؛ لا تقارن نتائج أحمال مختلفة. 
## المتبقي
مولد بيانات اصطناعي 10k/100k/500k، قياس فعلي لكل حجم، EXPLAIN (ANALYZE, BUFFERS) مع بيانات ممثلة، قياس تحميل المرفقات والحفظ والتدقيق المتزامن، مراقبة الموارد وضبط الفهارس/الاتصالات وفق الدليل. لا نعتبر هذا الاختبار نتيجة مقاسة قبل تشغيله على fixture معزولة.

## بيئة الأداء المستقلة (Linux)
لا تستعمل حجم acceptance المعتاد. حجم الأداء المستقل memo-springboot-performance-data؛ المنافذ 8085/8086 على loopback فقط. يحتاج Compose >=2.24.4. من جذر المستودع:
```bash
umask 077
test -e deploy/.env.performance || cp deploy/.env.performance.example deploy/.env.performance
# عيّن POSTGRES_PASSWORD جديدة وفريدة
nano deploy/.env.performance
compose=(-p memo-springboot-performance --env-file deploy/.env.performance -f deploy/compose.preview.yaml -f deploy/compose.frontend-preview.yaml -f deploy/compose.performance.yaml)
docker compose "${compose[@]}" up --build -d --wait
MEMO_CONFIRM_ISOLATED_LOAD=YES bash deploy/performance/seed.sh 10000 "$HOME/memo-perf-private.json"
cd tools/dashboard-live-server-e2e
npm install
MEMO_CONFIRM_ISOLATED_LOAD=YES node read-load.mjs "$HOME/memo-perf-private.json" > "$HOME/memo-perf-results.json"
```
التوليد 1000 (smoke)، 10000، 100000، 500000؛ يحتاج قاعدة أداء خالية ويمنع إعادة التوليد أو الكتابة على قاعدة غير معلّمة. لا يُعدّل المدير الأصلي. ينشئ 10 حسابات بكلمات مرور عشوائية خاصة، 20 شركة/مصنع/خط، أربعة أنواع وحقول مؤشرات، مع صورة صغيرة لكل 20 مذكرة. لا تمثل الصور الصغيرة عبء ملفات المسح الكبيرة، ولا يغطي SQL المباشر عمليات الحفظ أو مراجعة الأعمال أو الروابط؛ هذه مرحلة قياس القراءة فقط. لا تستخدم down -v على أي بيئة؛ لا تتضمن هذه التعليمات حذفاً تلقائياً. لتجربة حجم مختلف جهّز بيئة أداء جديدة معزولة بعد حفظ نتائج السابقة، مع مراجعة اسم الحجم يدوياً.

## اختبار القراءة الآلي على 10,000 مذكرة
Workflow `Performance harness verification` يشغل job `read-load` بعد اختبارات المولد والقياسات، على Runner مؤقت مع قاعدة مستقلة وواجهة Nginx وخادم Spring Boot حقيقيين. يولّد 10,000 مذكرة وعشرة حسابات، ثم يطبق نفس حدود p95 وعدد الأخطاء دون تخفيفها. يحفظ artifact باسم `memo-read-load-10000` يحتوي JSON القياسات ومواصفات البيئة وعينات docker stats كل نحو خمس ثوانٍ؛ لا يتضمن ملف الحسابات أو كلمات المرور. فشل الإعداد قد ينتج JSON فارغاً وليس نتيجة أداء. لا تمثل نتيجة Runner سعة سيرفر الإنتاج، ولا تعوض اختبار 100k/500k أو حمل الحفظ والمرفقات.
