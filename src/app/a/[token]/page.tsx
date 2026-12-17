import type { Metadata } from "next";
import { Suspense } from "react";
import { AppointmentPage } from "@/components/appt/appointment-page";

// A business's client opens this from an appointment reminder (Appointment
// Reminders & Waitlist Automation). No login: the long random link is the key.
export const metadata: Metadata = { title: "Your appointment", robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <Suspense><AppointmentPage token={token} /></Suspense>;
}
