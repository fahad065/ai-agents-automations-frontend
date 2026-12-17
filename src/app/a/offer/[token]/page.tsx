import type { Metadata } from "next";
import { OfferPage } from "@/components/appt/offer-page";

// A waitlist client opens this from a "slot just opened" message. First tap wins.
export const metadata: Metadata = { title: "A slot opened", robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <OfferPage token={token} />;
}
