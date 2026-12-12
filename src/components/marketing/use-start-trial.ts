"use client";

// "Start free trial" on an agent's / automation's marketing page — the same
// flow chatbots use (chatbot-detail-page.tsx handleGetStarted):
//   logged out → signup (or login) with ?redirect=<this page>?autostart=1&tier=X
//             → back here signed in → the trial starts on its own
//   logged in  → POST /userservices/subscribe {serviceId, tier}
//             → the service's own page (/dashboard/modules/:id) to set it up
//               (AI key, settings…). Already subscribed → that page.

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import api from "@/lib/api";

export type TrialTier = "basic" | "pro";

export function useStartTrial(service: { _id: string; name: string; slug: string } | null, basePath: string, isAuthenticated: boolean) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [starting, setStarting] = useState(false);
  const fired = useRef(false);
  // Snapshot once: the effect below strips ?autostart from the URL before
  // the subscribe call finishes, and the page must stay hidden meanwhile.
  const [wasAutostart] = useState(() => searchParams.get("autostart") === "1");
  const [timedOut, setTimedOut] = useState(false);

  const startTrial = async (tier: TrialTier = "basic") => {
    if (!service) return;
    if (!isAuthenticated) {
      const back = `${basePath}/${service.slug}?autostart=1&tier=${tier}`;
      router.push(`/auth/signup?redirect=${encodeURIComponent(back)}`);
      return;
    }
    setStarting(true);
    try {
      const res = await api.post("/userservices/subscribe", { serviceId: service._id, name: service.name, tier });
      const created = res.data?.data || res.data;
      toast.success("30-day free trial started — let's set it up");
      router.push(created?._id ? `/dashboard/modules/${created._id}` : "/dashboard/modules");
    } catch (e) {
      const err = e as { response?: { data?: { message?: string } } };
      const msg: string = err?.response?.data?.message || "Couldn't start the free trial";
      if (/already have/i.test(msg)) {
        // Open the one they already have instead of a dead end.
        try {
          const mine = await api.get("/userservices/my");
          const list = mine.data?.data || mine.data || [];
          const existing = list.find((m: { _id: string; serviceId?: string | { _id: string } }) => String(typeof m.serviceId === "object" ? m.serviceId._id : m.serviceId) === String(service._id));
          toast.info("You already have this service — opening it");
          router.push(existing?._id ? `/dashboard/modules/${existing._id}` : "/dashboard/modules");
          return;
        } catch { /* fall through */ }
      }
      toast.error(msg);
      setStarting(false);
    }
  };

  useEffect(() => {
    if (fired.current || searchParams.get("autostart") !== "1") return;
    if (!service || !isAuthenticated) return;
    fired.current = true;
    const tier: TrialTier = searchParams.get("tier") === "pro" ? "pro" : "basic";
    router.replace(`${basePath}/${service.slug}`, { scroll: false });
    startTrial(tier);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service, isAuthenticated, searchParams]);

  useEffect(() => {
    if (!wasAutostart) return;
    const t = setTimeout(() => setTimedOut(true), 8000);
    return () => clearTimeout(t);
  }, [wasAutostart]);

  return { startTrial, starting, autostarting: wasAutostart && !timedOut };
}
