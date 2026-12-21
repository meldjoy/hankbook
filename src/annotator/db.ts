// Autosave: every document lives in this browser's IndexedDB until exported.
// Before the rename, the database was called "yarnchive"; migrate.ts copies it over once.
export const DB = 'hankbook';
export const LEGACY_DB = 'yarnchive';
import { upgradeDoc, type YDoc } from '../core/schema';

const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('docs', { keyPath: 'id' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const req = fn(db.transaction('docs', mode).objectStore('docs'));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const saveDoc = (d: YDoc) => tx('readwrite', (s) => s.put(d)).catch(() => undefined);
export const deleteDoc = (id: string) => tx('readwrite', (s) => s.delete(id)).catch(() => undefined);
export const loadDoc = (id: string) =>
  tx<YDoc | undefined>('readonly', (s) => s.get(id))
    .then((d) => d && upgradeDoc(d))
    .catch(() => undefined);
export async function listDocs(): Promise<{ id: string; title: string; pages: number; reviewed: number }[]> {
  try {
    const all = await tx<YDoc[]>('readonly', (s) => s.getAll());
    return all.map((d) => ({ id: d.id, title: d.provenance.title || d.file.name, pages: d.pages.length, reviewed: d.pages.filter((p) => p.status === 'reviewed').length }));
  } catch {
    return [];
  }
}
