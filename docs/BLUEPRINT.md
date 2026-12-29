# البلوبرنت الهندسي والقانوني — منصة «دوا قريب» (محرم بك، إسكندرية)

## 1. ملخص المعمارية وتبرير القرارات التقنية
- **البيئة المنفذة:** Next.js App Router (Modular Monolith) + PostgreSQL + Drizzle ORM + Tailwind CSS RTL + IndexedDB Offline Outbox + Service Worker.
  - *التبرير:* توفير تجربة كاملة تعمل فعلياً على PostgreSQL محلي بدون محاكاة، مع فصل تام بين وحدات `auth`, `medications`, `requests`, `offers`, `conversations`, `notifications`, `merchants`, `admin`.
  - *حدود القرار:* في الإطلاق العام بتكلفة صفرية على Cloudflare Pages + Supabase Free، تُربط نفس الجداول والـRPCs والـRLS Policies كما هو موثق في `sql/rls_and_extensions.sql`.
- **ما لا يُبنى في الـMVP:** سلة شراء، دفع إلكتروني، توصيل، أسعار، تشخيص أو اقتراح بديل آلي، تقييمات علنية، ترتيب تنافسي، جروبات واتساب، أو خدمات مدفوعة (SMS/Maps/Redis).

## 2. دورة حياة الطلب والرد
`draft → submitted → distributing → awaiting_responses → partially_answered → fulfilled / cancelled / expired`
- ينتهي الطلب تلقائياً بعد **60 دقيقة**، ويظهر للمستخدم استبيان `"لقيت الدوا؟"`.
- عند إغلاق الطلب، ترى الصيدليات الأخرى `"الطلب اتقفل"` فقط بدون معرفة أي صيدلية صرفت الدواء.

## 3. تصميم موثوقية الإشعارات (At-Least-Once + Escalation)
- الحالة: `queued → processing → sent → delivered → acknowledged`
- الفشل وإعادة المحاولة: `failed → retry_scheduled → processing → permanently_failed` (فواصل: `1 / 5 / 15 / 30` دقيقة).
- التصعيد التلقائي:
  - `0 دقيقة`: `in_app` + `web_push` + `telegram` (بدون أي اسم دواء).
  - `3 دقائق`: `whatsapp_manual` (رابط `wa.me` في لوحة الأدمن).
  - `7 دقائق`: `admin_phone_escalation` (تنبيه اتصال تليفوني للأدمن).
- بمجرد تسجيل `seen` أو `replied` من الصيدلية، تُلغى (`expired`) كل مهام التصعيد لنفس `recipient_id`.

## 4. معايير الانتقال للخطط المدفوعة والامتثال المصري
- **قانون 151 لسنة 2020:** موافقة صريحة قبل أول طلب + حق الحذف الكامل (`/api/auth/delete-account`) + مراجعة استضافة البيانات مع مستشار قانوني قبل الإطلاق الجماهيري.
- **الانتقال من الخطة المجانية:** عند وصول الاستخدام لـ 70% من حدود التخزين/الطلبات أو الحاجة لنسخ احتياطي تلقائي يومي لـ 50+ صيدلية.
