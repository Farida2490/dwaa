"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Search,
  Plus,
  Trash2,
  Send,
  ShieldAlert,
  Clock,
  CheckCircle2,
  MessageSquare,
  WifiOff,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";
import {
  getOutboxEntries,
  isStaleOutboxEntry,
  removeOutboxEntry,
  saveOutboxEntry,
  type OutboxEntry,
} from "@/lib/offline-outbox";

interface ProductHit {
  id: string;
  tradeNameAr: string;
  tradeNameEn: string;
  activeIngredient: string;
  form: string;
  strength: string;
  isBlocked: boolean;
  needsRx: boolean;
}

interface DraftItem {
  productId: string | null;
  rawText: string;
  qty: number;
  isBlocked?: boolean;
}

interface PatientRequestRow {
  id: string;
  status: string;
  createdAt: string;
  expiresAt: string;
  outcomeFound: boolean | null;
  totalRecipients: number;
  repliedCount: number;
  seenCount: number;
  items: Array<{ id: string; rawText: string; qty: number }>;
}

const STATUS_LABELS: Record<string, { label: string; badge: string }> = {
  submitted: { label: "بيتبعت", badge: "bg-slate-100 text-slate-700" },
  distributing: { label: "بيوصل للصيدليات", badge: "bg-sky-100 text-sky-800" },
  awaiting_responses: { label: "وصل — مستنيين رد", badge: "bg-amber-100 text-amber-800" },
  partially_answered: { label: "وصلت ردود", badge: "bg-emerald-100 text-emerald-800" },
  fulfilled: { label: "تم توفير الدواء", badge: "bg-teal-100 text-teal-900" },
  cancelled: { label: "ملغي", badge: "bg-slate-200 text-slate-700" },
  expired: { label: "انتهت الـ 60 دقيقة", badge: "bg-rose-100 text-rose-800" },
};

