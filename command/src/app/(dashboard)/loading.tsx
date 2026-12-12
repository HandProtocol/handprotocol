/*
  Skeleton in the real layout while a dashboard screen loads: the
  PageHeader shape, then 36px rows on the hover fill. `.skeleton` breathes
  slowly and holds still under reduced motion (globals.css).
*/
export default function DashboardLoading() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading">
      <div className="space-y-2.5 border-b border-[var(--hairline)] pb-5">
        <div className="skeleton h-3 w-36" />
        <div className="skeleton h-7 w-72 max-w-full" />
        <div className="skeleton h-3.5 w-[28rem] max-w-full" />
      </div>
      <div className="panel divide-y divide-[var(--hairline)] px-4">
        {Array.from({ length: 7 }).map((_, i) => (
          <div key={i} className="flex h-9 items-center gap-4">
            <div className="skeleton h-3" style={{ width: `${28 + ((i * 13) % 22)}%` }} />
            <div className="skeleton ml-auto h-3 w-16" />
          </div>
        ))}
      </div>
      <span className="sr-only">Loading</span>
    </div>
  );
}
