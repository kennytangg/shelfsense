import { redirect } from "next/navigation";
/** Alerts live on the dashboard; this keeps saved links working. */
export default function Page() {
  redirect("/#alerts");
}
