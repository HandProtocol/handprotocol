import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import {
  designPreviewAllowed,
  isDesignPreviewPath,
} from "@/lib/dev/design-preview";

/*
  Next.js 16 calls this Proxy (formerly Middleware). Convention is a single
  proxy.ts at src/ root. See node_modules/next/dist/docs/01-app/01-getting-started/16-proxy.md.

  /dev/* (the design preview) answers a true 404 here unless the preview is
  allowed; past this point the (dashboard) loading screen would start a 200
  stream before the page's own notFound() runs.
*/
export async function proxy(request: NextRequest) {
  if (isDesignPreviewPath(request.nextUrl.pathname) && !designPreviewAllowed()) {
    return new NextResponse("Not found", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  return updateSession(request);
}

export const config = {
  matcher: [
    /*
      Match all request paths except for the ones starting with:
      - _next/static (static files)
      - _next/image (image optimization files)
      - favicon.ico
      - loading.html and the public /models/ directory (loader assets)
      Image, font, and asset extensions also skipped.
    */
    "/((?!_next/static|_next/image|favicon.ico|loading.html|models|.*\\.(?:svg|png|jpg|jpeg|gif|webp|glb|woff|woff2|ttf)$).*)",
  ],
};
