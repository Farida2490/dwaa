"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, Trash2, Lock } from "lucide-react";

export default function PrivacyPage() {
  const router = useRouter();
  const [me, setMe] = useState<{ authenticated: boolean; hasConsent: boolean } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    const res = await fetch("/api/auth/me", { cache: "no-store" });
    setMe(await res.json());
  };

  useEffect(() => {
    load();
  }, []);

  const toggleConsent = async (grant: boolean) => {
    await fetch("/api/auth/consent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grant }),
    });
    setMsg(grant ? "تم تفعيل موافقتك على معالجة البيانات الصحية." : "تم سحب موافقتك.");
    await load();
  };

  const deleteAccount = async () => {
    const confirmed = window.confirm(
      "هل أنت متأكد من حذف حسابك وجميع طلباتك ومحادثاتك نهائياً؟ لا يمكن التراجع عن هذا الإجراء."
    );
    if (!confirmed) return;
    const res = await fetch("/api/auth/delete-account", { method: "DELETE" });
    const json = await res.json();
    if (res.ok && json.ok) {
      window.alert(json.message);
      router.push("/");
      router.refresh();
    } else {
      setMsg(json.message);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-2 text-teal-800">
          <ShieldCheck className="h-6 w-6" />
          <h1 className="text-2xl font-extrabold">الخصوصية والامتثال القانوني (قانون 151 لسنة 2020)</h1>
        </div>

        {msg && <div className="mt-4 rounded-2xl bg-teal-50 p-3 text-xs font-bold text-teal-900">{msg}</div>}

        <div className="mt-5 space-y-4 text-sm leading-relaxed text-slate-700">
          <div className="rounded-2xl bg-slate-50 p-4">
            <h2 className="font-extrabold text-slate-900">1. طبيعة المنصة وحدودها القانونية في مصر</h2>
            <ul className="mt-2 list-disc space-y-1 pr-5 text-xs">
              <li>المنصة للاستعلام عن توفر الدواء في صيدليات محرم بك المرخصة فقط — لا يوجد بيع إلكتروني أو سلة أو دفع أو توصيل.</li>
              <li>لا تعرض المنصة أي أسعار أدوية (حقل السعر مقفول بإعداد برمجي لحين الموافقة القانونية).</li>
              <li>لا تقدم المنصة أي تشخيص طبي أو توصية بجرعة أو استبدال آلي. البديل يقترحه الصيدلي فقط ويُصرف داخل الصيدلية بمسؤوليته.</li>
              <li>تُرفض تلقائياً طلبات أدوية الجدول والمخدرات مع توجيه المريض للصيدلية بالروشتة المعتمدة.</li>
            </ul>
          </div>

          <div className="rounded-2xl bg-slate-50 p-4">
            <h2 className="font-extrabold text-slate-900">2. حماية البيانات الصحية الحساسة (قانون 151/2020)</h2>
            <ul className="mt-2 list-disc space-y-1 pr-5 text-xs">
              <li>لا تبدأ معالجة أي استعلام إلا بعد موافقة صريحة منفصلة من المستخدم.</li>
              <li>لا يظهر اسم المريض ولا رقم هاتفه لأي صيدلية إلا عند ضغط المريض على &ldquo;شارك رقمي مع الصيدلية دي&rdquo; لصيدلية بعينها.</li>
              <li>الإشعارات (Push / Telegram / WhatsApp) خالية تماماً من اسم الدواء أو هوية المريض.</li>
              <li>لا ترى أي صيدلية الصيدليات الأخرى ولا عدد المستلمين ولا عروض غيرها.</li>
              <li>تنتهي صلاحية الطلب بعد 60 دقيقة، وتُراجع استضافة البيانات داخل أو خارج مصر مع مستشار قانوني قبل الإطلاق التجاري.</li>
            </ul>
          </div>
        </div>

        {me?.authenticated && (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-5">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-teal-700" />
              <span className="text-xs font-bold text-slate-700">
                حالة الموافقة الحالية: {me.hasConsent ? "مفعّلة" : "غير مفعّلة / مسحوبة"}
              </span>
              <button
                type="button"
                onClick={() => toggleConsent(!me.hasConsent)}
                className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-teal-800 hover:bg-slate-50"
              >
                {me.hasConsent ? "سحب الموافقة" : "منح الموافقة"}
              </button>
            </div>

            <button
              type="button"
              onClick={deleteAccount}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-rose-700 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-rose-800"
            >
              <Trash2 className="h-4 w-4" />
              <span>حذف حسابي وجميع بياناتي نهائياً</span>
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
