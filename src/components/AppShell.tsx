"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  PhoneCall,
  ShieldCheck,
  Store,
  UserCircle,
  WifiOff,
  FileText,
  Pill,
} from "lucide-react";

interface MeSummary {
  authenticated: boolean;
  user?: {
    id: string;
    displayName: string;
    role: "patient" | "merchant" | "admin";
    phoneVerified: boolean;
    totpVerified: boolean;
  } | null;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const taps = useRef<number[]>([]);

  // 5 ضغطات على اللوجو خلال 3 ثواني تفتح مدخل الإدارة
  const onLogoClick = (e: React.MouseEvent) => {
    const now = Date.now();
    taps.current = [...taps.current.filter((t) => now - t < 3000), now];
    if (taps.current.length >= 5) {
      e.preventDefault();
      taps.current = [];
      router.push("/admin/access");
    }
  };
  const [isOnline, setIsOnline] = useState(true);
  const [me, setMe] = useState<MeSummary | null>(null);

  useEffect(() => {
    setIsOnline(navigator.onLine);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((data) => setMe(data))
      .catch(() => {});

    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [pathname]);

  const navLinkClass = (href: string) =>
    `inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold transition ${
      pathname === href
        ? "bg-teal-700 text-white"
        : "text-slate-700 hover:bg-teal-50 hover:text-teal-800"
    }`;

  return (
    <div className="flex min-h-screen flex-col">
      {/* Persistent Legal Emergency Banner */}
      <div className="bg-red-700 px-4 py-2 text-center text-xs font-bold text-white sm:text-sm">
        <a
          href="tel:123"
          className="inline-flex items-center justify-center gap-2 underline-offset-2 hover:underline"
        >
          <PhoneCall className="h-4 w-4 shrink-0" />
          <span>للطوارئ الطبية اتصل فوراً بالإسعاف 123 — المنصة للاستعلام عن توفر الدواء فقط</span>
        </a>
      </div>

      {/* Offline Banner */}
      {!isOnline && (
        <div className="flex items-center justify-center gap-2 bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950">
          <WifiOff className="h-4 w-4 shrink-0" />
          <span>مفيش إنترنت حالياً — طلبك هيتحفظ محلياً ونحاول نبعته أول ما الشبكة ترجع</span>
        </div>
      )}

      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <Link href="/" onClick={onLogoClick} className="flex select-none items-center gap-2.5">
            <span className="grid h-10 w-10 place-items-center rounded-2xl bg-teal-700 text-white shadow-sm">
              <Pill className="h-5 w-5" />
            </span>
            <div>
              <span className="block text-lg font-extrabold leading-tight text-teal-900">
                دوا قريب
              </span>
              <span className="block text-[11px] font-medium text-slate-500">
                محرم بك، الإسكندرية
              </span>
            </div>
          </Link>

          <nav className="flex flex-wrap items-center gap-1.5">
            <Link href="/" className={navLinkClass("/")}>
              <Pill className="h-4 w-4" />
              <span>اسأل الصيدليات</span>
            </Link>
            <Link href="/pharmacy" className={navLinkClass("/pharmacy")}>
              <Store className="h-4 w-4" />
              <span>لوحة الصيدلية</span>
            </Link>
            <Link href="/privacy" className={navLinkClass("/privacy")}>
              <ShieldCheck className="h-4 w-4" />
              <span>الخصوصية</span>
            </Link>
            <Link href="/blueprint" className={navLinkClass("/blueprint")}>
              <FileText className="h-4 w-4" />
              <span>المعمارية</span>
            </Link>
            <Link
              href="/auth"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100"
            >
              <UserCircle className="h-4 w-4 text-teal-700" />
              <span>
                {me?.authenticated && me.user
                  ? me.user.displayName.split(" ")[0]
                  : "دخول / تسجيل"}
              </span>
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">{children}</main>

      <footer className="border-t border-slate-200 bg-white px-4 py-5 text-center text-xs text-slate-500">
        <div className="mx-auto flex max-w-5xl flex-col items-center justify-between gap-2 sm:flex-row">
          <p>
            © {new Date().getFullYear()} دوا قريب — محرم بك. استعلام فقط: بدون بيع إلكتروني أو توصيل أو أسعار أو تشخيص. الصرف داخل الصيدلية المرخصة وبمسؤولية الصيدلي.
          </p>
          <div className="flex items-center gap-3">
            <Link href="/privacy" className="font-semibold text-teal-700 hover:underline">
              سياسة قانون 151/2020 وحذف البيانات
            </Link>
            <Link href="/blueprint" className="font-semibold text-teal-700 hover:underline">
              وثيقة المعمارية والامتثال
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
