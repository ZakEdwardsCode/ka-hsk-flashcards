"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { HandleSSOCallback } from "@clerk/nextjs";

import { SealMark } from "@/components/Brand";

import styles from "./sso-callback.module.css";

/**
 * Google / Apple OAuth return route for Clerk v7's custom SSO flow.
 * `HandleSSOCallback` finishes the sign-in or sign-up, then sends the learner
 * back into the app on `/`.
 */
export default function SsoCallbackPage() {
  const router = useRouter();
  const configured = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim());

  useEffect(() => {
    if (!configured) router.replace("/");
  }, [configured, router]);

  const goHome = (decorateUrl: (to: string) => string) => {
    const target = decorateUrl("/");
    if (target.startsWith("http")) {
      window.location.replace(target);
    } else {
      router.replace(target);
    }
  };

  const goBackToStart = () => {
    router.replace("/");
  };

  return (
    <main className={styles.wrap}>
      <div className={styles.card}>
        <div className={styles.markRow}>
          <SealMark size={38} />
          <span className={styles.word}>kǎ</span>
        </div>

        {configured ? (
          <HandleSSOCallback
            navigateToApp={({ decorateUrl }) => goHome(decorateUrl)}
            navigateToSignIn={goBackToStart}
            navigateToSignUp={goBackToStart}
          />
        ) : null}

        <h1 className={styles.title}>Signing you in…</h1>
        <p className={styles.copy}>Your cards and streak are waiting right where you left them.</p>
        <div className={styles.dots} aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <p className={styles.footer}>One moment — this only takes a second.</p>
      </div>
    </main>
  );
}
