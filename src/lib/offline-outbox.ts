"use client";

export interface OutboxRequestItem {
  productId?: string | null;
  rawText: string;
  qty: number;
}

export interface OutboxEntry {
  clientUuid: string;
  areaId: string;
  note?: string;
  items: OutboxRequestItem[];
  createdAtMs: number;
}

const STORAGE_KEY = "dawa_qareeb_outbox_v1";
const DB_NAME = "dawa_qareeb_db";
const STORE_NAME = "outbox";

function openDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "clientUuid" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function getOutboxEntries(): Promise<OutboxEntry[]> {
  const db = await openDb();
  if (db) {
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as OutboxEntry[]) ?? []);
      req.onerror = () => resolve([]);
    });
  }
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]") as OutboxEntry[];
  } catch {
    return [];
  }
}

export async function saveOutboxEntry(entry: OutboxEntry): Promise<void> {
  const db = await openDb();
  if (db) {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    return;
  }
  if (typeof window !== "undefined") {
    const list = await getOutboxEntries();
    const filtered = list.filter((e) => e.clientUuid !== entry.clientUuid);
    filtered.push(entry);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(filtered));
  }
}

export async function removeOutboxEntry(clientUuid: string): Promise<void> {
  const db = await openDb();
  if (db) {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(clientUuid);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    return;
  }
  if (typeof window !== "undefined") {
    const list = await getOutboxEntries();
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(list.filter((e) => e.clientUuid !== clientUuid))
    );
  }
}

export function isStaleOutboxEntry(entry: OutboxEntry): boolean {
  // Rule: Do NOT auto-send if > 30 minutes elapsed without user re-confirmation
  return Date.now() - entry.createdAtMs > 30 * 60 * 1000;
}
