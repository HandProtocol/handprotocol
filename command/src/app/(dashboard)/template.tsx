/*
  Re-mounts on every dashboard navigation, so each screen arrives with the
  same short rise (globals.css .page-enter; off under reduced motion).
*/
export default function DashboardTemplate({
  children,
}: {
  children: React.ReactNode;
}) {
  return <div className="page-enter">{children}</div>;
}