export default function PatientHomePage() {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<ProductHit[]>([]);
  const [items, setItems] = useState<DraftItem[]>([]);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [authState, setAuthState] = useState<{
    authenticated: boolean;
    hasConsent: boolean;
    openPharmacyCount: number;
    areas: Array<{ id: string; nameAr: string; city: string }>;
  } | null>(null);

  const [selectedAreaId, setSelectedAreaId] = useState<string>("");
  const [showConsentModal, setShowConsentModal] = useState(false);
  const [myRequests, setMyRequests] = useState<PatientRequestRow[]>([]);
  const [outbox, setOutbox] = useState<OutboxEntry[]>([]);

  const loadBootstrap = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      const data = await res.json();
      setAuthState(data);
      if (data.areas?.[0]?.id && !selectedAreaId) {
        setSelectedAreaId(data.areas[0].id);
      }
      if (data.authenticated) {
        const reqRes = await fetch("/api/requests", { cache: "no-store" });
        const reqData = await reqRes.json();
        if (reqData.ok) setMyRequests(reqData.requests ?? []);
      }
    } catch {
      // offline fallback handled silently
    }
  }, [selectedAreaId]);

  const syncOutbox = useCallback(async () => {
    const entries = await getOutboxEntries();
    setOutbox(entries);
    if (!navigator.onLine || entries.length === 0) return;

    for (const entry of entries) {
      if (isStaleOutboxEntry(entry)) {
        // Do NOT auto-send if > 30 mins elapsed without explicit user confirmation
        continue;
      }
      try {
        const res = await fetch("/api/requests", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(entry),
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          await removeOutboxEntry(entry.clientUuid);
          setSuccessMsg("تم إرسال طلبك المحفوظ فور عودة الإنترنت!");
          loadBootstrap();
        }
      } catch {
        // remain in outbox
      }
    }
    setOutbox(await getOutboxEntries());
  }, [loadBootstrap]);

  useEffect(() => {
    loadBootstrap();
    syncOutbox();
    const onOnline = () => {
      syncOutbox();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [loadBootstrap, syncOutbox]);

  // Debounced search
  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/products/search?q=${encodeURIComponent(query)}`);
        const data = await res.json();
        if (data.ok) setSuggestions(data.items ?? []);
      } catch {
        setSuggestions([]);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  const addCatalogItem = (p: ProductHit) => {
    setErrorMsg(null);
    if (p.isBlocked) {
      setErrorMsg(
        `تنبيه قانوني: "${p.tradeNameAr}" من أدوية الجدول/المواد الخاضعة للرقابة ولا يمكن طلبه إلكترونياً — روح للصيدلية مباشرة بالروشتة.`
      );
      return;
    }
    setItems((prev) => {
      const existing = prev.find((x) => x.productId === p.id);
      if (existing) {
        return prev.map((x) => (x.productId === p.id ? { ...x, qty: x.qty + 1 } : x));
      }
      return [...prev, { productId: p.id, rawText: p.tradeNameAr, qty: 1 }];
    });
    setQuery("");
  };

  const addFreeTextItem = () => {
    const trimmed = query.trim();
    if (trimmed.length < 2) return;
    setErrorMsg(null);
    setItems((prev) => [...prev, { productId: null, rawText: trimmed, qty: 1 }]);
    setQuery("");
  };

  const submitInquiry = async (overrideOutboxEntry?: OutboxEntry) => {
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!authState?.authenticated) {
      router.push("/auth?next=/");
      return;
    }

    if (!authState.hasConsent) {
      setShowConsentModal(true);
      return;
    }

    const activeItems = overrideOutboxEntry
      ? overrideOutboxEntry.items
      : items.length > 0
      ? items
      : query.trim().length >= 2
      ? [{ productId: null, rawText: query.trim(), qty: 1 }]
      : [];

    if (activeItems.length === 0) {
      setErrorMsg("اكتب اسم دواء واحد على الأقل أو اختر من القائمة.");
      return;
    }

    const entry: OutboxEntry = overrideOutboxEntry ?? {
      clientUuid: crypto.randomUUID(),
      areaId: selectedAreaId,
      note: note.trim() || undefined,
      items: activeItems.map((it) => ({
        productId: it.productId ?? null,
        rawText: it.rawText,
        qty: it.qty,
      })),
      createdAtMs: Date.now(),
    };

    if (!navigator.onLine) {
      await saveOutboxEntry(entry);
      setOutbox(await getOutboxEntries());
      setItems([]);
      setQuery("");
      setNote("");
      setErrorMsg("الطلب لسه متبعتش، هنحاول نبعت تاني لما الإنترنت يرجع.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(entry),
      });
      const data = await res.json();

      if (!res.ok || !data.ok) {
        if (data.code === "CONSENT_REQUIRED") {
          setShowConsentModal(true);
        } else {
          setErrorMsg(data.message || "تعذر إرسال الطلب");
        }
        return;
      }

      if (overrideOutboxEntry) {
        await removeOutboxEntry(overrideOutboxEntry.clientUuid);
        setOutbox(await getOutboxEntries());
      } else {
        setItems([]);
        setQuery("");
        setNote("");
      }

      setSuccessMsg(`وصل طلبك إلى ${data.recipientCount} صيدلية موثقة ومفتوحة في منطقتك!`);
      router.push(`/requests/${data.requestId}`);
    } catch {
      await saveOutboxEntry(entry);
      setOutbox(await getOutboxEntries());
      setErrorMsg("انقطع الاتصال — الطلب اتحفظ محلياً وهنحاول نبعته أول ما الإنترنت يرجع.");
    } finally {
      setSubmitting(false);
    }
  };

  const acceptConsentAndSend = async () => {
    try {
      const res = await fetch("/api/auth/consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ grant: true }),
      });
      if (res.ok) {
        setShowConsentModal(false);
        await loadBootstrap();
        await submitInquiry();
      }
    } catch {
      setErrorMsg("تعذر حفظ الموافقة، تحقق من الاتصال.");
    }
  };

  return (
    <div className="space-y-6">
      {/* Hero & Single-Box Inquiry */}
      <section className="rounded-3xl border border-teal-100 bg-white p-5 shadow-sm sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-3 py-1 text-xs font-bold text-teal-800">
              محرم بك، الإسكندرية • استعلام مجاني وخاص
            </span>
            <h1 className="mt-2 text-2xl font-extrabold text-slate-900 sm:text-3xl">
              دواك موجود فين في محرم بك؟
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              اسأل الصيدليات الموثقة المفتوحة حواليك في ضغطة واحدة، والردود توصلك في محادثة خاصة من غير ما رقمك يظهر لحد.
            </p>
          </div>
          {authState && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2 text-center">
              <span className="block text-xl font-extrabold text-teal-700">
                {authState.openPharmacyCount}
              </span>
              <span className="text-[11px] font-semibold text-slate-600">
                صيدلية مفتوحة وموثقة الآن
              </span>
            </div>
          )}
        </div>

        {/* Single Search Input */}
        <div className="mt-5 space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addFreeTextItem();
                }
              }}
              placeholder="اكتب اسم الدوا (عربي أو إنجليزي) أو المادة الفعالة... مثال: كونكور 5"
              className="btn-touch w-full rounded-2xl border-2 border-slate-200 bg-slate-50 py-3 pr-12 pl-4 text-base font-medium text-slate-900 outline-none transition focus:border-teal-600 focus:bg-white"
            />
          </div>

          {/* Search Suggestions & Free Text Option */}
          {(query.trim().length > 0 || suggestions.length > 0) && (
            <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
              {query.trim().length >= 2 && (
                <button
                  type="button"
                  onClick={addFreeTextItem}
                  className="btn-touch flex w-full items-center justify-between rounded-xl bg-teal-50 px-3 py-2 text-right text-sm font-bold text-teal-900 hover:bg-teal-100"
                >
                  <span>إضافة نص حر: &ldquo;{query.trim()}&rdquo;</span>
                  <Plus className="h-4 w-4 shrink-0" />
                </button>
              )}
              <div className="mt-1 grid gap-1 sm:grid-cols-2">
                {suggestions.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => addCatalogItem(p)}
                    className={`flex items-center justify-between rounded-xl px-3 py-2.5 text-right text-sm transition ${
                      p.isBlocked
                        ? "border border-rose-200 bg-rose-50 text-rose-900 hover:bg-rose-100"
                        : "hover:bg-slate-100"
                    }`}
                  >
                    <div>
                      <span className="block font-bold">{p.tradeNameAr}</span>
                      <span className="block text-xs text-slate-500">
                        {p.tradeNameEn} • {p.activeIngredient}
                      </span>
                    </div>
                    {p.isBlocked ? (
                      <span className="rounded-lg bg-rose-200 px-2 py-0.5 text-[11px] font-bold text-rose-900">
                        جدول/ممنوع
                      </span>
                    ) : (
                      <Plus className="h-4 w-4 text-teal-700" />
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Selected Inquiry Items */}
          {items.length > 0 && (
            <div className="space-y-2 rounded-2xl border border-teal-200 bg-teal-50/40 p-3">
              <p className="text-xs font-bold text-teal-900">الأصناف المطلوب الاستعلام عنها:</p>
              {items.map((it, idx) => (
                <div
                  key={`${it.rawText}-${idx}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 shadow-xs"
                >
                  <span className="text-sm font-bold text-slate-900">{it.rawText}</span>
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-slate-500">الكمية:</label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={it.qty}
                      onChange={(e) => {
                        const qty = Math.min(20, Math.max(1, Number(e.target.value) || 1));
                        setItems((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, qty } : x))
                        );
                      }}
                      className="w-16 rounded-lg border border-slate-200 px-2 py-1 text-center text-sm font-bold"
                    />
                    <button
                      type="button"
                      onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="rounded-lg p-2 text-rose-600 hover:bg-rose-50"
                      aria-label="حذف الصنف"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="ملاحظة اختيارية للصيدلي (مثال: تركيز معين أو للطفل... بدون تشخيص)"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-teal-600"
              />
            </div>
          )}

          {/* Legal / Error / Success Alerts */}
          {errorMsg && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-sm font-semibold text-rose-900">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" />
              <span>{errorMsg}</span>
            </div>
          )}
          {successMsg && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm font-semibold text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Primary 48px+ CTA */}
          <button
            type="button"
            disabled={submitting}
            onClick={() => submitInquiry()}
            className="btn-touch flex w-full items-center justify-center gap-2 rounded-2xl bg-teal-700 px-6 py-3.5 text-base font-extrabold text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-60"
          >
            <Send className="h-5 w-5" />
            <span>{submitting ? "بيتبعت للصيدليات..." : "اسأل الصيدليات"}</span>
          </button>

          <p className="text-center text-xs text-slate-500">
            بدون أسعار أو بيع أونلاين • الصرف داخل الصيدلية المرخصة وبمسؤولية الصيدلي • ينتهي الطلب تلقائياً بعد 60 دقيقة
          </p>
        </div>
      </section>

      {/* Offline Outbox Pending Queue */}
      {outbox.length > 0 && (
        <section className="rounded-3xl border border-amber-200 bg-amber-50 p-5">
          <div className="flex items-center gap-2 text-amber-900">
            <WifiOff className="h-5 w-5" />
            <h2 className="text-base font-extrabold">طلبات محفوظة في انتظار الإنترنت ({outbox.length})</h2>
          </div>
          <div className="mt-3 space-y-2">
            {outbox.map((entry) => {
              const stale = isStaleOutboxEntry(entry);
              return (
                <div
                  key={entry.clientUuid}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-3 shadow-xs"
                >
                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      {entry.items.map((i) => `${i.rawText} (×${i.qty})`).join("، ")}
                    </p>
                    <p className="text-xs text-slate-500">
                      {stale
                        ? "عدّى أكتر من 30 دقيقة على حفظ الطلب — يلزم تأكيدك لإرساله الآن"
                        : "الطلب لسه متبعتش، هنحاول نبعت تاني لما الإنترنت يرجع"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => submitInquiry(entry)}
                      className="inline-flex items-center gap-1 rounded-xl bg-teal-700 px-3 py-2 text-xs font-bold text-white"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>{stale ? "تأكيد وإرسال الآن" : "إعادة المحاولة"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await removeOutboxEntry(entry.clientUuid);
                        setOutbox(await getOutboxEntries());
                      }}
                      className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600"
                    >
                      حذف
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* User's Recent Inquiries */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold text-slate-900">طلباتي الحالية والسابقة</h2>
          {!authState?.authenticated && (
            <Link href="/auth" className="text-sm font-bold text-teal-700 hover:underline">
              سجّل دخولك لمتابعة طلباتك
            </Link>
          )}
        </div>

        {authState?.authenticated && myRequests.length === 0 && (
          <p className="mt-4 rounded-2xl bg-slate-50 p-4 text-center text-sm text-slate-500">
            مفيش طلبات لسه. اكتب اسم الدوا فوق ودوس &ldquo;اسأل الصيدليات&rdquo;.
          </p>
        )}

        <div className="mt-4 space-y-3">
          {myRequests.map((req) => {
            const st = STATUS_LABELS[req.status] ?? {
              label: req.status,
              badge: "bg-slate-100 text-slate-700",
            };
            return (
              <Link
                key={req.id}
                href={`/requests/${req.id}`}
                className="block rounded-2xl border border-slate-200 p-4 transition hover:border-teal-400 hover:bg-teal-50/20"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${st.badge}`}>
                      {st.label}
                    </span>
                    <span className="text-sm font-extrabold text-slate-900">
                      {req.items.map((i) => `${i.rawText} (${i.qty})`).join(" • ")}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs font-semibold text-slate-600">
                    <span className="inline-flex items-center gap-1">
                      <MessageSquare className="h-3.5 w-3.5 text-teal-700" />
                      {req.repliedCount} ردود من {req.totalRecipients} صيدليات
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      {new Date(req.createdAt).toLocaleTimeString("ar-EG", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Law 151/2020 Explicit Health Data Consent Modal */}
      {showConsentModal && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/60 p-4">
          <div className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-xl">
            <div className="flex items-center gap-2 text-teal-800">
              <AlertTriangle className="h-6 w-6" />
              <h3 className="text-lg font-extrabold">
                موافقة صريحة على معالجة البيانات الصحية (قانون 151 لسنة 2020)
              </h3>
            </div>
            <div className="mt-3 space-y-2 text-sm text-slate-700">
              <p>
                بيانات الأدوية التي تستعلم عنها تُعد <strong>بيانات صحية حساسة</strong> بموجب القانون المصري رقم 151 لسنة 2020.
              </p>
              <ul className="list-disc space-y-1 pr-5 text-xs text-slate-600">
                <li>يُرسل طلبك للصيدليات الموثقة في محرم بك بدون اسمك أو رقم تليفونك.</li>
                <li>لا يظهر رقمك لأي صيدلية إلا إذا ضغطت بنفسك &ldquo;شارك رقمي مع الصيدلية دي&rdquo;.</li>
                <li>المنصة للاستعلام عن التوفر فقط ولا تقدم تشخيصاً أو أسعاراً أو توصيلاً.</li>
                <li>يمكنك سحب موافقتك وحذف حسابك وبياناتك بالكامل في أي وقت من صفحة الخصوصية.</li>
              </ul>
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={acceptConsentAndSend}
                className="btn-touch flex-1 rounded-2xl bg-teal-700 px-4 py-3 text-sm font-extrabold text-white hover:bg-teal-800"
              >
                أوافق وأرسل الاستعلام
              </button>
              <button
                type="button"
                onClick={() => setShowConsentModal(false)}
                className="btn-touch rounded-2xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
