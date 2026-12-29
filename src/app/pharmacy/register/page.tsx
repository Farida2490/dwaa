"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

const fields = [
  ["displayName", "اسم الصيدلي المسؤول"],
  ["mobile", "موبايل الدخول (01xxxxxxxxx)"],
  ["password", "كلمة مرور (8 أحرف على الأقل)"],
  ["nameAr", "اسم الصيدلية"],
  ["addressAr", "العنوان بالتفصيل في محرم بك"],
  ["phone", "تليفون الصيدلية المعلن"],
  ["licenseNo", "رقم رخصة الصيدلية"],
  ["syndicateCardNo", "رقم كارنيه النقابة"],
] as const;

const minLength: Record<string, number> = { displayName: 2, password: 8, nameAr: 3, addressAr: 5, phone: 8 };

export default function PharmacyRegisterPage() {
  const router = useRouter();
  const [v, setV] = useState<Record<string, string>>({});
  const [is24h, setIs24h] = useState(false);
  const [accountCreated, setAccountCreated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const post = async (url: string, body: object) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) throw new Error(json.message);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      if (!accountCreated) {
        await post("/api/auth/register", { phone: v.mobile, displayName: v.displayName, password: v.password });
        setAccountCreated(true);
      }
      await post("/api/merchant/onboarding", { ...v, is24h });
      router.push("/pharmacy");
    } catch (error) {
      setErr(error instanceof Error ? error.message : "تعذر التسجيل");
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mx-auto max-w-xl space-y-3 rounded-3xl border border-slate-200 bg-white p-6">
      <h1 className="text-xl font-extrabold">تسجيل صيدلية جديدة</h1>
      <p className="text-xs text-slate-600">التفعيل بعد مكالمة تأكيد وزيارة ميدانية من الإدارة.</p>
      {err && <div className="rounded-2xl bg-rose-50 p-3 text-xs font-bold text-rose-900">{err}</div>}
      {fields.map(([key, label]) => (
        <input
          key={key}
          required
          type={key === "password" ? "password" : "text"}
          minLength={minLength[key]}
          value={v[key] ?? ""}
          onChange={(e) => setV({ ...v, [key]: e.target.value })}
          placeholder={label}
          aria-label={label}
          className="btn-touch w-full rounded-2xl border border-slate-200 px-4 py-2.5 text-sm"
        />
      ))}
      <label className="flex gap-2 text-sm">
        <input type="checkbox" checked={is24h} onChange={(e) => setIs24h(e.target.checked)} />
        الصيدلية تعمل 24 ساعة
      </label>
      <button disabled={busy} className="btn-touch w-full rounded-2xl bg-teal-700 py-3 text-sm font-extrabold text-white disabled:opacity-60">
        {busy ? "جاري التسجيل..." : "سجّل الصيدلية"}
      </button>
      <Link href="/auth" className="block text-center text-xs font-bold text-teal-700 underline">
        مسجل قبل كده؟ سجّل دخول
      </Link>
    </form>
  );
}
