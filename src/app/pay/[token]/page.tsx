import type { Metadata } from "next";
import { Suspense } from "react";
import { PayPage } from "@/components/pay/pay-page";

// A business's customer opens this from a payment reminder email (Invoice &
// Payment Reminders Assistant). No login: the long random link is the key.
// Never indexed by search engines.
export const metadata: Metadata = { title: "Invoices due", robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <Suspense><PayPage token={token} /></Suspense>;
}
