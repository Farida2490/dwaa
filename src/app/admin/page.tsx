"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  Ban,
  CheckCircle2,
  KeyRound,
  Lock,
  MessageCircle,
  PhoneCall,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";

interface AdminOverview {
  metrics: {
    totalRequests: number;
    responseRatePct: number;
    foundRatePct: number;
    avgFirstResponseMin: number;
    escalationCount: number;
    weeklyActivePharmacies: number;
  };
  merchants: Array<{
    id: string;
    nameAr: string;
    addressAr: string;
    phone: string;
    status: string;
    acceptingRequests: boolean;
    inactiveOver24h: boolean;
    checklist: {
      hasLicense: boolean;
      hasSyndicate: boolean;
      hasPhoneCheck: boolean;
      hasFieldVisit: boolean;
    };
  }>;
  jobs: Array<{
    id: string;
    recipientId: string;
    recipientState: string;
    channel: string;
    step: number;
    status: string;
    attempts: number;
    maxAttempts: number;
    merchantName: string;
    merchantPhone: string;
    waManualUrl: string | null;
  }>;
  recentAttempts: Array<{
    id: string;
    channel: string;
    attemptNo: number;
    status: string;
    errorCode: string | null;
    at: string;
  }>;
  products: Array<{
    id: string;
    tradeNameAr: string;
    tradeNameEn: string;
    isBlocked: boolean;
  }>;
  flags: Array<{
    key: string;
    enabled: boolean;
    description: string;
  }>;
  auditLogs: Array<{
    id: string;
    action: string;
    entity: string;
    entityId: string;
    at: string;
  }>;
}

