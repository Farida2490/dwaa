"use client";

import React, { useState } from "react";

export default function AdminAccessPage() {
  const [register, setRegister] = useState(false);
  const [v, setV] = useState<Record<string, string>>({});
  const [secret, setSecret] = useState("");
  const [err, setErr] = useState("");

  const fields = register
    ? [["displayName", "الاسم"], ["phone", "رقم الموبايل"], ["password", "كلمة المرور (10 أحرف على الأقل)"], ["setupCode", "كود الإدارة السري"]]
    : [["phone", "رقم الموبايل"], ["password", "كلمة المرور"]];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    const res = await fetch(register ? "/api/auth/admin-register" : "/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(v),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) setErr(json.message);
    else if (register) setSecret(json.totpSecret);
    else window.location.href = "/admin";
  };

  const box = "mx-auto max-w-md space-y-3 rounded-3xl border border-slate-200 bg-white p-6";

  if (secret) {
    return (
      <div className={box}>
        <h1 className="font-extrabold">احفظ المفتاح ده دلوقتي (مش هيظهر تاني)</h1>
        <code className="block break-all rounded-xl bg-slate-100 p-3 text-center">{secret}</code>
        <p className="text-sm">ضيفه في Google Authenticator كمفتاح إعداد &quot;حسب الوقت&quot;، وبعدين كمّل.</p>
        <a href="/admin" className="block rounded-2xl bg-teal-700 py-3 text-center text-sm font-extrabold text-white">
          حفظته، كمّل
        </a>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className={box}>
      <h1 className="text-lg font-extrabold">{register ? "تسجيل مشرف جديد" : "دخول الإدارة"}</h1>
      {err && <div className="rounded-xl bg-rose-50 p-3 text-xs font-bold text-rose-900">{err}</div>}
      {fields.map(([key, label]) => (
        <input
          key={key}
          required
          type={key === "password" || key === "setupCode" ? "password" : "text"}
          value={v[key] ?? ""}
          onChange={(e) => setV({ ...v, [key]: e.target.value })}
          placeholder={label}
          aria-label={label}
          className="btn-touch w-full rounded-2xl border border-slate-200 px-4 py-2.5 text-sm"
        />
      ))}
      <button className="btn-touch w-full rounded-2xl bg-teal-700 py-3 text-sm font-extrabold text-white">
        {register ? "تسجيل" : "دخول"}
      </button>
      <button type="button" onClick={() => { setRegister(!register); setErr(""); }} className="w-full text-xs font-bold text-teal-700 underline">
        {register ? "عندي حساب إدارة" : "تسجيل مشرف جديد"}
      </button>
    </form>
  );
}
