// @vitest-environment jsdom
// Google sign-in leaves nothing of the Google session in the browser (WEB-001).
import { afterEach, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({
  initializeAuth: vi.fn((_app: unknown, _deps: unknown) => ({ name: "auth" })),
  signOut: vi.fn(async () => {}),
}));
vi.mock("@firebase/app", () => ({ getApps: () => [], initializeApp: () => ({}) }));
vi.mock("@firebase/auth", () => ({
  ...sdk,
  inMemoryPersistence: "memory",
  browserPopupRedirectResolver: "popup",
  GoogleAuthProvider: class { setCustomParameters() {} },
  signInWithPopup: async () => ({ user: { getIdToken: async () => "id-token" } }),
}));
import { signInWithGooglePopup } from "@/lib/firebase";

afterEach(() => vi.unstubAllGlobals());

it("keeps the Google session in memory, ends it, and deletes what older versions stored", async () => {
  const deleteDatabase = vi.fn();
  vi.stubGlobal("indexedDB", { deleteDatabase });
  localStorage.setItem("firebase:authUser:x", "refresh-token");
  localStorage.setItem("pideck.theme", "dark");
  expect(await signInWithGooglePopup({ apiKey: "k", projectId: "p" } as Parameters<typeof signInWithGooglePopup>[0])).toBe("id-token");
  expect(sdk.initializeAuth).toHaveBeenCalledWith({}, { persistence: "memory", popupRedirectResolver: "popup" });
  expect(sdk.signOut).toHaveBeenCalledOnce();
  expect(deleteDatabase).toHaveBeenCalledWith("firebaseLocalStorageDb");
  expect(Object.keys(localStorage)).toEqual(["pideck.theme"]);
});
