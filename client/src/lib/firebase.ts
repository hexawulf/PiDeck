import { initializeApp, getApps, type FirebaseApp } from "@firebase/app";
import {
  browserPopupRedirectResolver,
  initializeAuth,
  inMemoryPersistence,
  signInWithPopup,
  signOut,
  GoogleAuthProvider,
  type Auth,
} from "@firebase/auth";
import type { FirebaseClientConfig } from "@/hooks/use-auth";
import { clearStoredFirebaseUser } from "@/lib/firebase-store";

let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;

/** PiDeck only needs one ID token: nothing of the Google session is stored in the browser. */
const memoryAuth = (app: FirebaseApp): Auth =>
  initializeAuth(app, { persistence: inMemoryPersistence, popupRedirectResolver: browserPopupRedirectResolver });

export function getClientFirebaseAuth(config: FirebaseClientConfig): Auth {
  if (authInstance) return authInstance;

  const existingApps = getApps();
  if (existingApps.length > 0 && existingApps[0]) {
    appInstance = existingApps[0];
    authInstance = memoryAuth(appInstance);
    return authInstance;
  }

  if (!config.apiKey || !config.projectId) {
    throw new Error("Incomplete Firebase configuration received from server.");
  }

  appInstance = initializeApp({
    apiKey: config.apiKey,
    authDomain: config.authDomain || `${config.projectId}.firebaseapp.com`,
    projectId: config.projectId,
    ...(config.appId ? { appId: config.appId } : {}),
  });

  authInstance = memoryAuth(appInstance);
  return authInstance;
}

export async function signInWithGooglePopup(config: FirebaseClientConfig): Promise<string> {
  const auth = getClientFirebaseAuth(config);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({
    prompt: "select_account",
  });

  const credential = await signInWithPopup(auth, provider);
  const idToken = await credential.user.getIdToken();
  await signOut(auth);
  clearStoredFirebaseUser();
  return idToken;
}
