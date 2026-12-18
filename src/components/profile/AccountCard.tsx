"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  Cloud,
  CloudCheck,
  CloudOff,
  Info,
  LoaderCircle,
  LogOut,
  Smartphone,
  TriangleAlert,
} from "lucide-react";

import { SealMark } from "@/components/Brand";
import { cn } from "@/lib/cn";
import { vibrate } from "@/lib/haptics";
import type {
  AuthContextValue,
  AuthUser,
  SignInProvider,
  SyncStatus,
} from "@/lib/types";

import styles from "./ProfileView.module.css";

type AccountCardProps = {
  ready: boolean;
  auth: AuthContextValue;
  sync: { status: SyncStatus; lastSyncedAt: number | null };
  hapticsEnabled: boolean;
};

type Notice = { tone: "info" | "error"; text: string };

const NOT_CONFIGURED_TEXT =
  "Cloud sign-in is not connected yet. Add Clerk keys to switch it on — your progress is still saved on this device.";
const FAILED_TEXT = "We couldn’t start sign-in just now. Please try again.";

function GoogleGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.54-5.17 3.54-8.87Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.88-3c-1.08.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.26v3.09A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.37-2.28V6.63H1.26A12 12 0 0 0 0 12c0 1.94.46 3.77 1.26 5.37l4.01-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.35.61 4.6 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.26 6.63l4.01 3.09C6.22 6.86 8.87 4.75 12 4.75Z"
      />
    </svg>
  );
}

function AppleGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M16.37 12.77c-.03-2.6 2.12-3.85 2.22-3.91-1.21-1.77-3.1-2.01-3.77-2.04-1.6-.16-3.13.94-3.94.94-.82 0-2.07-.92-3.4-.9-1.75.03-3.36 1.02-4.26 2.59-1.82 3.16-.47 7.84 1.3 10.4.86 1.25 1.89 2.65 3.25 2.6 1.31-.05 1.8-.84 3.38-.84 1.58 0 2.02.84 3.4.82 1.4-.03 2.29-1.28 3.15-2.53 1-1.45 1.41-2.85 1.43-2.93-.03-.01-2.74-1.05-2.76-4.2ZM13.78 4.96c.72-.87 1.2-2.08 1.07-3.29-1.03.04-2.28.69-3.02 1.56-.66.77-1.24 2-1.09 3.18 1.15.09 2.32-.58 3.04-1.45Z"
      />
    </svg>
  );
}

function syncPresentation(status: SyncStatus) {
  switch (status) {
    case "synced":
      return {
        icon: <CloudCheck size={15} strokeWidth={2.2} aria-hidden="true" />,
        label: "Saved to your account",
        className: styles.syncSynced,
      };
    case "syncing":
      return {
        icon: <LoaderCircle size={15} strokeWidth={2.2} className={styles.spin} aria-hidden="true" />,
        label: "Saving…",
        className: styles.syncSyncing,
      };
    case "error":
      return {
        icon: <CloudOff size={15} strokeWidth={2.2} aria-hidden="true" />,
        label: "Saved on this device only",
        className: styles.syncError,
      };
    default:
      return {
        icon: <Cloud size={15} strokeWidth={2.2} aria-hidden="true" />,
        label: "Saved on this device",
        className: styles.syncLocal,
      };
  }
}

function initialsFor(user: AuthUser, displayName: string): string {
  const source = displayName.trim() || user.email?.trim() || "K";
  const parts = source.split(/\s+/).filter(Boolean).slice(0, 2);
  const letters = parts
    .map((part) => Array.from(part)[0]?.toUpperCase() ?? "")
    .join("");
  return letters || "K";
}

function UserAvatar({ user, displayName }: { user: AuthUser; displayName: string }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [user.imageUrl]);

  if (user.imageUrl && !failed) {
    return (
      // Clerk/CDN avatars are remote; a plain img avoids Next image host config.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={user.imageUrl}
        alt=""
        width={56}
        height={56}
        referrerPolicy="no-referrer"
        className={styles.avatarImg}
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <span className={styles.avatarInitials} aria-hidden="true">
      {initialsFor(user, displayName)}
    </span>
  );
}

function AccountSkeleton() {
  return (
    <section className={styles.accountCard} aria-busy="true" aria-label="Loading account">
      <div className={styles.skIdentity}>
        <div className={cn("skeleton", styles.skAvatar)} />
        <div className={styles.skStack}>
          <div className={cn("skeleton", styles.skTitle)} />
          <div className={cn("skeleton", styles.skText)} />
        </div>
      </div>
      <div className={styles.skForm}>
        <div className={cn("skeleton", styles.skButton)} />
        <div className={cn("skeleton", styles.skButton)} />
      </div>
    </section>
  );
}

