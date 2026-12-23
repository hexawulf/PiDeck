/**
 * Up to 4.0.4 the Firebase SDK kept the Google session (with a refresh token)
 * in IndexedDB, also after signing out of PiDeck. PiDeck has its own session
 * and needs none of it: delete what older versions left behind.
 */
export function clearStoredFirebaseUser(): void {
  try {
    indexedDB.deleteDatabase("firebaseLocalStorageDb");
    for (const key of Object.keys(localStorage)) if (key.startsWith("firebase:")) localStorage.removeItem(key);
  } catch {
    // storage blocked: then nothing was stored either
  }
}
