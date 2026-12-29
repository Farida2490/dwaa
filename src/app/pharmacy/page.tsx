"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  BellRing,
  CheckCircle2,
  Clock,
  Coffee,
  MessageSquare,
  PauseCircle,
  Phone,
  PlayCircle,
  Send,
  ShieldAlert,
  Smartphone,
  Store,
  XCircle,
} from "lucide-react";

interface InboxItem {
  recipientId: string;
  state: string;
  requestId: string;
  note: string | null;
  requestStatus: string;
  expiresAt: string;
  createdAt: string;
  sharedPatientPhone: string | null;
  sharedPatientName: string | null;
  items: Array<{ id: string; rawText: string; qty: number }>;
  messages: Array<{
    id: string;
    senderRole: string;
    kind: string;
    body: string;
    createdAt: string;
  }>;
}

interface PharmacyData {
  hasMerchant: boolean;
  merchant: {
    id: string;
    nameAr: string;
    addressAr: string;
    phone: string;
    status: "pending" | "verified" | "suspended";
    acceptingRequests: boolean;
    busyUntil: string | null;
  } | null;
  documents: Array<{ id: string; kind: string; licenseNo: string | null; reviewedAt: string | null }>;
  channels: Array<{ channel: string; address: string }>;
  inbox: InboxItem[];
}

function playNotificationChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(660, ctx.currentTime + 0.25);
    gain.gain.setValueAtTime(0.18, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // ignore audio block
  }
}

