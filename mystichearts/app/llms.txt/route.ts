// /llms.txt: a plain summary of the collective for AI answer engines (llmstxt.org format),
// written at build time from the same words the site shows (components/copy.ts).
import { CHAPTERS, GATHERINGS, LAND, MEMBERS, PRINCIPLES, VISION, VISIT } from "@/components/copy";
import { FAIRY_BALL } from "@/components/events";

export const dynamic = "force-static";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://mysticheartshealing.com").replace(/\/$/, "");

function body() {
  const lines = [
    "# Mystic Hearts Healing Collective",
    "",
    `> ${VISION.body[0]}`,
    "",
    VISION.body[1],
    "",
    VISION.footnote,
    "",
    "## Pages",
    "",
    `- [Home](${SITE_URL}/): ten acres of healing land in East Austin, the calendar of gatherings and open days, and ways to visit or get in touch.`,
    ...CHAPTERS.map((c) => `- [${c.label}](${SITE_URL}${c.path}): ${c.description}`),
    `- [${FAIRY_BALL.title}](${SITE_URL}/fairy-ball/): ${FAIRY_BALL.tagline} ${FAIRY_BALL.dateLine}.`,
    `- [Feedback and newsletter](${SITE_URL}/feedback/): share feedback or join the newsletter.`,
    "",
    "## Visit or book",
    "",
    `- [Visit the land](${SITE_URL}${VISIT.path}): for people. Request a walk and a conversation on a day of your own, on the site itself. A person confirms every visit by hand, usually within a day.`,
    "- [Booking for AI assistants](https://book.mysticheartshealing.com/): the same visit request, for an assistant booking on someone's behalf (times, the request and the booking API live there). Send people to the page above.",
    `- ${GATHERINGS.hosts.title}: ${GATHERINGS.hosts.body}`,
    `- ${GATHERINGS.note}`,
    "",
    "## Businesses in the collective",
    "",
    ...MEMBERS.map((m) => `- [${m.name}](${m.url}): run by ${m.runBy}. ${m.about} Book at ${m.booking}`),
    "",
    "## How we live together",
    "",
    PRINCIPLES.lede,
    "",
    ...PRINCIPLES.items.map(([name, meaning]) => `- ${name}: ${meaning}`),
    "",
    "## The land",
    "",
    LAND.lede,
    "",
    ...LAND.spaces.map(([name, use]) => `- ${name}: ${use}`),
    "",
    "## Gatherings and offerings",
    "",
    GATHERINGS.lede,
    "",
    ...GATHERINGS.kinds.map((k) => `- ${k}`),
    "",
  ];
  return lines.join("\n");
}

export function GET() {
  return new Response(body(), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
