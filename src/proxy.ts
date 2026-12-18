import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";

/**
 * Next.js 16 uses `proxy.ts` for middleware. Clerk only runs when both keys are
 * configured; otherwise every request passes straight through so the app stays
 * fully playable without environment variables.
 */
const clerkEnabled = Boolean(
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim() &&
    process.env.CLERK_SECRET_KEY?.trim(),
);

const clerkProxy = clerkEnabled ? clerkMiddleware() : null;

export default function proxy(request: NextRequest, event: NextFetchEvent) {
  if (!clerkProxy) return NextResponse.next();
  return clerkProxy(request, event);
}

export const config = {
  matcher: [
    // Skip Next internals and static files (images, fonts, audio, icons...).
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|otf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|mp3|wav|ogg|m4a|json)).*)",
    // Always run for API routes and Clerk's own frontend API routes.
    "/(api|trpc)(.*)",
    "/__clerk/(.*)",
  ],
};
