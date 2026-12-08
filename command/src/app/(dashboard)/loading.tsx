/*
  Skeleton in the real layout while a dashboard screen loads: a page header
  and 36px rows on the hover fill. The pulse stops under reduced motion.
*/
export default function DashboardLoading() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading">
      <div className="space-y-3">
        <div className="h-3 w-40 rounded bg-[rgba(245,239,225,0.06)] motion-safe:animate-pulse" />
        <div className="h-7 w-64 rounded bg-[rgba(245,239,225,0.06)] motion-safe:animate-pulse" />
      </div>
      <div className="panel divide-y divide-[rgba(245,239,225,0.06)]">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="flex h-9 items-center gap-4 px-4">
            <div className="h-3 w-1/3 rounded bg-[rgba(245,239,225,0.04)] motion-safe:animate-pulse" />
            <div className="h-3 w-1/6 rounded bg-[rgba(245,239,225,0.04)] motion-safe:animate-pulse" />
          </div>
        ))}
      </div>
      <span className="sr-only">Loading</span>
    </div>
  );
}
