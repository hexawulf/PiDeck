import { clearStoredFirebaseUser } from "@/lib/firebase-store";
import { useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest, isDemoInterceptorActive } from "@/lib/queryClient";
import { useLocation } from "wouter";

const SIGNED_IN_HINT_KEY = "pideck:signed-in-hint";

/** Lightweight UI-only hint so returning signed-in visitors avoid a landing flash. */
export function hasSignedInHint(): boolean {
  try {
    return window.localStorage.getItem(SIGNED_IN_HINT_KEY) === "1";
  } catch {
    return false;
  }
}

function setSignedInHint(value: boolean) {
  if (isDemoInterceptorActive()) return;
  try {
    if (value) window.localStorage.setItem(SIGNED_IN_HINT_KEY, "1");
    else window.localStorage.removeItem(SIGNED_IN_HINT_KEY);
  } catch {
    // ignore storage errors
  }
}

function prefetchAppChunk() {
  void import("@/components/authenticated-app").catch(() => {});
}

export interface FirebaseClientConfig {
  enabled: boolean;
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  appId?: string;
}

interface AuthStatus {
  authenticated: boolean;
  userId?: number;
  email?: string;
  authMethod?: string;
  /** How the session cookie is sent (see components/transport-notice.tsx). */
  transport?: { secureCookie: boolean; insecureHttp: boolean };
  /** Schema migrations are pending (hub serves anyway; see server/db-schema.ts). */
  maintenance?: { dbMigrationsPending: boolean };
  /** Signed in and the admin password is still the seeded default. */
  defaultPassword?: boolean;
  /** PIDECK_HISTORY_HOURS on the hub (2.6+): charts offer 3d when that much raw history is kept. */
  historyHours?: number;
  /** PIDECK_ROLLUP_DAYS on the hub (3.1+): charts offer 7d/30d/90d from hourly rollups. */
  rollupDays?: number;
  /** Firebase public client configuration */
  firebase?: FirebaseClientConfig;
}

export function useAuth() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();

  const { data: user, isLoading } = useQuery<AuthStatus>({
    queryKey: ["/api/auth/me"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/auth/me");
      return res.json();
    },
    retry: false,
    // Back in a tab that sat in the background (polling pauses while hidden,
    // so the 24 h session can run out): check the session again at once.
    refetchOnWindowFocus: "always",
  });

  useEffect(() => {
    if (user && typeof user.authenticated === "boolean") {
      setSignedInHint(user.authenticated);
    }
  }, [user]);

  const loginMutation = useMutation({
    mutationFn: async (password: string) => {
      const res = await apiRequest("POST", "/api/auth/login", { password });
      return res.json();
    },
    onSuccess: (data: { authenticated: boolean; userId?: number }) => {
      if (data?.authenticated) {
        setSignedInHint(true);
        prefetchAppChunk();
        // Signed in at once (the route guard reads this), keeping what /me
        // said before; then refetch /me for the rest (default-password
        // warning, migration banner, history hours) (PD-18).
        queryClient.setQueryData<AuthStatus>(["/api/auth/me"], (old) => ({ ...(old ?? {}), ...data }) as AuthStatus);
      }
      void queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
      setLocation("/dashboard");
    },
  });

  const firebaseLoginMutation = useMutation({
    mutationFn: async (idToken: string) => {
      const res = await apiRequest("POST", "/api/auth/firebase-login", { idToken });
      return res.json();
    },
    onSuccess: (data: { authenticated: boolean; userId?: number; email?: string }) => {
      if (data?.authenticated) {
        setSignedInHint(true);
        prefetchAppChunk();
        // Signed in at once (the route guard reads this), keeping what /me
        // said before; then refetch /me for the rest (default-password
        // warning, migration banner, history hours) (PD-18).
        queryClient.setQueryData<AuthStatus>(["/api/auth/me"], (old) => ({ ...(old ?? {}), ...data }) as AuthStatus);
      }
      void queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
      setLocation("/dashboard");
    },
  });

  const logoutMutation = useMutation({
    mutationFn: async () => {
      return apiRequest("POST", "/api/auth/logout");
    },
    onSuccess: () => {
      if (isDemoInterceptorActive()) return;
      setSignedInHint(false);
      clearStoredFirebaseUser();
      queryClient.clear();
      setLocation("/login");
    },
  });

  const changePasswordMutation = useMutation({
    mutationFn: async (data: { currentPassword?: string; newPassword?: string; confirmNewPassword?: string }) => {
      return apiRequest("POST", "/api/auth/change-password", {
        currentPassword: data.currentPassword,
        newPassword: data.newPassword,
        confirmNewPassword: data.confirmNewPassword,
      });
    },
  });

  return {
    user,
    isLoading,
    isAuthenticated: user?.authenticated === true,
    login: loginMutation.mutateAsync,
    firebaseLogin: firebaseLoginMutation.mutateAsync,
    logout: logoutMutation.mutateAsync,
    changePassword: changePasswordMutation.mutateAsync,
    isLoginPending: loginMutation.isPending,
    isFirebaseLoginPending: firebaseLoginMutation.isPending,
    isLogoutPending: logoutMutation.isPending,
    isChangingPassword: changePasswordMutation.isPending,
    loginError: loginMutation.error?.message,
    firebaseLoginError: firebaseLoginMutation.error?.message,
    changePasswordError: changePasswordMutation.error?.message,
  };
}
