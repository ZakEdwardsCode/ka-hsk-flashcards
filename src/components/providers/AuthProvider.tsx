"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useClerk, useSignIn, useUser } from "@clerk/nextjs";

import type {
  AuthContextValue,
  AuthUser,
  SignInProvider,
  SignInResult,
} from "@/lib/types";

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuthContext(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error("useAuthContext must be used inside an AuthProvider.");
  }
  return value;
}

/* ── No-key fallback ─────────────────────────────────────────── */

const NOT_CONFIGURED_SIGN_IN = async (): Promise<SignInResult> => ({
  ok: false,
  error: "not_configured",
});

const NOOP_SIGN_OUT = async (): Promise<void> => {};

const LOCAL_ONLY_AUTH: AuthContextValue = {
  configured: false,
  ready: true,
  user: null,
  signIn: NOT_CONFIGURED_SIGN_IN,
  signOut: NOOP_SIGN_OUT,
};

/** Used when Clerk keys are absent: play locally, no network, no keyless mode. */
export function LocalAuthProvider({ children }: { children: ReactNode }) {
  return <AuthContext.Provider value={LOCAL_ONLY_AUTH}>{children}</AuthContext.Provider>;
}

/* ── Clerk bridge (rendered only inside <ClerkProvider>) ─────── */

/**
 * Connects Clerk's client state (Google / Apple OAuth, user, sign-out) to the
 * rest of the app. The sign-in flow is Clerk v7's current SSO API:
 * `useSignIn().signIn.sso(...)` + `<HandleSSOCallback />` on /sso-callback.
 */
export function ClerkAuthBridge({ children }: { children: ReactNode }) {
  const { user, isLoaded } = useUser();
  const { signIn } = useSignIn();
  const clerk = useClerk();

  // Never let a slow or blocked Clerk script keep the flashcards locked.
  // After a short grace period the app opens as a local guest; if Clerk then
  // finishes loading, the bridge switches to the signed-in account normally.
  const [authGraceElapsed, setAuthGraceElapsed] = useState(false);
  useEffect(() => {
    if (isLoaded || authGraceElapsed) return;
    const timer = window.setTimeout(() => setAuthGraceElapsed(true), 4000);
    return () => window.clearTimeout(timer);
  }, [isLoaded, authGraceElapsed]);

  const signInWith = useCallback(
    async (provider: SignInProvider): Promise<SignInResult> => {
      if (!signIn) return { ok: false, error: "failed" };
      try {
        const { error } = await signIn.sso({
          strategy: provider === "google" ? "oauth_google" : "oauth_apple",
          redirectUrl: "/",
          redirectCallbackUrl: "/sso-callback",
        });
        if (error) {
          console.warn("[ka/auth] Could not start sign-in:", error);
          return { ok: false, error: "failed" };
        }
        return { ok: true };
      } catch (error) {
        console.warn("[ka/auth] Sign-in could not start:", error);
        return { ok: false, error: "failed" };
      }
    },
    [signIn],
  );

  const signOut = useCallback(async (): Promise<void> => {
    try {
      await clerk.signOut({ redirectUrl: "/" });
    } catch (error) {
      console.warn("[ka/auth] Sign-out failed:", error);
    }
  }, [clerk]);

  const authUser = useMemo<AuthUser | null>(() => {
    if (!user) return null;
    const email = user.primaryEmailAddress?.emailAddress ?? null;
    const fallbackName = email ? email.split("@")[0] : "";
    const name = user.fullName?.trim() || user.username?.trim() || fallbackName || "Learner";
    return {
      id: user.id,
      name,
      email,
      imageUrl: user.imageUrl || null,
    };
  }, [user]);

  const value = useMemo<AuthContextValue>(
    () => ({
      configured: true,
      ready: isLoaded || authGraceElapsed,
      user: authUser,
      signIn: signInWith,
      signOut,
    }),
    [isLoaded, authGraceElapsed, authUser, signInWith, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
