import { AlertsView } from "@/components/alerts-view";
import { isAlertTab } from "@/components/alert-rows";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>;
}) {
  const { show } = await searchParams;
  return <AlertsView tab={isAlertTab(show) ? show : "open"} />;
}
