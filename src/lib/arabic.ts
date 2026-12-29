export function normalizeArabic(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // strip tashkeel & tatweel
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeEgyptPhone(raw: string): string | null {
  const digits = raw.replace(/[^\d+]/g, "");
  if (/^\+201[0125]\d{8}$/.test(digits)) return digits;
  if (/^201[0125]\d{8}$/.test(digits)) return `+${digits}`;
  if (/^01[0125]\d{8}$/.test(digits)) return `+2${digits}`;
  return null;
}

export function sanitizeText(input: string, maxLen = 500): string {
  return input
    .replace(/[<>]/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .trim()
    .slice(0, maxLen);
}

export interface HoursRow {
  weekday: number;
  opensAt: string;
  closesAt: string;
  is24h: boolean;
  isClosed: boolean;
}

function parseMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

/**
 * Evaluates whether a pharmacy is currently open in Africa/Cairo timezone.
 * Properly handles 24h schedules AND overnight shifts (e.g. 10:00 -> 02:00 next day).
 */
export function isMerchantOpenNow(hours: HoursRow[], now: Date = new Date()): boolean {
  if (hours.length === 0) return false;

  // Compute Cairo local weekday (0=Sun..6=Sat) and minutes since midnight
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const weekdayStr = parts.find((p) => p.type === "weekday")?.value ?? "Sun";
  const hourNum = Number(parts.find((p) => p.type === "hour")?.value ?? "0") % 24;
  const minNum = Number(parts.find((p) => p.type === "minute")?.value ?? "0");

  const dayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const today = dayMap[weekdayStr] ?? 0;
  const yesterday = (today + 6) % 7;
  const currentMin = hourNum * 60 + minNum;

  const todayRow = hours.find((h) => h.weekday === today);
  if (todayRow && !todayRow.isClosed) {
    if (todayRow.is24h) return true;
    const openMin = parseMinutes(todayRow.opensAt);
    const closeMin = parseMinutes(todayRow.closesAt);

    if (closeMin > openMin) {
      if (currentMin >= openMin && currentMin <= closeMin) return true;
    } else if (closeMin < openMin) {
      // Overnight shift starting today (e.g. 10:00 -> 02:00)
      if (currentMin >= openMin) return true;
    } else {
      // Same open/close treated as 24h
      return true;
    }
  }

  // Check if yesterday's overnight shift carries into early hours of today
  const yesterdayRow = hours.find((h) => h.weekday === yesterday);
  if (yesterdayRow && !yesterdayRow.isClosed && !yesterdayRow.is24h) {
    const openMin = parseMinutes(yesterdayRow.opensAt);
    const closeMin = parseMinutes(yesterdayRow.closesAt);
    if (closeMin < openMin && currentMin <= closeMin) {
      return true;
    }
  }

  return false;
}
