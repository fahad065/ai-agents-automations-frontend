import { redirect } from "next/navigation";

// Runs now live inside each service (My Services → the service → Runs).
export default function Page() {
  redirect("/dashboard/modules");
}
