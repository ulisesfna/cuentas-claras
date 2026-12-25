// Almacén clave-valor en IndexedDB («cuentas-claras»): archivo de la copia automática y claves de
// sincronización. Guarda objetos que localStorage no admite, como claves CryptoKey no exportables.
function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('cuentas-claras', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      try {
        const tx = req.result.transaction('kv', mode);
        const r = fn(tx.objectStore('kv'));
        tx.oncomplete = () => { req.result.close(); resolve(r && r.result); };
        // onabort: también cuando no queda espacio (si no, quien espera se quedaría esperando siempre)
        tx.onerror = tx.onabort = () => { req.result.close(); reject(tx.error || new Error('No se pudo guardar en el dispositivo')); };
      } catch (e) { req.result.close(); reject(e); }
    };
  });
}
export const idbGet = (k) => idb('readonly', (s) => s.get(k));
export const idbSet = (k, v) => idb('readwrite', (s) => s.put(v, k));
export const idbDel = (k) => idb('readwrite', (s) => s.delete(k));
