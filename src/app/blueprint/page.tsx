import React from "react";

export default function BlueprintPage() {
  return (
    <div className="space-y-6">
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-bold text-teal-800">
          المرحلة A — البلوبرنت المعماري والقانوني الكامل
        </span>
        <h1 className="mt-2 text-2xl font-extrabold text-slate-900">
          وثيقة معمارية منصة «دوا قريب» (محرم بك، الإسكندرية)
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Modular Monolith بحدود صارمة بين الوحدات، معزول بـ PostgreSQL RLS + التحقق الخادمي، مصمم لهواتف أندرويد الاقتصادية والشبكات المتقطعة بتكلفة تشغيل صفرية في البايلوت.
        </p>
      </section>

      {/* Architecture Diagram */}
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-extrabold text-slate-900">1. المخطط المعماري (Modular Monolith)</h2>
        <pre
          dir="ltr"
          className="mt-3 overflow-x-auto rounded-2xl bg-slate-950 p-4 text-xs leading-relaxed text-emerald-300"
        >{`[Android PWA / RTL Browser + IndexedDB Outbox + Service Worker]
        │  HTTPS (HMAC HttpOnly Cookie + Client UUID Idempotency)
        ▼
[Next.js App Router API / Edge Gateway (Zero Direct DB Access from Client)]
  ├── auth (scrypt + WhatsApp nonce + Admin TOTP 2FA + Turnstile + Rate Limit)
  ├── medications (Arabic normalization + pg_trgm + Controlled Blocklist Guard)
  ├── requests (Atomic TX: consent check -> 5/hr limit -> open pharmacies match)
  ├── offers & conversations (Isolated recipient_id threads + per-thread phone share)
  ├── notifications (Transactional Outbox + FOR UPDATE SKIP LOCKED + Retry/DLQ)
  ├── merchants (4-step verification + 24h/overnight Cairo schedule + busy snooze)
  └── admin (TOTP-gated verification, instant suspend, wa.me pilot, flags, audit)
        │
        ▼
[PostgreSQL + pg_trgm + RLS Policies + pharmacy_visible_requests View]
        │
        ├── Step 0m: In-App + Web Push (VAPID) + Telegram Bot (Zero-cost Wakeup)
        ├── Step 3m: Admin Manual wa.me Pilot Link (Privacy-safe: NO drug name)
        └── Step 7m: Admin Phone Escalation Alert`}</pre>
      </section>

      {/* RLS Isolation Matrix */}
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-extrabold text-slate-900">2. مصفوفة العزل الأمني (RLS + RBAC Matrix)</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-700">
              <tr>
                <th className="p-2.5">الكيان / الجدول</th>
                <th className="p-2.5">المريض (Patient)</th>
                <th className="p-2.5">الصيدلية (Merchant)</th>
                <th className="p-2.5">الأدمن (Admin + TOTP)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <tr>
                <td className="p-2.5 font-bold">profiles</td>
                <td className="p-2.5">قراءة/تعديل بروفايله فقط (ممنوع تغيير role)</td>
                <td className="p-2.5">بروفايله فقط</td>
                <td className="p-2.5">قراءة وإيقاف الحسابات</td>
              </tr>
              <tr>
                <td className="p-2.5 font-bold">requests</td>
                <td className="p-2.5">طلباته فقط (user_id = app_uid())</td>
                <td className="p-2.5">ممنوع قراءة user_id — يقرأ عبر pharmacy_visible_requests فقط</td>
                <td className="p-2.5">قراءة إحصائية ومراقبة</td>
              </tr>
              <tr>
                <td className="p-2.5 font-bold">request_recipients</td>
                <td className="p-2.5">صفوف طلبه فقط بعد الرد</td>
                <td className="p-2.5">صفوف merchant_id الخاصة به فقط (لا يرى عدد المستلمين)</td>
                <td className="p-2.5">مراقبة التصعيد فقط</td>
              </tr>
              <tr>
                <td className="p-2.5 font-bold">messages & reply_items</td>
                <td className="p-2.5">محادثات طلباته المنفصلة</td>
                <td className="p-2.5">محادثات صفوفه فقط</td>
                <td className="p-2.5">بلاغات فقط (عند الشكوى)</td>
              </tr>
              <tr>
                <td className="p-2.5 font-bold">merchant_documents</td>
                <td className="p-2.5">ممنوع نهائياً (Deny)</td>
                <td className="p-2.5">مستندات صيدليته فقط</td>
                <td className="p-2.5">مراجعة وتوثيق مسجل بـ audit_log</td>
              </tr>
              <tr>
                <td className="p-2.5 font-bold">audit_log</td>
                <td className="p-2.5">ممنوع</td>
                <td className="p-2.5">ممنوع</td>
                <td className="p-2.5">قراءة فقط (بدون بيانات طبية)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Zero-Cost & Scaling Cost Table */}
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-extrabold text-slate-900">
          3. جدول التكلفة الواقعية والحدود على المسار المجاني (10 / 50 / 100 / 500 صيدلية)
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-700">
              <tr>
                <th className="p-2.5">البند</th>
                <th className="p-2.5">10 صيدليات (بايلوت)</th>
                <th className="p-2.5">50 صيدلية</th>
                <th className="p-2.5">100 صيدلية</th>
                <th className="p-2.5">500 صيدلية (إسكندرية)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <tr>
                <td className="p-2.5 font-bold">الواجهة (Cloudflare Pages)</td>
                <td className="p-2.5">0$ (مجاني تجارياً)</td>
                <td className="p-2.5">0$</td>
                <td className="p-2.5">0$</td>
                <td className="p-2.5">0$ - 20$/شهر (Workers Paid عند الحاجة)</td>
              </tr>
              <tr>
                <td className="p-2.5 font-bold">قاعدة البيانات (Postgres / Supabase)</td>
                <td className="p-2.5">0$ (Free 500MB، بدون نسخ تلقائي، توقف مع الخمول)</td>
                <td className="p-2.5">0$ (تصل ~35% من الحد)</td>
                <td className="p-2.5">25$/شهر (Pro عند 70% سعة أو الحاجة لنسخ يومي)</td>
                <td className="p-2.5">25$ - 75$/شهر</td>
              </tr>
              <tr>
                <td className="p-2.5 font-bold">الإيقاظ (Web Push + Telegram)</td>
                <td className="p-2.5">0$</td>
                <td className="p-2.5">0$</td>
                <td className="p-2.5">0$</td>
                <td className="p-2.5">0$ (أو Capacitor APK للصيدليات)</td>
              </tr>
              <tr>
                <td className="p-2.5 font-bold">واتساب (wa.me يدوي / Cloud API)</td>
                <td className="p-2.5">0$ (wa.me يدوي فقط)</td>
                <td className="p-2.5">0$ يدوي / ~15$ API</td>
                <td className="p-2.5">~40-80$/شهر (قوالب utility مدفوعة في مصر)</td>
                <td className="p-2.5">~200-400$/شهر (بسقف إنفاق محدد)</td>
              </tr>
              <tr>
                <td className="p-2.5 font-bold">المراقبة (Sentry Free)</td>
                <td className="p-2.5">0$ (5K events)</td>
                <td className="p-2.5">0$</td>
                <td className="p-2.5">0$ - 26$/شهر</td>
                <td className="p-2.5">26$/شهر</td>
              </tr>
              <tr>
                <td className="p-2.5 font-bold">تكاليف قانونية حتمية (مصر)</td>
                <td className="p-2.5" colSpan={4}>
                  دومين (~12$/سنة) + استشارة محامي امتثال 151/2020 وهيئة الدواء + ترخيص حماية البيانات (يُحسم في المرحلة 0 قبل التوسع العام)
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Risks & Legal Assumptions */}
      <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6">
        <h2 className="text-lg font-extrabold text-amber-950">4. المخاطر التشغيلية والافتراضات الموثقة</h2>
        <ul className="mt-3 list-disc space-y-1.5 pr-5 text-xs text-amber-950">
          <li>
            <strong>قتل خلفية المتصفح (Xiaomi/Oppo/Realme):</strong> Web Push قد يتأخر عند غلق المتصفح، لذا اعتمدنا Telegram Bot كقناة إيقاظ مجانية رئيسية + تصعيد يدوي في الدقيقتين 3 و7.
          </li>
          <li>
            <strong>الاستبدال والأسعار:</strong> الأسعار مقفولة بـ feature flag (prices_enabled=false) والبديل يقترحه الصيدلي فقط دون تشخيص أو تدخل آلي.
          </li>
          <li>
            <strong>حد الخطة المجانية:</strong> الانتقال لخطة مدفوعة يبدأ إلزامياً عند بلوغ 70% من سعة قاعدة البيانات أو تخطي البايلوت 50 صيدلية فعّالة لتفعيل النسخ الاحتياطي التلقائي.
          </li>
          <li>
            <strong>تكييف المنصة الحالية:</strong> تم بناء النسخة التشغيلية الكاملة على Next.js App Router + PostgreSQL + Drizzle ORM + RLS لتطابق بيئة التشغيل الحية مع الحفاظ على كل حدود الوحدات وقواعد الأمان.
          </li>
        </ul>
      </section>
    </div>
  );
}
