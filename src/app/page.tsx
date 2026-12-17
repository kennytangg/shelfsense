import { redirect } from "next/navigation";
import { DashboardView } from "@/components/dashboard";
import { isShelfStatus } from "@/components/shelf-summary";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; status?: string }>;
}) {
  const { view, status } = await searchParams;
  // Links saved while the alerts list was a view of this page.
  if (view === "attention") redirect("/#alerts");
  return <DashboardView status={isShelfStatus(status) ? status : ""} />;
}
