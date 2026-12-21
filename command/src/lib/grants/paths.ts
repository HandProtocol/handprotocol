/*
  HAND Command Center, grant filesystem helpers.
  The markdown source-of-truth lives at funding/grants/<slug>.md relative
  to the repo root, which is one directory above the command/ project.
*/
import path from "node:path";

// Resolve the repo root from the command/ Next.js project. process.cwd()
// is the project root during `next dev`, `next build`, and `tsx scripts/`.
export function repoRoot(): string {
  return path.resolve(process.cwd(), "..");
}

export function grantsDir(): string {
  return path.join(repoRoot(), "funding", "grants");
}

// A grant slug is lower-case kebab (see slug.ts). Anything else, such as
// "../x" or "_template", is refused so a slug can never leave funding/grants.
export const GRANT_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

export function grantMarkdownPath(slug: string): string {
  if (!GRANT_SLUG_RE.test(slug)) {
    throw new Error("Not a grant slug");
  }
  return path.join(grantsDir(), `${slug}.md`);
}

// Relative path stored on command.grants.markdown_path. Always uses
// forward slashes, even on Windows, so the value is portable.
export function grantMarkdownRelPath(slug: string): string {
  return `funding/grants/${slug}.md`;
}
