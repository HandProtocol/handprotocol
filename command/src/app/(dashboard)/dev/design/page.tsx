import { notFound } from "next/navigation";

import { designPreviewEnabled } from "@/lib/dev/design-preview";

/*
  Dev-only design preview: the populated dashboard, grant kanban, project
  board and live-sites table on made-up fixtures.

  Three locks:
  1. `process.env.NODE_ENV !== "production"` written literally, so the
     bundler inlines it at build time and drops the whole branch, the
     dynamic import with it, from a production build. Starting that build
     with NODE_ENV=development changes nothing.
  2. designPreviewEnabled(): COMMAND_DESIGN_PREVIEW=1 must also be set.
  3. src/proxy.ts answers /dev/* with a real 404 under the same checks,
     before the (dashboard) loading screen can start a 200 stream.
*/
export const dynamic = "force-dynamic";

export default async function DesignPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  if (process.env.NODE_ENV !== "production") {
    if (designPreviewEnabled()) {
      const { DesignPreview } = await import("./preview");
      return <DesignPreview searchParams={searchParams} />;
    }
  }
  notFound();
}
