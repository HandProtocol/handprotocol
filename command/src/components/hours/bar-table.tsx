import type { Bar } from "@/lib/hours/queries";

/*
  A single-series bar chart that is also its own table view: each row has the
  label, the value as text, and an amber bar scaled to the largest row. One
  hue, one series, so no legend; the caption names the measure. Hovering a
  bar shows its exact value (native title tooltip).
*/

export function BarTable<T extends Bar>({
  caption,
  bars,
  format,
  extra,
  emptyText = "Nothing in this range.",
}: {
  caption: string;
  bars: T[];
  format: (v: number) => string;
  extra?: { header: string; cell: (bar: T) => string }[];
  emptyText?: string;
}) {
  const max = Math.max(0, ...bars.map((b) => b.value));
  if (!bars.length || max === 0) {
    return <p className="text-sm text-[var(--ink-dim)]">{emptyText}</p>;
  }
  return (
    <table className="w-full border-separate border-spacing-y-1 text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">Name</th>
          <th scope="col">Value</th>
          {extra?.map((x) => (
            <th key={x.header} scope="col">
              {x.header}
            </th>
          ))}
          <th scope="col">Bar</th>
        </tr>
      </thead>
      <tbody>
        {bars.map((b) => (
          <tr key={b.key} className="align-middle">
            <th
              scope="row"
              className="max-w-[14rem] truncate pr-3 text-left font-normal text-[var(--ink)]"
              title={b.label}
            >
              {b.label}
            </th>
            <td className="whitespace-nowrap pr-3 text-right font-mono text-xs tabular-nums text-[var(--ink)]">
              {format(b.value)}
            </td>
            {extra?.map((x) => (
              <td
                key={x.header}
                className="hidden whitespace-nowrap pr-3 text-right font-mono text-xs tabular-nums text-[var(--ink-dim)] sm:table-cell"
              >
                {x.cell(b)}
              </td>
            ))}
            <td className="w-[45%] min-w-[5rem]">
              <div
                className="h-2.5 rounded-r-[4px] bg-[var(--amber)]"
                style={{ width: `${Math.max(1.5, (100 * b.value) / max)}%` }}
                title={`${b.label}: ${format(b.value)}`}
              />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function StatTile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="panel p-5">
      <p className="display-eyebrow">{label}</p>
      <p className="mt-3 text-3xl font-medium tabular-nums text-[var(--ink)]">{value}</p>
      {note ? <p className="mt-1 text-xs text-[var(--ink-dim)]">{note}</p> : null}
    </div>
  );
}

export function Panel({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="panel space-y-4 p-5" aria-label={title}>
      <header className="space-y-1">
        <h2 className="text-base font-medium text-[var(--ink)]">{title}</h2>
        {note ? <p className="text-xs text-[var(--ink-dim)]">{note}</p> : null}
      </header>
      {children}
    </section>
  );
}
