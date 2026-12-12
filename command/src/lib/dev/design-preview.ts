/*
  Dev-only design preview (/dev/design): the dashboard, kanban and tables
  rendered with made-up fixtures so populated states can be screenshotted
  without a database or a signed-in profile.

  Two locks, both required: a non-production build AND an explicit flag.
  `next build` / `next start` and Netlify always run with
  NODE_ENV=production, so the route is a 404 there whatever the flag says.
*/
export function designPreviewEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.NODE_ENV !== "production" && env.COMMAND_DESIGN_PREVIEW === "1";
}
