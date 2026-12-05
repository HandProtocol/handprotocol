import { NextResponse, type NextRequest } from "next/server";

/*
  Signed-out invite handling, kept out of the invite page on purpose.

  Next 16 forbids cookie writes while a Server Component renders, so the
  page at /auth/invite/<code> must never call cookies().set/delete. The
  cookie is written here instead, from the proxy (a place where writes are
  allowed), on the redirect that sends a signed-out invitee to sign-in.

  Two carriers for the code, on purpose:
   - `next=/auth/invite/<code>` on the login URL. Password sign-in honours it
     and returns the visitor to the invite page, which redeems.
   - the `pending_invite` cookie, read by /auth/callback for flows that come
     back without `next` (magic link or OAuth). The callback clears it.
*/

export const PENDING_INVITE_COOKIE = "pending_invite";

const INVITE_PATH = /^\/auth\/invite\/([^/]+)\/?$/;

/** The invite code in a /auth/invite/<code> path, or null. */
export function inviteCodeFromPath(pathname: string): string | null {
  const match = INVITE_PATH.exec(pathname);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

/** Relative sign-in URL that brings the visitor back to the invite. */
export function inviteLoginPath(code: string): string {
  return `/auth/login?next=${encodeURIComponent(`/auth/invite/${code}`)}`;
}

/**
  For a signed-out request to /auth/invite/<code>: a redirect to sign-in that
  also carries the code in the `pending_invite` cookie. Null for any other path.
*/
export function signedOutInviteRedirect(
  request: NextRequest,
): NextResponse | null {
  const code = inviteCodeFromPath(request.nextUrl.pathname);
  if (!code) return null;
  const url = request.nextUrl.clone();
  url.pathname = "/auth/login";
  url.search = "";
  url.searchParams.set("next", `/auth/invite/${code}`);
  const response = NextResponse.redirect(url);
  response.cookies.set(PENDING_INVITE_COOKIE, code, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 30, // 30 minutes to complete sign-in
  });
  return response;
}
