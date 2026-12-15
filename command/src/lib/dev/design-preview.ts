/*
  Dev-only design preview (/dev/design): the dashboard, kanban and tables
  rendered with made-up fixtures so populated states can be screenshotted
  without a database or a signed-in profile.

  Two locks, both required: a non-production build AND an explicit flag.
  designPreviewEnabled() reads env at run time so it can be unit-tested;
  on its own it would honour NODE_ENV=development set on a production
  build. So every caller also checks `process.env.NODE_ENV` literally (see
  designPreviewAllowed below, the page and src/proxy.ts): Next inlines that
  at build time, which makes a production build a 404 whatever the run-time
  env says. scripts/check-no-preview-in-build.mjs proves it on .next/.
*/
export function designPreviewEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.NODE_ENV !== "production" && env.COMMAND_DESIGN_PREVIEW === "1";
}

/* Build-time lock first (inlined by the bundler), then the run-time flag. */
export function designPreviewAllowed(): boolean {
  if (process.env.NODE_ENV === "production") return false;
  return designPreviewEnabled();
}

/* Paths the preview lives under; the proxy 404s them unless allowed. */
export function isDesignPreviewPath(pathname: string): boolean {
  return pathname === "/dev" || pathname.startsWith("/dev/");
}
