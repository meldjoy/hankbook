// One-time move from the app's old name, Yarnchive, to Hankbook.
// The site moved from meldjoy.github.io/yarnchive to /hankbook. That's the same origin, so a
// returning user's browser still holds their saved documents and settings, under the old names.
// Here they are copied to the new names once; the old copies are left alone.
import { DB, LEGACY_DB } from './db';

const FLAG = 'hankbook:migrated-from-yarnchive';

// Settings, tour progress, ticked steps and the random contributor ID
try {
  if (!localStorage.getItem(FLAG)) {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith('yarnchive:')) continue;
      const nk = 'hankbook:' + k.slice('yarnchive:'.length);
      if (localStorage.getItem(nk) === null) localStorage.setItem(nk, localStorage.getItem(k)!);
    }
    localStorage.setItem(FLAG, '1');
  }
} catch {
  // Storage unavailable (private mode, blocked): nothing to move
}

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

// Saved documents: copy any from the old database into the new one, keeping newer copies
export const migrated: Promise<number> = (async () => {
  try {
    if (!('indexedDB' in globalThis)) return 0;
    // Only look if the old database exists, so a new visitor doesn't get an empty one made
    if (indexedDB.databases && !(await indexedDB.databases()).some((d) => d.name === LEGACY_DB)) return 0;
    const old = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(LEGACY_DB);
      r.onupgradeneeded = () => r.transaction?.abort(); // didn't exist: don't create it
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    if (!old.objectStoreNames.contains('docs')) return (old.close(), 0);
    const docs = await req(old.transaction('docs', 'readonly').objectStore('docs').getAll());
    old.close();
    if (!docs.length) return 0;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('docs', { keyPath: 'id' });
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const store = db.transaction('docs', 'readwrite').objectStore('docs');
    let n = 0;
    for (const d of docs) {
      if (await req(store.count(d.id))) continue;
      store.put({ ...d, schema: 'hankbook/1' });
      n++;
    }
    db.close();
    return n;
  } catch {
    return 0;
  }
})();