function SignedInCard({
  user,
  sync,
  onSignOut,
  signingOut,
}: {
  user: AuthUser;
  sync: { status: SyncStatus; lastSyncedAt: number | null };
  onSignOut: () => void;
  signingOut: boolean;
}) {
  const displayName = user.name.trim() || user.email?.split("@")[0] || "Kǎ learner";
  const syncView = syncPresentation(sync.status);

  return (
    <section className={styles.accountCard} aria-labelledby="account-title">
      <div className={styles.identity}>
        <div className={styles.avatar}>
          <UserAvatar user={user} displayName={displayName} />
        </div>
        <div className={styles.identityText}>
          <p className={styles.identityKicker}>Signed in</p>
          <h2 id="account-title" className={styles.identityName}>
            {displayName}
          </h2>
          {user.email ? <p className={styles.identityEmail}>{user.email}</p> : null}
        </div>
      </div>

      <div className={styles.accountFoot}>
        <span
          className={cn(styles.syncChip, syncView.className)}
          role="status"
          aria-live="polite"
        >
          {syncView.icon}
          <span>{syncView.label}</span>
        </span>
        <button
          type="button"
          className={styles.signOutButton}
          onClick={onSignOut}
          disabled={signingOut}
          aria-busy={signingOut}
        >
          {signingOut ? (
            <LoaderCircle size={14} className={styles.spin} aria-hidden="true" />
          ) : (
            <LogOut size={14} strokeWidth={2.2} aria-hidden="true" />
          )}
          <span>{signingOut ? "Signing out…" : "Sign out"}</span>
        </button>
      </div>
    </section>
  );
}

export function AccountCard({ ready, auth, sync, hapticsEnabled }: AccountCardProps) {
  const [pending, setPending] = useState<SignInProvider | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignIn(provider: SignInProvider) {
    if (pending) return;
    if (hapticsEnabled) vibrate("tap", true);
    setPending(provider);
    setNotice(null);

    try {
      const result = await auth.signIn(provider);
      if (!result.ok) {
        if (result.error === "not_configured") {
          setNotice({ tone: "info", text: NOT_CONFIGURED_TEXT });
        } else {
          setNotice({ tone: "error", text: FAILED_TEXT });
        }
      }
    } catch {
      setNotice({ tone: "error", text: FAILED_TEXT });
    } finally {
      setPending(null);
    }
  }

  async function handleSignOut() {
    if (signingOut) return;
    if (hapticsEnabled) vibrate("tap", true);
    setSigningOut(true);
    try {
      await auth.signOut();
    } catch {
      /* Keep the account card usable; the provider owns any error UI. */
    } finally {
      setSigningOut(false);
    }
  }

  if (!ready) return <AccountSkeleton />;

  // Without sign-in keys, keep the You tab calm and honest instead of showing
  // account buttons that cannot work. Progress still saves on this device.
  if (!auth.configured) {
    return (
      <section
        className={cn(styles.accountCard, styles.localCard)}
        aria-labelledby="account-title"
      >
        <span className={styles.localIcon} aria-hidden="true">
          <Smartphone size={17} strokeWidth={2.2} />
        </span>
        <div className={styles.localBody}>
          <p className={styles.identityKicker}>On this device</p>
          <h2 id="account-title" className={styles.localTitle}>
            Saved automatically
          </h2>
          <p className={styles.localCopy}>
            Your bank, streak and progress stay in this app. No sign-in needed.
          </p>
        </div>
      </section>
    );
  }

  if (auth.user) {
    return (
      <SignedInCard
        user={auth.user}
        sync={sync}
        onSignOut={() => void handleSignOut()}
        signingOut={signingOut}
      />
    );
  }

  const providers: Array<{
    id: SignInProvider;
    name: string;
    label: string;
    className: string;
    icon: ReactNode;
  }> = [
    {
      id: "google",
      name: "Google",
      label: "Continue with Google",
      className: styles.oauthGoogle,
      icon: <GoogleGlyph />,
    },
    {
      id: "apple",
      name: "Apple",
      label: "Continue with Apple",
      className: styles.oauthApple,
      icon: <AppleGlyph />,
    },
  ];

  return (
    <section className={styles.accountCard} aria-labelledby="account-title">
      <div className={styles.accountIntro}>
        <SealMark size={42} />
        <div className={styles.accountIntroText}>
          <h2 id="account-title" className={styles.accountTitle}>
            Keep your streak safe
          </h2>
          <p className={styles.accountCopy}>
            Sign in to keep your whole bank and pick up on any device.
          </p>
        </div>
      </div>

      <div className={styles.oauthStack}>
        {providers.map((provider) => {
          const isPending = pending === provider.id;
          return (
            <button
              key={provider.id}
              type="button"
              className={cn(styles.oauthButton, provider.className)}
              onClick={() => void handleSignIn(provider.id)}
              disabled={pending !== null}
              aria-busy={isPending}
            >
              <span className={styles.oauthIcon} aria-hidden="true">
                {isPending ? (
                  <LoaderCircle size={17} strokeWidth={2.2} className={styles.spin} />
                ) : (
                  provider.icon
                )}
              </span>
              <span>{isPending ? `Opening ${provider.name}…` : provider.label}</span>
            </button>
          );
        })}
      </div>

      {notice ? (
        <div
          className={cn(
            styles.inlineNotice,
            notice.tone === "error" ? styles.noticeError : styles.noticeInfo,
          )}
          role="status"
          aria-live="polite"
        >
          {notice.tone === "error" ? (
            <TriangleAlert size={15} strokeWidth={2.2} aria-hidden="true" />
          ) : (
            <Info size={15} strokeWidth={2.2} aria-hidden="true" />
          )}
          <span>{notice.text}</span>
        </div>
      ) : null}

      <p className={styles.deviceCaption}>
        <Smartphone size={14} strokeWidth={2.1} aria-hidden="true" />
        <span>Playing on this device — progress saves automatically.</span>
      </p>
    </section>
  );
}
