# Memo — نشر معزول عبر SSH وPortainer (Docker Standalone)

هذا مسار نشر جديد مبني على عقد Acceptance الحالي؛ لا يعني اعتماد الإنتاج أو ترقية قواعد قديمة. لا يحتاج خادم Docker إلى الإنترنت، Git، Maven، Node أو ملفات migrations خارج الصور. يفترض Linux وDocker Standalone (وليس Swarm). تأكد من إصدار Portainer/Compose الداعم لـ pull_policy وdepends_on healthcheck. لا تخلط هذا الـStack مع preview/acceptance.

## أول مرة — البناء والرفع عمليتان مستقلتان
على جهاز البناء المتصل بالإنترنت من جذر المستودع، بعد اعتماد الإصدار:
```bash
git switch main
git pull --ff-only origin main
# تحقق على الخادم من uname -m، x86_64 = linux/amd64؛ aarch64 = linux/arm64.
bundle="$HOME/memo-release-$(date -u +%Y%m%d-%H%M%S)"
bash deploy/offline/build-images.sh linux/amd64 "$bundle"
```
يستخدم الشجرة الملتزم بها فقط. يبني الصور الثلاث مرة واحدة لكل تشغيل باستخدام buildx --load إذا كان متاحاً؛ وإلا يستخدم docker build التقليدي (DOCKER_BUILDKIT=0) عند تطابق معمارية Docker مع الهدف. لا يعيد محاولة بناء فاشل بأداة أخرى، ولا يتجاوز تحقق معمارية الصور. إذا تعذر كلا المسارين ثبّت إضافة Buildx المتوافقة مع توزيعتك. للتحقق: docker buildx version وdocker info --format '{{.OSType}}/{{.Architecture}}'. الوسم تلقائي fix-YYYYMMDD-HHMMSS-<git12> بتوقيت UTC، ويرفض استبدال وسم موجود. لا يرفع الأسرار أو قاعدة البيانات. حزمة محلية ذات بصمات ووسوم تاريخ البناء مع Git SHA مختصر؛ احتفظ بها وعدم إعادة وسم صور أخرى بنفس SHA. إن اختلفت الصور لنفس الإصدار يرفض النقل. بصمات SHA256 تكشف تلف النقل وليس توقيع المصدر؛ استخدم حزمة موثوقة.

بعد اكتمال البناء، احتفظ بمسار الحزمة الظاهر في آخر سطر. يمكنك إغلاق الطرفية ثم رفع نفس الحزمة لاحقاً؛ لا تعِد توليد التاريخ عند الرفع. لا يتصل سكربت البناء بالسيرفر. أعد اتصال SSH بمفتاح خاص وssh-agent، وتحقق من بصمة مفتاح المضيف من مسؤول السيرفر قبل إضافتها إلى known_hosts. تأكد أن المستخدم المخول يستطيع docker info بدون sudo تفاعلي (صلاحية Docker تعادل root). لا تخزن كلمة مرور SSH أو مفتاحه في ملف كلمات مرور التطبيق.
```bash
ssh USER@SERVER_IP docker info
bash deploy/offline/upload-images.sh "$bundle" USER@SERVER_IP
```
ينقل images.tar عبر scp إلى مجلد خاص مؤقت على السيرفر، يتحقق من SHA256 ثم ينفذ docker load عبر SSH ويحذف الأرشيف المؤقت. يفحص المعمارية وتعارض الوسم وهوية الصور قبل/بعد الاستيراد. عند انقطاع SSH أو فشل Docker يتوقف ولا يفترض أن الصورة غير موجودة. لإعداد منفذ SSH غير 22 أو IdentityFile خاص، استخدم ~/.ssh/config للعنوان نفسه. لا يشغل أو يحدث الحاويات. استبدل USER@SERVER_IP بالعنوان الحقيقي.

على الخادم، أنشئ الحجم الخارجي المخصص مرة واحدة بعد التأكد من عدم ارتباطه بنظام آخر:
```bash
docker volume inspect memo-offline-data
# إذا لم يوجد، ولتثبيت جديد فقط:
docker volume create memo-offline-data
```
إذا وجد حجم سابق، تحقق من مصدره ونسخه الاحتياطية قبل استخدامه. لا تستورد بيانات Acceptance تلقائياً.

على جهازك أنشئ ملف الإعدادات الخاص (خارج Git):
```bash
umask 077
cp -n "$bundle/stack.env.example" "$HOME/memo-portainer.env"
chmod 600 "$HOME/memo-portainer.env"
nano "$HOME/memo-portainer.env"
```
اضبط POSTGRES_PASSWORD (قيمة عشوائية hex طويلة، مثال توليدها: openssl rand -hex 32)، ولا تغيرها بين الإصدارات. لا تضع كلمة مرور المدير في هذا الملف. إعدادات البيئة في Portainer وفي Docker inspect يراها المديرون المخولون؛ ليست Docker secrets مشفرة. احمِ ملف البيئة ونسخ Portainer. لا ترفعه إلى المستودع أو ترسله في المحادثة.

