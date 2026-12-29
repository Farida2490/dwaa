"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Flag,
  MapPin,
  MessageSquare,
  Phone,
  Send,
  Share2,
  XCircle,
} from "lucide-react";

interface ThreadMessage {
  id: string;
  senderRole: string;
  kind: string;
  body: string;
  createdAt: string;
  replyItems?: Array<{
    id: string;
    availability: string;
    availableQty: number | null;
    altText: string | null;
  }>;
}

interface Thread {
  recipientId: string;
  state: string;
  seenAt: string | null;
  repliedAt: string | null;
  phoneSharedAt: string | null;
  merchantName: string;
  merchantAddress: string | null;
  merchantPhone: string | null;
  messages: ThreadMessage[];
}

interface RequestDetailData {
  request: {
    id: string;
    status: string;
    note: string | null;
    outcomeFound: boolean | null;
    expiresAt: string;
    createdAt: string;
  };
  items: Array<{ id: string; rawText: string; qty: number }>;
  threads: Thread[];
}

export default function RequestDetailPage() {
  const params = useParams<{ id: string }>();
  const requestId = params.id;
  const [data, setData] = useState<RequestDetailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chatDrafts, setChatDrafts] = useState<Record<string, string>>({});
  const [busyAction, setBusyAction] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/requests/${requestId}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.message || "تعذر تحميل الطلب");
        return;
      }
      setData(json);
      setError(null);
    } catch {
      setError("تعذر الاتصال بالخادم");
    }
  }, [requestId]);

  useEffect(() => {
    load();
    const interval = setInterval(load, 5000);
    return () => clearInterval(interval);
  }, [load]);

  const sendMessage = async (recipientId: string) => {
    const text = (chatDrafts[recipientId] ?? "").trim();
    if (!text) return;
    setBusyAction(true);
    try {
      const res = await fetch(`/api/recipients/${recipientId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: text, clientUuid: crypto.randomUUID() }),
      });
      if (res.ok) {
        setChatDrafts((prev) => ({ ...prev, [recipientId]: "" }));
        await load();
      }
    } finally {
      setBusyAction(false);
    }
  };

  const sharePhone = async (recipientId: string) => {
    setBusyAction(true);
    try {
      await fetch(`/api/recipients/${recipientId}/share-phone`, { method: "POST" });
      await load();
    } finally {
      setBusyAction(false);
    }
  };

  const closeRequest = async (action: "fulfill" | "cancel", fulfilledRecipientId?: string) => {
    setBusyAction(true);
    try {
      await fetch(`/api/requests/${requestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, fulfilledRecipientId }),
      });
      await load();
    } finally {
      setBusyAction(false);
    }
  };

  const submitOutcome = async (found: boolean) => {
    setBusyAction(true);
    try {
      await fetch(`/api/requests/${requestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "survey_outcome", outcomeFound: found }),
      });
      await load();
    } finally {
      setBusyAction(false);
    }
  };

  const reportThread = async (recipientId: string) => {
    const reason = window.prompt("اكتب سبب البلاغ (مثال: طلب سعر غير قانوني أو إزعاج):");
    if (!reason || reason.trim().length < 4) return;
    await fetch(`/api/recipients/${recipientId}/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    });
    window.alert("تم استلام بلاغك وسيتم مراجعته من الإدارة.");
  };

  if (error) {
    return (
      <div className="rounded-3xl border border-rose-200 bg-rose-50 p-6 text-center">
        <p className="font-bold text-rose-900">{error}</p>
        <Link href="/" className="mt-3 inline-block text-sm font-bold text-teal-700 underline">
          العودة للرئيسية
        </Link>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-3xl bg-white p-8 text-center text-sm font-bold text-slate-500">
        جاري تحميل تفاصيل الطلب والردود...
      </div>
    );
  }

  const { request, items, threads } = data;
  const isClosed = ["fulfilled", "cancelled", "expired"].includes(request.status);
  const minsRemaining = Math.max(
    0,
    Math.ceil((new Date(request.expiresAt).getTime() - Date.now()) / 60000)
  );
  const repliedThreads = threads.filter((t) => t.state === "replied" || t.messages.some((m) => m.senderRole === "merchant"));
  const waitingCount = threads.length - repliedThreads.length;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm font-bold text-teal-800 hover:underline"
        >
          <ArrowRight className="h-4 w-4" />
          <span>رجوع لطلباتي</span>
        </Link>
        {!isClosed && (
          <button
            type="button"
            disabled={busyAction}
            onClick={() => closeRequest("cancel")}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800 hover:bg-rose-100"
          >
            <XCircle className="h-4 w-4" />
            <span>إلغاء الطلب</span>
          </button>
        )}
      </div>

      {/* Request Summary Card */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-3 py-1 text-xs font-bold text-teal-800">
              {isClosed ? `حالة الطلب: ${request.status}` : `نشط — متبقي ${minsRemaining} دقيقة`}
            </span>
            <h1 className="mt-2 text-xl font-extrabold text-slate-900">
              {items.map((it) => `${it.rawText} (الكمية: ${it.qty})`).join(" • ")}
            </h1>
            {request.note && <p className="mt-1 text-sm text-slate-600">ملاحظة: {request.note}</p>}
          </div>
          <div className="flex items-center gap-2 rounded-2xl bg-slate-50 px-4 py-2 text-xs font-bold text-slate-700">
            <Clock className="h-4 w-4 text-teal-700" />
            <span>
              تم الإرسال لـ {threads.length} صيدلية • {repliedThreads.length} ردت • {waitingCount} في الانتظار
            </span>
          </div>
        </div>
      </section>

      {/* Post-expiry / closure "لقيت الدوا؟" survey */}
      {isClosed && request.outcomeFound === null && (
        <section className="rounded-3xl border border-amber-200 bg-amber-50 p-5">
          <h2 className="text-base font-extrabold text-amber-950">
            لقيت الدوا؟ (ملاحظتك بتساعدنا نحسن الخدمة في محرم بك)
          </h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => submitOutcome(true)}
              className="btn-touch rounded-2xl bg-teal-700 px-5 py-2.5 text-sm font-bold text-white"
            >
              أيوه، لقيته
            </button>
            <button
              type="button"
              onClick={() => submitOutcome(false)}
              className="btn-touch rounded-2xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-bold text-slate-800"
            >
              لأ، لسه ملقتوش
            </button>
          </div>
        </section>
      )}

      {/* Isolated Private Pharmacy Replies */}
      <section className="space-y-4">
        <h2 className="text-lg font-extrabold text-slate-900">
          ردود الصيدليات الخاصة ({repliedThreads.length})
        </h2>

        {repliedThreads.length === 0 && (
          <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-8 text-center">
            <MessageSquare className="mx-auto h-8 w-8 text-slate-400" />
            <p className="mt-2 font-bold text-slate-700">
              مستنيين رد الصيدليات الموثقة في محرم بك...
            </p>
            <p className="mt-1 text-xs text-slate-500">
              الصيدليات مش شايفة بياناتك الشخصية ولا شايفة بعض. أول ما صيدلية ترد هيظهرلك ردها هنا فوراً.
            </p>
          </div>
        )}

        {repliedThreads.map((th) => (
          <div
            key={th.recipientId}
            className="rounded-3xl border border-teal-200 bg-white p-5 shadow-sm"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-teal-900">{th.merchantName}</h3>
                {th.merchantAddress && (
                  <p className="mt-1 inline-flex items-center gap-1 text-xs text-slate-600">
                    <MapPin className="h-3.5 w-3.5 text-teal-700" />
                    <span>{th.merchantAddress}</span>
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {th.merchantPhone && (
                  <a
                    href={`tel:${th.merchantPhone}`}
                    className="inline-flex items-center gap-1 rounded-xl bg-slate-100 px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-200"
                  >
                    <Phone className="h-3.5 w-3.5 text-teal-700" />
                    <span>اتصال بالصيدلية</span>
                  </a>
                )}
                {!isClosed && !th.phoneSharedAt && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => sharePhone(th.recipientId)}
                    className="inline-flex items-center gap-1 rounded-xl border border-teal-300 bg-teal-50 px-3 py-2 text-xs font-bold text-teal-900 hover:bg-teal-100"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    <span>شارك رقمي مع الصيدلية دي</span>
                  </button>
                )}
                {th.phoneSharedAt && (
                  <span className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
                    تمت مشاركة رقمك مع هذه الصيدلية فقط
                  </span>
                )}
                {!isClosed && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => closeRequest("fulfill", th.recipientId)}
                    className="inline-flex items-center gap-1 rounded-xl bg-teal-700 px-3 py-2 text-xs font-bold text-white hover:bg-teal-800"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>لقيت الدوا هنا — اقفل الطلب</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => reportThread(th.recipientId)}
                  className="rounded-xl p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                  title="إبلاغ"
                >
                  <Flag className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Messages inside this isolated thread */}
            <div className="mt-4 space-y-2.5">
              {th.messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-2xl p-3 text-sm ${
                    m.senderRole === "patient"
                      ? "mr-8 bg-teal-700 text-white"
                      : m.senderRole === "system"
                      ? "bg-slate-100 text-center text-xs font-bold text-slate-600"
                      : "ml-8 border border-slate-200 bg-slate-50 text-slate-900"
                  }`}
                >
                  <p className="whitespace-pre-line font-medium">{m.body}</p>
                  {m.replyItems?.some((ri) => ri.availability === "alternative") && (
                    <p className="mt-1.5 rounded-lg bg-amber-100 px-2 py-1 text-[11px] font-bold text-amber-950">
                      ملاحظة قانونية: البديل مقترح من الصيدلي فقط ويُصرف داخل الصيدلية بمسؤوليته.
                    </p>
                  )}
                </div>
              ))}
            </div>

            {!isClosed && (
              <div className="mt-4 flex gap-2">
                <input
                  type="text"
                  value={chatDrafts[th.recipientId] ?? ""}
                  onChange={(e) =>
                    setChatDrafts((prev) => ({ ...prev, [th.recipientId]: e.target.value }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      sendMessage(th.recipientId);
                    }
                  }}
                  placeholder="ابعت رسالة خاصة للصيدلية دي فقط..."
                  className="btn-touch flex-1 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm outline-none focus:border-teal-600 focus:bg-white"
                />
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => sendMessage(th.recipientId)}
                  className="btn-touch inline-flex items-center gap-1.5 rounded-2xl bg-teal-700 px-4 py-2 text-sm font-bold text-white hover:bg-teal-800"
                >
                  <Send className="h-4 w-4" />
                  <span>إرسال</span>
                </button>
              </div>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}
