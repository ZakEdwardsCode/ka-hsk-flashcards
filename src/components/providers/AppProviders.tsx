import type { ReactNode } from "react";
import { ClerkProvider } from "@clerk/nextjs";

import { ClerkAuthBridge, LocalAuthProvider } from "@/components/providers/AuthProvider";
import { KaProvider } from "@/components/providers/KaProvider";

/**
 * Server component: decides once per request whether Clerk is configured.
 * Without keys the page never mounts ClerkProvider (so Clerk keyless mode is
 * not triggered) and the app runs fully local-first.
 */
export function AppProviders({ children }: { children: ReactNode }) {
  const publishableKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim();

  if (!publishableKey) {
    return (
      <LocalAuthProvider>
        <KaProvider>{children}</KaProvider>
      </LocalAuthProvider>
    );
  }

  return (
    <ClerkProvider publishableKey={publishableKey}>
      <ClerkAuthBridge>
        <KaProvider>{children}</KaProvider>
      </ClerkAuthBridge>
    </ClerkProvider>
  );
}
