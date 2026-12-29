"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut, MessageCircle } from "lucide-react";

export default function AuthPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [acceptConsent, setAcceptConsent] = useState(true);
  const [nonceInfo, setNonceInfo] = useState<{ waUrl: string; notice: string } | null>(null);

  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [me, setMe] = useState<{
    authenticated: boolean;
    user?: { displayName: string; phoneE164: string; role: string; phoneVerified: boolean } | null;
  } | null>(null);

  const loadMe = async () => {
    const res = await fetch("/api/auth/me", { cache: "no-store" });
    setMe(await res.json());
  };

  useEffect(() => {
    loadMe();
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, password }),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      setErr(json.message);
      return;
    }
    router.push(json.user.role === "merchant" ? "/pharmacy" : json.user.role === "admin" ? "/admin" : "/");
    router.refresh();
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const res = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, displayName, password, acceptConsent }),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      setErr(json.message);
      return;
    }
    router.push("/");
    router.refresh();
  };

  const startWhatsAppNonce = async () => {
    setErr(null);
    const res = await fetch("/api/auth/whatsapp-nonce", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone }),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      setErr(json.message);
      return;
    }
    setNonceInfo({ waUrl: json.waUrl, notice: json.notice });
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setMsg("تم تسجيل الخروج بنجاح");
    await loadMe();
  };

  return (
    <div className="mx-auto max-w-xl space-y-6">
      {me?.authenticated && me.user && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-teal-200 bg-teal-50 p-4">
          <div>
            <p className="text-sm font-extrabold text-teal-950">{me.user.displayName}</p>
            <p className="text-xs text-teal-800">
              {me.user.phoneE164} • الدور: {me.user.role} •{" "}
              {me.user.phoneVerified ? "هاتف موثق" : "غير موثق هاتفياً (بايلوت يدوي)"}
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-xs font-bold text-rose-700 shadow-xs"
          >
            <LogOut className="h-4 w-4" />
            <span>خروج</span>
          </button>
        </div>
      )}

      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex gap-2 rounded-2xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setMode("login")}
            className={`btn-touch flex-1 rounded-xl text-sm font-extrabold transition ${
              mode === "login" ? "bg-white text-teal-800 shadow-xs" : "text-slate-600"
            }`}
          >
            تسجيل الدخول
          </button>
          <button
            type="button"
            onClick={() => setMode("register")}
            className={`btn-touch flex-1 rounded-xl text-sm font-extrabold transition ${
              mode === "register" ? "bg-white text-teal-800 shadow-xs" : "text-slate-600"
            }`}
          >
            حساب عضو جديد
          </button>
        </div>

        {err && <div className="mt-4 rounded-2xl bg-rose-50 p-3 text-xs font-bold text-rose-900">{err}</div>}
        {msg && <div className="mt-4 rounded-2xl bg-emerald-50 p-3 text-xs font-bold text-emerald-900">{msg}</div>}

        {mode === "login" ? (
          <form onSubmit={handleLogin} className="mt-5 space-y-3">
            <input
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="رقم الموبايل المصري (مثال: 01000000001)"
              className="btn-touch w-full rounded-2xl border border-slate-200 px-4 py-2.5 text-sm"
            />
            <input
              required
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="كلمة المرور"
              className="btn-touch w-full rounded-2xl border border-slate-200 px-4 py-2.5 text-sm"
            />
            <button
              type="submit"
              className="btn-touch w-full rounded-2xl bg-teal-700 px-6 py-3 text-sm font-extrabold text-white hover:bg-teal-800"
            >
              دخول
            </button>
          </form>
        ) : (
          <form onSubmit={handleRegister} className="mt-5 space-y-3">
            <input
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="الاسم الأول (لا يظهر للصيدليات)"
              className="btn-touch w-full rounded-2xl border border-slate-200 px-4 py-2.5 text-sm"
            />
            <div className="flex gap-2">
              <input
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="رقم الموبايل المصري (01xxxxxxxxx)"
                className="btn-touch flex-1 rounded-2xl border border-slate-200 px-4 py-2.5 text-sm"
              />
              <button
                type="button"
                onClick={startWhatsAppNonce}
                className="btn-touch inline-flex items-center gap-1 rounded-2xl border border-emerald-300 bg-emerald-50 px-3 text-xs font-bold text-emerald-900"
              >
                <MessageCircle className="h-4 w-4" />
                <span>تأكيد واتساب</span>
              </button>
            </div>

            {nonceInfo && (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-950">
                <p className="font-bold">{nonceInfo.notice}</p>
                <a
                  href={nonceInfo.waUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-block font-extrabold text-emerald-800 underline"
                >
                  فتح رابط واتساب بالرمز العشوائي ←
                </a>
              </div>
            )}

            <input
              required
              type="password"
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="كلمة مرور (8 أحرف على الأقل)"
              className="btn-touch w-full rounded-2xl border border-slate-200 px-4 py-2.5 text-sm"
            />

            <label className="flex items-start gap-2 rounded-2xl bg-slate-50 p-3 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={acceptConsent}
                onChange={(e) => setAcceptConsent(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                أوافق صراحةً على معالجة بيانات استعلامي عن الدواء وفقاً لقانون حماية البيانات الشخصية المصري 151/2020.
              </span>
            </label>

            <button
              type="submit"
              className="btn-touch w-full rounded-2xl bg-teal-700 px-6 py-3 text-sm font-extrabold text-white hover:bg-teal-800"
            >
              إنشاء حساب (بدون SMS مدفوع)
            </button>
          </form>
        )}
      </section>

      <a href="/pharmacy/register" className="block rounded-2xl border border-teal-300 bg-teal-50 p-4 text-center text-sm font-extrabold text-teal-900">
        عندك صيدلية؟ سجّل صيدليتك من هنا
      </a>
    </div>
  );
}