في Portainer، اختر Environment الذي يمثل **نفس Docker daemon** الذي استوردت الصور فيه:
1. Images: تحقق من وجود الصور الثلاث ووسوم الإصدار.
2. Stacks > Add stack > Name: memo-offline > Web editor. الصق محتوى stack.yml المولّد من الحزمة (وليس القالب في المستودع). أسماء الصور ووسومها مكتوبة داخله مباشرة؛ ملف البيئة لا يحتوي على الإصدار. (يمكن Upload إذا كانت نسختك تدعمه.)
3. Environment variables > Load variables from .env file: استورد memo-portainer.env.
4. اترك Re-pull image / Pull latest image معطلاً. لا GitOps ولا Registry خارجي.
5. Deploy the stack. تحقق من healthy لـ postgres وmemo-api ومن تشغيل frontend.

المنفذ الافتراضي 127.0.0.1:8084. لا يفتح API أو PostgreSQL على الشبكة. لتجربة عبر SSH من جهاز آخر:
```bash
ssh -L 8084:127.0.0.1:8084 USER@SERVER_IP
```
افتح http://127.0.0.1:8084. قبل استخدام موظفين حقيقيين جهّز TLS من reverse proxy داخلي موثوق، جدار حماية LAN، شهادة موثوقة على الأجهزة، واضبط MEMO_SESSION_COOKIE_SECURE=true بعد إعداد HTTPS. تغيير MEMO_BIND_IP إلى عنوان LAN يفتح HTTP غير مشفر؛ للمعمل المصرح به فقط، لا لبيانات/كلمات مرور حقيقية.

لتفعيل المدير على قاعدة جديدة وفارغة فقط انقل bootstrap-admin.sh من الحزمة، ثم شغله من طرفية تفاعلية على السيرفر:
```bash
bash bootstrap-admin.sh
```
كلمة المرور 12–72 حرفاً وبحد أقصى 72 بايت UTF-8، تدخل مخفية مرتين عبر Java Console؛ لا تُخزن في ملف. يتحقق الخادم من قاعدة جديدة، حساب placeholder واحد ولا مذكرات؛ لا يعيد ضبط حساب موجود.

## تحديث لاحق
للتطبيق والواجهة فقط، بعد التأكد من توافق المخطط الحالي 070، نفّذ البناء محلياً أولاً:
```bash
bundle="$HOME/memo-release-$(date -u +%Y%m%d-%H%M%S)"
bash deploy/offline/build-images.sh linux/amd64 "$bundle" --app-only
```
يبني صورتين فقط ويحفظهما في images.tar، ولا يبني صورة PostgreSQL أو ينشئ stack.yml جديداً. عند الانتهاء يمكنك التحقق من الحزمة محلياً:
```bash
(cd "$bundle" && sha256sum -c SHA256SUMS && cat app-images.txt)
```
عندما تقرر الرفع، نفّذ مستقلاً:
```bash
bash deploy/offline/upload-images.sh "$bundle" USER@SERVER_IP
```
إذا فتحت طرفية جديدة، عيّن bundle إلى المسار الفعلي للحزمة التي بنيتها (لا تولّد تاريخاً جديداً). إذا فشل النقل أعد أمر الرفع فقط. للتثبيت الأول استخدم build-images.sh دون --app-only. لا تحذف الوسوم القديمة. قبل تغيير Stack خذ نسخة pg_dump موثوقة خاصة مشفرة خارج المضيف واختبر الاستعادة. لا تعتمد rollback لصورة تطبيق قديمة إذا تغير المخطط دون تحقق. استخدم بيانات اصطناعية لتجربة الترقية. في Portainer افتح memo-offline > Editor، استبدل سطري image للخادم والواجهة فقط بالقيم الموجودة في app-images.txt من الحزمة الجديدة، واترك سطر صورة postgres وكلمة مرور DB والحجم دون تغيير. لا تستبدل كامل Stack عند تحديث تطبيق متوافق مع المخطط 070. لا تسحب صوراً من الإنترنت. إذا احتاج PostgreSQL أو المخطط تحديثاً فلا تغير سطر صورة postgres قبل خطة ترقية واختبار استعادة؛ ملفات init لا تعمل على volume موجود. عند التراجع المتوافق أعد وسمي صور الخادم والواجهة السابقين. لا تستخدم down -v أو prune أو إزالة الحجم.

## حدود المرحلة
هذا الإعداد يهيئ المخطط 070 وتصحيح المراجعة عند أول تشغيل. لا ينقل حسابات/مذكرات/مرفقات موجودة ولا ينشئ TLS أو نسخاً دورية أو ترقية مخطط تلقائية. اختبار الحزمة في CI منفصل. اختبار SCP/SSH عبر loopback على Runner تجريبي يتحقق من نقل الحزمة فعلياً ورفض تعارض الوسوم وفشل التحقق من البصمة، وليس اختباراً لسيرفر المستخدم. التحقق من Portainer الفعلي وSSH والسيرفر المعزول واستعادة بيانات المستخدم يبقى مطلوباً قبل التشغيل الحقيقي.