export default function PharmacyDashboardPage() {
  const [authRequired, setAuthRequired] = useState(false);
  const [data, setData] = useState<PharmacyData | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Onboarding form
  const [onbName, setOnbName] = useState("");
  const [onbAddr, setOnbAddr] = useState("");
  const [onbPhone, setOnbPhone] = useState("");
  const [onbLicense, setOnbLicense] = useState("");
  const [onbSyndicate, setOnbSyndicate] = useState("");
  const [onb24h, setOnb24h] = useState(false);

  // Reply state per recipient -> itemId
  const [replyChoices, setReplyChoices] = useState<
    Record<string, Record<string, { availability: "yes" | "no" | "alternative"; altText?: string; qty?: number }>>
  >({});
  const [replyNotes, setReplyNotes] = useState<Record<string, string>>({});
  const [chatDrafts, setChatDrafts] = useState<Record<string, string>>({});
  const [telegramChatId, setTelegramChatId] = useState("");

  const prevPendingRef = useRef<number>(0);

  const loadInbox = useCallback(async () => {
    try {
      const res = await fetch("/api/merchant/requests", { cache: "no-store" });
      if (res.status === 401) {
        setAuthRequired(true);
        return;
      }
      const json = await res.json();
      if (json.ok) {
        setAuthRequired(false);
        setData(json);
        const pendingCount = (json.inbox ?? []).filter((r: InboxItem) => r.state === "pending").length;
        if (pendingCount > prevPendingRef.current) {
          playNotificationChime();
        }
        prevPendingRef.current = pendingCount;
      }
    } catch {
      // keep existing state
    }
  }, []);

  useEffect(() => {
    loadInbox();
    const timer = setInterval(loadInbox, 5000);
    return () => clearInterval(timer);
  }, [loadInbox]);

  const submitOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    const res = await fetch("/api/merchant/onboarding", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nameAr: onbName,
        addressAr: onbAddr,
        phone: onbPhone,
        licenseNo: onbLicense,
        syndicateCardNo: onbSyndicate,
        is24h: onb24h,
      }),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      setErr(json.message || "تعذر التسجيل");
      return;
    }
    setMsg(json.message);
    await loadInbox();
  };

  const markSeen = async (recipientId: string) => {
    await fetch(`/api/recipients/${recipientId}/seen`, { method: "POST" });
    await loadInbox();
  };

  const sendReply = async (item: InboxItem) => {
    setErr(null);
    const choices = replyChoices[item.recipientId] ?? {};
    const payloadItems = item.items.map((ri) => ({
      requestItemId: ri.id,
      availability: choices[ri.id]?.availability ?? "yes",
      availableQty: choices[ri.id]?.qty ?? ri.qty,
      altText: choices[ri.id]?.altText ?? "",
    }));

    const res = await fetch(`/api/recipients/${item.recipientId}/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: payloadItems,
        note: replyNotes[item.recipientId] ?? "",
        clientUuid: crypto.randomUUID(),
      }),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      setErr(json.message || "تعذر إرسال الرد");
      return;
    }
    setMsg("تم إرسال ردك الخاص للمريض بنجاح.");
    await loadInbox();
  };

  const sendChatMessage = async (recipientId: string) => {
    const text = (chatDrafts[recipientId] ?? "").trim();
    if (!text) return;
    const res = await fetch(`/api/recipients/${recipientId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: text, clientUuid: crypto.randomUUID() }),
    });
    if (res.ok) {
      setChatDrafts((prev) => ({ ...prev, [recipientId]: "" }));
      await loadInbox();
    }
  };

  const toggleStatus = async (action: "toggle_accepting" | "busy_30m" | "clear_busy", acceptingRequests?: boolean) => {
    await fetch("/api/merchant/status", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, acceptingRequests }),
    });
    await loadInbox();
  };

  const testNotification = async () => {
    playNotificationChime();
    if ("Notification" in window && Notification.permission === "default") {
      await Notification.requestPermission();
    }
    const res = await fetch("/api/merchant/channels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "test_notification" }),
    });
    const json = await res.json();
    setMsg(json.message || "تم تشغيل تنبيه تجريبي");
  };

  const saveTelegram = async () => {
    setErr(null);
    const res = await fetch("/api/merchant/channels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save_telegram", chatId: telegramChatId }),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      setErr(json.message);
      return;
    }
    setMsg(json.message);
    await loadInbox();
  };

  if (authRequired) {
    return (
      <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center">
        <Store className="mx-auto h-10 w-10 text-teal-700" />
        <h1 className="mt-3 text-xl font-extrabold">لوحة الصيدلية</h1>
        <p className="mt-1 text-sm text-slate-600">
          سجّل دخولك بحساب الصيدلية أو أنشئ حساباً لتسجيل صيدليتك في محرم بك.
        </p>
        <Link
          href="/pharmacy/register"
          className="btn-touch mt-4 inline-flex items-center justify-center rounded-2xl bg-teal-700 px-6 py-3 text-sm font-extrabold text-white"
        >
          تسجيل صيدلية جديدة
        </Link>
        <Link href="/auth" className="mt-3 block text-xs font-bold text-teal-700 underline">
          صيدليتك مسجلة؟ سجّل دخول
        </Link>
      </div>
    );
  }

  if (!data) {
    return <div className="rounded-3xl bg-white p-8 text-center text-sm font-bold text-slate-500">جاري تحميل لوحة الصيدلية...</div>;
  }

  if (!data.hasMerchant || !data.merchant) {
    return (
      <div className="mx-auto max-w-2xl rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-xl font-extrabold text-slate-900">تسجيل صيدلية جديدة في محرم بك</h1>
        <p className="mt-1 text-sm text-slate-600">
          وفقاً لضوابط الأمان والقانون المصري، لا يتم تفعيل الصيدلية برفع المستندات وحدها — يلزم مكالمة على الهاتف المعلن وزيارة ميدانية من الإدارة.
        </p>

        {err && <div className="mt-4 rounded-2xl bg-rose-50 p-3 text-sm font-bold text-rose-800">{err}</div>}

        <form onSubmit={submitOnboarding} className="mt-5 space-y-3">
          <input
            required
            value={onbName}
            onChange={(e) => setOnbName(e.target.value)}
            placeholder="اسم الصيدلية (مثال: صيدلية السلام — محرم بك)"
            className="btn-touch w-full rounded-2xl border border-slate-200 px-4 py-2.5 text-sm"
          />
          <input
            required
            value={onbAddr}
            onChange={(e) => setOnbAddr(e.target.value)}
            placeholder="العنوان بالتفصيل في محرم بك"
            className="btn-touch w-full rounded-2xl border border-slate-200 px-4 py-2.5 text-sm"
          />
          <input
            required
            value={onbPhone}
            onChange={(e) => setOnbPhone(e.target.value)}
            placeholder="رقم التليفون المعلن للصيدلية"
            className="btn-touch w-full rounded-2xl border border-slate-200 px-4 py-2.5 text-sm"
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              required
              value={onbLicense}
              onChange={(e) => setOnbLicense(e.target.value)}
              placeholder="رقم رخصة الصيدلية"
              className="btn-touch w-full rounded-2xl border border-slate-200 px-4 py-2.5 text-sm"
            />
            <input
              required
              value={onbSyndicate}
              onChange={(e) => setOnbSyndicate(e.target.value)}
              placeholder="رقم كارنيه النقابة للمدير المسؤول"
              className="btn-touch w-full rounded-2xl border border-slate-200 px-4 py-2.5 text-sm"
            />
          </div>
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <input type="checkbox" checked={onb24h} onChange={(e) => setOnb24h(e.target.checked)} />
            <span>الصيدلية تعمل 24 ساعة</span>
          </label>
          <button
            type="submit"
            className="btn-touch w-full rounded-2xl bg-teal-700 px-6 py-3 text-sm font-extrabold text-white hover:bg-teal-800"
          >
            إرسال طلب التوثيق
          </button>
        </form>
      </div>
    );
  }

  const m = data.merchant;
  const isBusy = Boolean(m.busyUntil && new Date(m.busyUntil).getTime() > Date.now());
  const tgConnected = data.channels.find((c) => c.channel === "telegram");

  return (
    <div className="space-y-6">
      {/* Merchant Header & Quick Controls */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-extrabold text-slate-900">{m.nameAr}</h1>
              <span
                className={`rounded-full px-3 py-1 text-xs font-bold ${
                  m.status === "verified"
                    ? "bg-emerald-100 text-emerald-900"
                    : m.status === "suspended"
                    ? "bg-rose-100 text-rose-900"
                    : "bg-amber-100 text-amber-900"
                }`}
              >
                {m.status === "verified"
                  ? "موثقة ومفعّلة"
                  : m.status === "suspended"
                  ? "موقوفة من الإدارة"
                  : "قيد التوثيق (لا تستقبل طلبات بعد)"}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500">{m.addressAr} • {m.phone}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => toggleStatus("toggle_accepting", !m.acceptingRequests)}
              className={`btn-touch inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-extrabold ${
                m.acceptingRequests
                  ? "bg-emerald-700 text-white"
                  : "bg-slate-200 text-slate-800"
              }`}
            >
              {m.acceptingRequests ? <PlayCircle className="h-4 w-4" /> : <PauseCircle className="h-4 w-4" />}
              <span>{m.acceptingRequests ? "مفتوح لاستقبال الطلبات" : "متوقف مؤقتاً"}</span>
            </button>

            <button
              type="button"
              onClick={() => toggleStatus(isBusy ? "clear_busy" : "busy_30m")}
              className={`btn-touch inline-flex items-center gap-1.5 rounded-2xl border px-4 py-2 text-xs font-extrabold ${
                isBusy
                  ? "border-amber-400 bg-amber-100 text-amber-950"
                  : "border-slate-200 bg-slate-50 text-slate-800 hover:bg-amber-50"
              }`}
            >
              <Coffee className="h-4 w-4" />
              <span>{isBusy ? "إلغاء وضع مشغول" : "مشغول دلوقتي (30 د)"}</span>
            </button>

            <button
              type="button"
              onClick={testNotification}
              className="btn-touch inline-flex items-center gap-1.5 rounded-2xl border border-teal-300 bg-teal-50 px-4 py-2 text-xs font-extrabold text-teal-900 hover:bg-teal-100"
            >
              <BellRing className="h-4 w-4" />
              <span>جرّب الإشعار</span>
            </button>
          </div>
        </div>

        {m.status !== "verified" && (
          <div className="mt-4 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-bold text-amber-950">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            <div>
              <p>الصيدلية غير مفعّلة لاستقبال الطلبات حتى تكتمل خطوات التوثيق الأربع في الإدارة:</p>
              <p className="mt-1 font-medium">
                رخصة الصيدلية + كارنيه النقابة + مكالمة تأكيد على الرقم المعلن + زيارة ميدانية.
              </p>
            </div>
          </div>
        )}

        {msg && <div className="mt-3 rounded-2xl bg-emerald-50 p-3 text-xs font-bold text-emerald-900">{msg}</div>}
        {err && <div className="mt-3 rounded-2xl bg-rose-50 p-3 text-xs font-bold text-rose-900">{err}</div>}

        {/* Telegram & Android Battery Onboarding */}
        <div className="mt-4 grid gap-3 border-t border-slate-100 pt-4 md:grid-cols-2">
          <div className="rounded-2xl bg-slate-50 p-3">
            <p className="text-xs font-extrabold text-slate-800">
              قناة الإيقاظ الأساسية (Telegram Bot مجاني)
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {tgConnected
                ? `متصل حالياً: ${tgConnected.address}`
                : "اربط Chat ID تليجرام لضمان الإيقاظ على هواتف Xiaomi وOppo عند قتل خلفية المتصفح."}
            </p>
            <div className="mt-2 flex gap-2">
              <input
                type="text"
                value={telegramChatId}
                onChange={(e) => setTelegramChatId(e.target.value)}
                placeholder="أدخل Telegram Chat ID"
                className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={saveTelegram}
                className="rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-bold text-white"
              >
                حفظ
              </button>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-2xl bg-sky-50 p-3 text-xs text-sky-950">
            <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-sky-700" />
            <div>
              <p className="font-extrabold">إعدادات الموبايل (Xiaomi / Oppo / Realme):</p>
              <p className="mt-0.5 text-[11px] leading-relaxed">
                ثبّت المنصة كـ PWA على الشاشة الرئيسية، فعّل الإشعارات، واستثنِ المتصفح من &ldquo;توفير البطارية / Battery Saver&rdquo; + فعّل Autostart.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Isolated Pharmacy Requests Inbox */}
      <section className="space-y-4">
        <h2 className="text-lg font-extrabold text-slate-900">
          الطلبات الواردة لصيدليتك ({data.inbox.length})
        </h2>

        {data.inbox.length === 0 && (
          <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm font-bold text-slate-500">
            لا توجد طلبات واردة حالياً. الطلبات الجديدة تظهر هنا فوراً في الأعلى.
          </div>
        )}

        {data.inbox.map((item) => {
          const isClosed =
            item.state === "closed" || ["fulfilled", "cancelled", "expired"].includes(item.requestStatus);
          const choices = replyChoices[item.recipientId] ?? {};

          return (
            <div
              key={item.recipientId}
              className={`rounded-3xl border bg-white p-5 shadow-sm ${
                item.state === "pending" ? "border-amber-400 ring-2 ring-amber-100" : "border-slate-200"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                        item.state === "pending"
                          ? "bg-amber-100 text-amber-900"
                          : item.state === "replied"
                          ? "bg-emerald-100 text-emerald-900"
                          : item.state === "closed"
                          ? "bg-slate-200 text-slate-700"
                          : "bg-sky-100 text-sky-900"
                      }`}
                    >
                      {item.state === "pending"
                        ? "طلب جديد"
                        : item.state === "seen"
                        ? "تمت المشاهدة"
                        : item.state === "replied"
                        ? "تم الرد"
                        : "مغلق"}
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                      <Clock className="h-3.5 w-3.5" />
                      {new Date(item.createdAt).toLocaleTimeString("ar-EG", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                  {item.note && <p className="mt-2 text-xs font-semibold text-slate-600">ملاحظة المريض: {item.note}</p>}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {item.state === "pending" && !isClosed && (
                    <button
                      type="button"
                      onClick={() => markSeen(item.recipientId)}
                      className="rounded-xl border border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-900"
                    >
                      تأكيد المشاهدة (إيقاف التصعيد)
                    </button>
                  )}
                  {item.sharedPatientPhone ? (
                    <a
                      href={`tel:${item.sharedPatientPhone}`}
                      className="inline-flex items-center gap-1 rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white"
                    >
                      <Phone className="h-3.5 w-3.5" />
                      <span>{item.sharedPatientName}: {item.sharedPatientPhone}</span>
                    </a>
                  ) : (
                    <span className="rounded-xl bg-slate-100 px-3 py-1.5 text-[11px] font-semibold text-slate-600">
                      هوية المريض محجوبة للخصوصية
                    </span>
                  )}
                </div>
              </div>

              {/* 2-Tap Per-Item Quick Availability Reply */}
              {!isClosed && item.state !== "replied" && (
                <div className="mt-4 space-y-3">
                  {item.items.map((ri) => {
                    const current = choices[ri.id]?.availability ?? "yes";
                    return (
                      <div key={ri.id} className="rounded-2xl bg-slate-50 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-extrabold text-slate-900">
                            {ri.rawText} (المطلوب: {ri.qty})
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {(
                              [
                                { k: "yes", label: "متوفر ✅", active: "bg-emerald-700 text-white" },
                                { k: "no", label: "مش متوفر ❌", active: "bg-rose-700 text-white" },
                                { k: "alternative", label: "فيه بديل 🔄", active: "bg-amber-600 text-white" },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.k}
                                type="button"
                                onClick={() =>
                                  setReplyChoices((prev) => ({
                                    ...prev,
                                    [item.recipientId]: {
                                      ...(prev[item.recipientId] ?? {}),
                                      [ri.id]: {
                                        ...(prev[item.recipientId]?.[ri.id] ?? {}),
                                        availability: opt.k,
                                      },
                                    },
                                  }))
                                }
                                className={`btn-touch rounded-xl px-3 py-2 text-xs font-bold transition ${
                                  current === opt.k
                                    ? opt.active
                                    : "border border-slate-200 bg-white text-slate-700"
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {current === "alternative" && (
                          <input
                            type="text"
                            value={choices[ri.id]?.altText ?? ""}
                            onChange={(e) =>
                              setReplyChoices((prev) => ({
                                ...prev,
                                [item.recipientId]: {
                                  ...(prev[item.recipientId] ?? {}),
                                  [ri.id]: {
                                    ...(prev[item.recipientId]?.[ri.id] ?? { availability: "alternative" }),
                                    altText: e.target.value,
                                  },
                                },
                              }))
                            }
                            placeholder="اكتب اسم البديل المقترح من الصيدلي..."
                            className="mt-2 w-full rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs"
                          />
                        )}
                      </div>
                    );
                  })}

                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={replyNotes[item.recipientId] ?? ""}
                      onChange={(e) =>
                        setReplyNotes((prev) => ({ ...prev, [item.recipientId]: e.target.value }))
                      }
                      placeholder="ملاحظة سريعة (اختياري — ممنوع كتابة أسعار أو تشخيص)"
                      className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => sendReply(item)}
                      className="btn-touch inline-flex items-center gap-1.5 rounded-2xl bg-teal-700 px-5 py-2.5 text-sm font-extrabold text-white hover:bg-teal-800"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>إرسال الرد الآن</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Messages History */}
              {item.messages.length > 0 && (
                <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
                  {item.messages.map((msgRow) => (
                    <div
                      key={msgRow.id}
                      className={`rounded-2xl p-3 text-xs ${
                        msgRow.senderRole === "merchant"
                          ? "mr-6 bg-teal-700 text-white"
                          : msgRow.senderRole === "system"
                          ? "bg-slate-100 text-center font-bold text-slate-600"
                          : "ml-6 border border-slate-200 bg-slate-50 text-slate-900"
                      }`}
                    >
                      <p className="whitespace-pre-line font-semibold">{msgRow.body}</p>
                    </div>
                  ))}
                </div>
              )}

              {/* Private Chat Box once replied & not closed */}
              {!isClosed && item.state === "replied" && (
                <div className="mt-3 flex gap-2">
                  <input
                    type="text"
                    value={chatDrafts[item.recipientId] ?? ""}
                    onChange={(e) =>
                      setChatDrafts((prev) => ({ ...prev, [item.recipientId]: e.target.value }))
                    }
                    placeholder="رسالة خاصة للمريض..."
                    className="btn-touch flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => sendChatMessage(item.recipientId)}
                    className="btn-touch inline-flex items-center gap-1 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>إرسال</span>
                  </button>
                </div>
              )}

              {isClosed && (
                <div className="mt-3 flex items-center gap-1.5 text-xs font-bold text-slate-500">
                  <XCircle className="h-4 w-4" />
                  <span>الطلب اتقفل</span>
                </div>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}
