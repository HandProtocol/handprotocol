import Link from "next/link";
import { format, formatDistanceToNow } from "date-fns";
import {
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  MessageSquareText,
  Radio,
  UsersRound,
  Building2,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { GRANT_TONE, BIZ_TONE, type StatusTone } from "@/lib/status-tone";
import {
  dayLabel,
  money,
  type DashboardData,
  type DashboardSummary,
} from "@/lib/dashboard/summary";
import { StatusChip } from "@/components/kanban/status-chip";
import { BizStatusChip } from "@/components/develop/status-chip";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/states/empty-state";

/*
  Dashboard home (DESIGN.md "Home desk"). Read order: what is waiting on
  the operator, then the deadlines, then the at-a-glance numbers and the
  two pipelines, then the recent streams. Pure view: the page passes the
  data it fetched and the summary; the dev design preview passes fixtures.
*/

const TONE_VAR: Record<StatusTone, string> = {
  idle: "var(--status-idle)",
  yours: "var(--status-yours)",
  theirs: "var(--status-theirs)",
  live: "var(--status-live)",
  won: "var(--status-won)",
  ended: "var(--status-ended)",
};

const GRANT_LABEL: Record<string, string> = {
  discovery: "Discovery",
  drafting: "Drafting",
  submitted: "Submitted",
  awarded: "Awarded",
  declined: "Declined",
  withdrawn: "Withdrawn",
};

const BIZ_LABEL: Record<string, string> = {
  prospect: "Prospect",
  built: "Demo built",
  contacted: "Contacted",
  interested: "Interested",
  closed: "Closed",
  passed: "Passed",
};

function pageHref(path: string): string {
  return path === "/"
    ? "https://handprotocol.org/"
    : `https://handprotocol.org${path}`;
}

function ModuleHeader({
  id,
  title,
  href,
  linkLabel,
  count,
}: {
  id: string;
  title: string;
  href?: string;
  linkLabel?: string;
  count?: number;
}) {
  return (
    <header className="flex items-center justify-between gap-4">
      <h2 id={id} className="flex items-baseline gap-2 text-sm font-medium text-[var(--ink)]">
        {title}
        {typeof count === "number" && (
          <span className="text-xs font-normal tabular-nums text-[var(--ink-dim)]">
            {count}
          </span>
        )}
      </h2>
      {href && (
        <Link
          href={href}
          className="inline-flex items-center gap-1 rounded text-xs text-[var(--amber-soft)] transition-colors hover:text-[var(--ink)] max-sm:-mr-2 max-sm:min-h-11 max-sm:px-2"
        >
          {linkLabel}
          <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      )}
    </header>
  );
}

/** A stacked bar of statuses, then a legend that pairs each hue with its word. */
function PipelineBar({
  label,
  segments,
}: {
  label: string;
  segments: { key: string; label: string; count: number; tone: StatusTone }[];
}) {
  const total = segments.reduce((n, s) => n + s.count, 0);
  return (
    <figure className="space-y-2.5">
      <figcaption className="flex items-baseline justify-between text-xs">
        <span className="italic text-[var(--ink-dim)]">{label}</span>
        <span className="tabular-nums text-[var(--ink-dim)]">{total} total</span>
      </figcaption>
      <div
        className="flex h-2 gap-px overflow-hidden rounded-full bg-[var(--hover)]"
        role="img"
        aria-label={`${label}: ${segments
          .filter((s) => s.count > 0)
          .map((s) => `${s.count} ${s.label}`)
          .join(", ") || "none yet"}`}
      >
        {total > 0 &&
          segments
            .filter((s) => s.count > 0)
            .map((s, i) => (
              <span
                key={s.key}
                className="meter-in h-full"
                style={
                  {
                    flexGrow: s.count,
                    background: TONE_VAR[s.tone],
                    "--i": i,
                  } as React.CSSProperties
                }
              />
            ))}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {segments.map((s) => (
          <li
            key={s.key}
            className={cn(
              "inline-flex items-center gap-1.5",
              s.count === 0 ? "text-[var(--ink-dim)]" : "text-[var(--ink-2)]",
            )}
          >
            <span
              aria-hidden
              className="h-1.5 w-1.5 rounded-full"
              style={{ background: TONE_VAR[s.tone], opacity: s.count === 0 ? 0.4 : 1 }}
            />
            {s.label}
            <span className="tabular-nums text-[var(--ink)]">{s.count}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

function Glance({
  href,
  label,
  value,
  detail,
  icon: Icon,
  live,
}: {
  href: string;
  label: string;
  value: number;
  detail: string;
  icon: React.ElementType;
  live?: boolean;
}) {
  return (
    <Link
      href={href}
      className="group flex flex-col gap-1 rounded-md p-3 transition-colors hover:bg-[var(--hover)]"
    >
      <span className="flex items-center gap-2 text-xs italic text-[var(--ink-dim)]">
        <Icon className="h-3.5 w-3.5 not-italic" aria-hidden />
        {label}
        {live && value > 0 && (
          <span
            aria-hidden
            className="live-dot ml-auto h-1.5 w-1.5 rounded-full bg-[var(--status-live)]"
          />
        )}
      </span>
      <span className="text-[28px] font-semibold leading-none tracking-[-0.025em] tabular-nums text-[var(--ink)]">
        {value}
      </span>
      <span className="truncate text-xs text-[var(--ink-dim)] group-hover:text-[var(--ink-2)]">
        {detail}
      </span>
    </Link>
  );
}

export function DashboardView({
  data,
  summary,
  today,
}: {
  data: DashboardData;
  summary: DashboardSummary;
  today: Date;
}) {
  const { pins, publicVisits, reciprocateGroups } = data;
  const s = summary;

  return (
    <div className="space-y-6">
      <PageHeader
        lead="Home desk"
        eyebrow={format(today, "EEEE, MMM d")}
        title="What needs attention now"
        intro="Your moves first, then deadlines, the two pipelines and what came in from the public site."
      />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        {/* Left: the operator's moves, then deadlines */}
        <div className="space-y-5">
          <section
            aria-labelledby="needs-heading"
            className="panel rise-in space-y-3 p-4 sm:p-5"
            style={{ "--i": 0 } as React.CSSProperties}
          >
            <ModuleHeader
              id="needs-heading"
              title="Needs you"
              count={s.needsYou.length}
            />
            {s.needsYou.length === 0 ? (
              <EmptyState
                compact
                icon={CheckCircle2}
                title="Nothing is waiting on you."
                body="Deadlines inside a week, feedback to triage, projects at your step and access requests land here."
              />
            ) : (
              <ol className="divide-y divide-[var(--hairline)]">
                {s.needsYou.map((item) => (
                  <li key={item.key}>
                    <Link href={item.href} className="row-link py-2.5">
                      <span
                        aria-hidden
                        className={cn(
                          "h-2 w-2 shrink-0 rounded-full",
                          item.urgent
                            ? "bg-[var(--status-yours)] shadow-[0_0_10px_var(--amber-glow)]"
                            : "border border-[var(--status-yours)]",
                        )}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-[var(--ink)]">
                          {item.title}
                        </span>
                        <span className="block truncate text-xs text-[var(--ink-dim)]">
                          {item.detail}
                        </span>
                      </span>
                      <span
                        className={cn(
                          "flex shrink-0 items-baseline gap-1.5 text-xs tabular-nums",
                          item.urgent ? "text-[var(--amber-soft)]" : "text-[var(--ink-2)]",
                        )}
                      >
                        {item.urgent && <span className="italic">Urgent</span>}
                        {item.value}
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section
            aria-labelledby="deadline-heading"
            className="panel rise-in space-y-3 p-4 sm:p-5"
            style={{ "--i": 1 } as React.CSSProperties}
          >
            <ModuleHeader
              id="deadline-heading"
              title="Deadlines"
              count={s.upcoming.length}
              href="/deadlines"
              linkLabel="Full calendar"
            />
            {s.upcoming.length === 0 ? (
              <EmptyState
                compact
                icon={CalendarClock}
                title="Nothing due in the next weeks."
                body="Grants with a deadline show here, nearest first."
              />
            ) : (
              <ul className="divide-y divide-[var(--hairline)]">
                {s.upcoming.map((grant) => {
                  const urgent = grant.daysOut <= 7;
                  return (
                    <li key={grant.id}>
                      <Link href={`/grants/${grant.slug}`} className="row-link">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm text-[var(--ink)]">
                            {grant.name}
                          </span>
                          <span className="block truncate text-xs text-[var(--ink-dim)]">
                            {grant.funder_name ?? "Unattached"}
                          </span>
                        </span>
                        <span className="hidden sm:inline-flex">
                          <StatusChip status={grant.status} />
                        </span>
                        <span
                          className={cn(
                            "w-16 shrink-0 text-right text-xs tabular-nums",
                            urgent ? "text-[var(--amber-soft)]" : "text-[var(--ink-2)]",
                          )}
                          title={grant.deadline ?? undefined}
                        >
                          {dayLabel(grant.daysOut)}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        {/* Right: at a glance, then the pipelines */}
        <div className="space-y-5">
          <section
            aria-label="At a glance"
            className="panel rise-in grid grid-cols-2 gap-px overflow-hidden p-1"
            style={{ "--i": 2 } as React.CSSProperties}
          >
            <Glance
              href="/feedback"
              label="Feedback open"
              value={s.openPins.length}
              detail={`${pins.length} notes captured`}
              icon={MessageSquareText}
            />
            <Glance
              href="/projects"
              label="Projects moving"
              value={s.activeProjects.length}
              detail={`${s.liveSites.length} live site${s.liveSites.length === 1 ? "" : "s"}`}
              icon={Building2}
            />
            <Glance
              href="/reciprocates"
              label="Reciprocates active"
              value={s.activeReciprocates.length}
              detail={`${reciprocateGroups.length} group${reciprocateGroups.length === 1 ? "" : "s"} tracked`}
              icon={UsersRound}
            />
            <Glance
              href="/public"
              label="Public interest"
              value={s.publicVisitCount}
              detail="Recent high-value visits"
              icon={Radio}
              live
            />
          </section>

          <section
            aria-labelledby="funding-heading"
            className="panel rise-in space-y-5 p-4 sm:p-5"
            style={{ "--i": 3 } as React.CSSProperties}
          >
            <ModuleHeader
              id="funding-heading"
              title="Funding"
              href="/grants"
              linkLabel="Pipeline"
            />
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4">
              {[
                { label: "Active grants", value: String(s.activeGrants.length) },
                { label: "Expected", value: money(s.expected) },
                { label: "Awarded", value: money(s.totalAwarded), won: true },
                { label: "Funders", value: String(s.funderCount) },
              ].map((stat) => (
                <div key={stat.label} className="min-w-0">
                  <dt className="text-xs italic text-[var(--ink-dim)]">{stat.label}</dt>
                  <dd
                    className={cn(
                      "mt-0.5 truncate text-lg font-semibold tracking-[-0.015em] tabular-nums",
                      stat.won ? "text-[var(--status-won-ink)]" : "text-[var(--ink)]",
                    )}
                  >
                    {stat.value}
                  </dd>
                </div>
              ))}
            </dl>
            <PipelineBar
              label="Grants by status"
              segments={s.grantPipeline.map((p) => ({
                key: p.status,
                label: GRANT_LABEL[p.status] ?? p.status,
                count: p.count,
                tone: GRANT_TONE[p.status],
              }))}
            />
            <PipelineBar
              label="Projects by status"
              segments={s.projectPipeline.map((p) => ({
                key: p.status,
                label: BIZ_LABEL[p.status] ?? p.status,
                count: p.count,
                tone: BIZ_TONE[p.status],
              }))}
            />
          </section>
        </div>
      </div>

      {/* Streams. All three empty: one quiet row, not three dashed boxes. */}
      {pins.length === 0 && s.recentProjects.length === 0 && publicVisits.length === 0 ? (
        <section
          aria-labelledby="streams-heading"
          className="panel rise-in flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
          style={{ "--i": 4 } as React.CSSProperties}
        >
          <div className="min-w-0">
            <h2 id="streams-heading" className="text-sm font-medium text-[var(--ink)]">
              Nothing has come in yet.
            </h2>
            <p className="mt-0.5 text-xs text-[var(--ink-dim)]">
              Public feedback, new projects and public visits show here as they arrive.
            </p>
          </div>
          <nav aria-label="Streams" className="flex flex-wrap gap-x-4 gap-y-1">
            {[
              { href: "/feedback", label: "Feedback" },
              { href: "/projects", label: "Projects" },
              { href: "/public", label: "Public signals" },
            ].map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className="inline-flex items-center gap-1 rounded text-xs text-[var(--amber-soft)] transition-colors hover:text-[var(--ink)] max-sm:min-h-11"
              >
                {l.label}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            ))}
          </nav>
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <section
            aria-labelledby="feedback-heading"
            className="panel rise-in space-y-3 p-4 sm:p-5"
            style={{ "--i": 4 } as React.CSSProperties}
          >
            <ModuleHeader id="feedback-heading" title="Recent feedback" href="/feedback" linkLabel="Triage" />
            {pins.length === 0 ? (
              <EmptyState compact title="No public notes yet." body="Notes left with the feedback widget on the public site land here." />
            ) : (
              <ul className="divide-y divide-[var(--hairline)]">
                {pins.slice(0, 4).map((pin) => (
                  <li key={pin.id}>
                    <Link href="/feedback" className="row-link items-start py-2.5">
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-sm text-[var(--ink)]">{pin.comment}</span>
                        <span className="mt-0.5 block truncate text-xs text-[var(--ink-dim)]">
                          {pin.page_title ?? pin.page_url}
                        </span>
                      </span>
                      {pin.status === "resolved" && (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-won)]" aria-label="Resolved" />
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            aria-labelledby="projects-heading"
            className="panel rise-in space-y-3 p-4 sm:p-5"
            style={{ "--i": 5 } as React.CSSProperties}
          >
            <ModuleHeader id="projects-heading" title="Recent projects" href="/projects" linkLabel="Open projects" />
            {s.recentProjects.length === 0 ? (
              <EmptyState compact title="No projects are tracked yet." body="Add an outreach lead from Projects to start the board." />
            ) : (
              <ul className="divide-y divide-[var(--hairline)]">
                {s.recentProjects.map((project) => (
                  <li key={project.id}>
                    <Link href={`/projects/${project.slug}`} className="row-link">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-[var(--ink)]">{project.name}</span>
                        <span className="block truncate text-xs text-[var(--ink-dim)]">
                          {project.campaign?.name ??
                            ([project.city, project.category].filter(Boolean).join(" · ") || "Project")}
                        </span>
                      </span>
                      <BizStatusChip status={project.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            aria-labelledby="public-heading"
            className="panel rise-in space-y-3 p-4 sm:p-5"
            style={{ "--i": 6 } as React.CSSProperties}
          >
            <ModuleHeader id="public-heading" title="Public signals" href="/public" linkLabel="Details" />
            {publicVisits.length === 0 ? (
              <EmptyState compact title="No public visits captured yet." body="Visits to key public pages show here, newest first." />
            ) : (
              <ul className="divide-y divide-[var(--hairline)]">
                {publicVisits.slice(0, 5).map((visit) => (
                  <li key={visit.id}>
                    <a href={pageHref(visit.page_path)} target="_blank" rel="noreferrer" className="row-link">
                      <span className="min-w-0 flex-1 truncate text-sm text-[var(--ink)]">{visit.page_label}</span>
                      <span className="shrink-0 text-xs tabular-nums text-[var(--ink-dim)]">
                        {formatDistanceToNow(new Date(visit.created_at), { addSuffix: true })}
                      </span>
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[var(--ink-dim)]" aria-label="Opens the public site in a new tab" />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