export default function AdminDashboardPage() {
  const [status, setStatus] = useState<"loading" | "login_needed" | "totp_needed" | "ready">("loading");
  const [totpCode, setTotpCode] = useState("");
  const [setupUri, setSetupUri] = useState<string | null>(null);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [newBlockedName, setNewBlockedName] = useState("");

  const loadOverview = useCallback(async () => {
    setErr(null);
    const res = await fetch("/api/admin/overview", { cache: "no-store" });
    if (res.status === 401) {
      setStatus("login_needed");
      return;
    }
    if (res.status === 403) {
      const meRes = await fetch("/api/auth/me", { cache: "no-store" });
      const me = await meRes.json();
      if (!me.authenticated || me.user?.role !== "admin") {
        setStatus("login_needed");
        return;
      }
      const totpRes = await fetch("/api/admin/totp", { cache: "no-store" });
      const totpJson = await totpRes.json();
      setSetupUri(totpJson.setupUri ?? null);
      setStatus("totp_needed");
      return;
    }
    const json = await res.json();
    if (json.ok) {
      setOverview(json);
      setStatus("ready");
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const verifyTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const res = await fetch("/api/admin/totp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: totpCode }),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      setErr(json.message || "رمز غير صحيح");
      return;
    }
    setTotpCode("");
    await loadOverview();
  };

  const merchantAction = async (
    merchantId: string,
    action: "add_check" | "verify" | "suspend",
    kind?: "phone_call_check" | "field_visit_check"
  ) => {
    setErr(null);
    setMsg(null);
    const res = await fetch(`/api/admin/merchants/${merchantId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, kind }),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      setErr(json.message);
      return;
    }
    setMsg("تم تحديث حالة الصيدلية وتسجيل العملية في audit_log.");
    await loadOverview();
  };

  const runQueueWorker = async () => {
    setMsg(null);
    const res = await fetch("/api/notifications/worker", { method: "POST" });
    const json = await res.json();
    if (json.ok) {
      const s = json.summary;
      setMsg(
        `تم تشغيل طابور الإشعارات: سحب ${s.claimed} | تسليم ${s.delivered} | إرسال ${s.sent} | إعادة جدولة ${s.retried} | منتهي ${s.expired}`
      );
      await loadOverview();
    }
  };

  const addBlockedProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBlockedName.trim()) return;
    const res = await fetch("/api/admin/products", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "add_blocked", tradeNameAr: newBlockedName }),
    });
    if (res.ok) {
      setNewBlockedName("");
      await loadOverview();
    }
  };

  if (status === "loading") {
    return <div className="rounded-3xl bg-white p-8 text-center text-sm font-bold text-slate-500">جاري التحقق من صلاحيات الإدارة...</div>;
  }

  if (status === "login_needed") {
    return (
      <div className="mx-auto max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center">
        <Lock className="mx-auto h-10 w-10 text-teal-700" />
        <h1 className="mt-3 text-xl font-extrabold">لوحة الإدارة والامتثال</h1>
        <p className="mt-1 text-sm text-slate-600">
          هذه اللوحة محمية بصلاحية المشرف والتحقق الثنائي الإلزامي (TOTP).
        </p>
        <Link
          href="/"
          className="btn-touch mt-4 inline-flex items-center justify-center rounded-2xl bg-teal-700 px-6 py-3 text-sm font-extrabold text-white"
        >
          الرجوع للرئيسية
        </Link>
      </div>
    );
  }

  if (status === "totp_needed") {
    return (
      <div className="mx-auto max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-2 text-teal-800">
          <KeyRound className="h-6 w-6" />
          <h1 className="text-lg font-extrabold">التحقق الثنائي الإلزامي للمشرف (TOTP)</h1>
        </div>
        <p className="mt-2 text-xs text-slate-600">
          أدخل الرمز المكون من 6 أرقام من تطبيق المصادقة (Google Authenticator / Authy).
        </p>
        {setupUri && (
          <div className="mt-3 rounded-2xl bg-slate-50 p-3 text-[11px] text-slate-700 break-all">
            <p className="font-bold">مفتاح إعداد تطبيق المصادقة (لبيئة البايلوت):</p>
            <code className="mt-1 block text-teal-800">{setupUri}</code>
          </div>
        )}
        {err && <div className="mt-3 rounded-xl bg-rose-50 p-2.5 text-xs font-bold text-rose-800">{err}</div>}
        <form onSubmit={verifyTotp} className="mt-4 space-y-3">
          <input
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={totpCode}
            onChange={(e) => setTotpCode(e.target.value)}
            placeholder="000000"
            className="btn-touch w-full rounded-2xl border border-slate-300 px-4 py-3 text-center text-lg font-extrabold tracking-widest"
          />
          <button
            type="submit"
            className="btn-touch w-full rounded-2xl bg-teal-700 px-4 py-3 text-sm font-extrabold text-white"
          >
            تأكيد الدخول للوحة الإدارة
          </button>
        </form>
      </div>
    );
  }

  if (!overview) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">لوحة الإدارة والموثوقية والامتثال</h1>
          <p className="text-xs text-slate-500">محمي بـ TOTP • كل إجراء يُسجل تلقائياً في audit_log</p>
        </div>
        <button
          type="button"
          onClick={runQueueWorker}
          className="btn-touch inline-flex items-center gap-2 rounded-2xl bg-teal-700 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-teal-800"
        >
          <RefreshCw className="h-4 w-4" />
          <span>تشغيل طابور الإشعارات والتصعيد الآن</span>
        </button>
      </div>

      {msg && <div className="rounded-2xl bg-emerald-50 p-3 text-xs font-bold text-emerald-900">{msg}</div>}
      {err && <div className="rounded-2xl bg-rose-50 p-3 text-xs font-bold text-rose-900">{err}</div>}

      {/* MVP Metrics */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "إجمالي الطلبات", val: overview.metrics.totalRequests },
          { label: "متوسط أول رد (د)", val: overview.metrics.avgFirstResponseMin },
          { label: "نسبة الرد %", val: `${overview.metrics.responseRatePct}%` },
          { label: "نسبة لقيت الدوا %", val: `${overview.metrics.foundRatePct}%` },
          { label: "حالات التصعيد", val: overview.metrics.escalationCount },
          { label: "صيدليات نشطة أسبوعياً", val: overview.metrics.weeklyActivePharmacies },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-2xl border border-slate-200 bg-white p-4 text-center shadow-xs">
            <span className="block text-2xl font-extrabold text-teal-800">{kpi.val}</span>
            <span className="mt-1 block text-[11px] font-bold text-slate-500">{kpi.label}</span>
          </div>
        ))}
      </section>

      {/* Pharmacy Verification & Instant Suspend */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
          <ShieldCheck className="h-5 w-5 text-teal-700" />
          <span>توثيق الصيدليات (4 خطوات إلزامية) وإيقاف الطوارئ</span>
        </h2>
        <div className="mt-4 space-y-3">
          {overview.merchants.map((m) => (
            <div key={m.id} className="rounded-2xl border border-slate-200 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-extrabold text-slate-900">{m.nameAr}</span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        m.status === "verified"
                          ? "bg-emerald-100 text-emerald-900"
                          : m.status === "suspended"
                          ? "bg-rose-100 text-rose-900"
                          : "bg-amber-100 text-amber-900"
                      }`}
                    >
                      {m.status}
                    </span>
                    {m.inactiveOver24h && (
                      <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-bold text-rose-800">
                        تنبيه: لم تفتح منذ +24 ساعة
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-500">{m.addressAr} • {m.phone}</p>
                  <div className="mt-2 flex flex-wrap gap-2 text-[11px] font-bold">
                    <span className={m.checklist.hasLicense ? "text-emerald-700" : "text-slate-400"}>
                      {m.checklist.hasLicense ? "✓" : "○"} رخصة الصيدلية
                    </span>
                    <span className={m.checklist.hasSyndicate ? "text-emerald-700" : "text-slate-400"}>
                      {m.checklist.hasSyndicate ? "✓" : "○"} كارنيه النقابة
                    </span>
                    <span className={m.checklist.hasPhoneCheck ? "text-emerald-700" : "text-slate-400"}>
                      {m.checklist.hasPhoneCheck ? "✓" : "○"} مكالمة التأكيد
                    </span>
                    <span className={m.checklist.hasFieldVisit ? "text-emerald-700" : "text-slate-400"}>
                      {m.checklist.hasFieldVisit ? "✓" : "○"} الزيارة الميدانية
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {!m.checklist.hasPhoneCheck && (
                    <button
                      type="button"
                      onClick={() => merchantAction(m.id, "add_check", "phone_call_check")}
                      className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold hover:bg-slate-50"
                    >
                      تسجيل مكالمة التأكيد
                    </button>
                  )}
                  {!m.checklist.hasFieldVisit && (
                    <button
                      type="button"
                      onClick={() => merchantAction(m.id, "add_check", "field_visit_check")}
                      className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold hover:bg-slate-50"
                    >
                      تسجيل زيارة ميدانية
                    </button>
                  )}
                  {m.status !== "verified" && (
                    <button
                      type="button"
                      onClick={() => merchantAction(m.id, "verify")}
                      className="inline-flex items-center gap-1 rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>تفعيل الصيدلية</span>
                    </button>
                  )}
                  {m.status !== "suspended" && (
                    <button
                      type="button"
                      onClick={() => merchantAction(m.id, "suspend")}
                      className="inline-flex items-center gap-1 rounded-xl bg-rose-700 px-3 py-1.5 text-xs font-bold text-white"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      <span>إيقاف فوري</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Notification Escalation Ladder & Reliability Queue */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
          <Activity className="h-5 w-5 text-teal-700" />
          <span>طابور الإشعارات والتصعيد (0د / 3د wa.me / 7د اتصال)</span>
        </h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2">الصيدلية</th>
                <th className="py-2">القناة</th>
                <th className="py-2">الخطوة</th>
                <th className="py-2">الحالة</th>
                <th className="py-2">المحاولات</th>
                <th className="py-2">إجراء البايلوت</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {overview.jobs.map((j) => (
                <tr key={j.id}>
                  <td className="py-2.5 font-bold">{j.merchantName}</td>
                  <td className="py-2.5">{j.channel}</td>
                  <td className="py-2.5">{j.step} د</td>
                  <td className="py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 font-bold ${
                        j.status === "acknowledged" || j.status === "delivered"
                          ? "bg-emerald-100 text-emerald-900"
                          : j.status === "permanently_failed"
                          ? "bg-rose-100 text-rose-900"
                          : j.status === "expired"
                          ? "bg-slate-100 text-slate-500"
                          : "bg-amber-100 text-amber-900"
                      }`}
                    >
                      {j.status}
                    </span>
                  </td>
                  <td className="py-2.5">{j.attempts}/{j.maxAttempts}</td>
                  <td className="py-2.5">
                    {j.waManualUrl && j.recipientState === "pending" && (
                      <a
                        href={j.waManualUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 font-bold text-white"
                      >
                        <MessageCircle className="h-3 w-3" />
                        <span>فتح wa.me</span>
                      </a>
                    )}
                    {j.channel === "admin_phone_escalation" && j.recipientState === "pending" && (
                      <a
                        href={`tel:${j.merchantPhone}`}
                        className="inline-flex items-center gap-1 rounded-lg bg-rose-700 px-2.5 py-1 font-bold text-white"
                      >
                        <PhoneCall className="h-3 w-3" />
                        <span>اتصال: {j.merchantPhone}</span>
                      </a>
                    )}
                  </td>
                </tr>
              ))}
              {overview.jobs.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-400">
                    لا توجد مهام إشعارات بعد
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Controlled Substances Blocklist & Legal Feature Flags */}
      <div className="grid gap-6 md:grid-cols-2">
        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <AlertTriangle className="h-5 w-5 text-rose-700" />
            <span>قائمة حظر أدوية الجدول والمخدرات</span>
          </h2>
          <form onSubmit={addBlockedProduct} className="mt-3 flex gap-2">
            <input
              type="text"
              value={newBlockedName}
              onChange={(e) => setNewBlockedName(e.target.value)}
              placeholder="إضافة صنف جدول لقائمة الحظر..."
              className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
            <button type="submit" className="rounded-xl bg-rose-700 px-4 py-2 text-xs font-bold text-white">
              حظر
            </button>
          </form>
          <div className="mt-3 max-h-56 space-y-1.5 overflow-y-auto">
            {overview.products
              .filter((p) => p.isBlocked)
              .map((p) => (
                <div key={p.id} className="flex items-center justify-between rounded-xl bg-rose-50 px-3 py-2 text-xs">
                  <span className="font-bold text-rose-950">{p.tradeNameAr} ({p.tradeNameEn})</span>
                  <span className="font-bold text-rose-700">محظور</span>
                </div>
              ))}
          </div>
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-extrabold text-slate-900">أقفال الإعدادات القانونية (Feature Flags)</h2>
          <div className="mt-3 space-y-2">
            {overview.flags.map((f) => (
              <div key={f.key} className="flex items-center justify-between rounded-xl bg-slate-50 p-3 text-xs">
                <div>
                  <span className="block font-extrabold text-slate-900">{f.key}</span>
                  <span className="text-[11px] text-slate-500">{f.description}</span>
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 font-bold ${
                    f.enabled ? "bg-emerald-100 text-emerald-900" : "bg-slate-200 text-slate-700"
                  }`}
                >
                  {f.enabled ? "مفتوح" : "مقفول"}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Audit Log */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-extrabold text-slate-900">سجل التدقيق الأمني (Audit Log — خالٍ من البيانات الطبية)</h2>
        <div className="mt-3 max-h-52 space-y-1.5 overflow-y-auto text-xs">
          {overview.auditLogs.map((l) => (
            <div key={l.id} className="flex flex-wrap items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
              <span className="font-bold text-slate-800">{l.action} • {l.entity}</span>
              <span className="text-slate-500">{new Date(l.at).toLocaleString("ar-EG")}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
