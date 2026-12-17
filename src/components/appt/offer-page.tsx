"use client";

// A waitlist client's "slot just opened" page. First tap wins: the API claims
// the slot atomically, and everyone else sees that it's gone.

import { useEffect, useState } from "react";
import { CalendarDays, CheckCircle2, Loader2, MapPin } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Shell } from "./appointment-page";

interface OfferData { lang: "en" | "ar"; business: { name: string; address: string; phone: string; mapUrl: string }; name: string; service: string; when: string; state: "open" | "taken" | "expired" | "yours" }

const T = {
  en: {
    hello: (n: string) => `Hello ${n},`, intro: "A slot you were waiting for has opened:", take: "Take this slot",
    states: { yours: "It's yours — the business has your booking. See you then!", taken: "Sorry — someone took this slot just before you. You're still on the waitlist.", expired: "This offer has ended. You're still on the waitlist." } as Record<string, string>,
    leave: "Leave the waitlist", left: "You've left the waitlist.", expired: "This link has expired or isn't valid.",
  },
  ar: {
    hello: (n: string) => `مرحبا ${n}،`, intro: "فضى موعد كنت تنتظره:", take: "أبي هالموعد",
    states: { yours: "الموعد لك — المحل وصله حجزك. نشوفك!", taken: "للأسف — أحد أخذ الموعد قبلك بشوي. للحين انت في قائمة الانتظار.", expired: "العرض خلص. للحين انت في قائمة الانتظار." } as Record<string, string>,
    leave: "اطلع من قائمة الانتظار", left: "طلعت من قائمة الانتظار.", expired: "هالرابط منتهي أو مب صحيح.",
  },
};

export function OfferPage({ token }: { token: string }) {
  const [data, setData] = useState<OfferData | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(false);
  useEffect(() => { api.get(`/appt/offer/${token}`).then((r) => setData(r.data?.data || r.data)).catch(() => setError(true)); }, [token]);
  const take = async () => {
    setBusy(true);
    try { const r = await api.post(`/appt/offer/${token}/take`); setData(r.data?.data || r.data); } catch { setError(true); }
    setBusy(false);
  };
  const leave = async () => { setBusy(true); try { await api.post(`/appt/offer/${token}/leave`); setLeft(true); } catch { /* ignore */ } setBusy(false); };
  if (error) return <Shell><p className="text-center text-sm text-muted-foreground">{T.en.expired}<br />{T.ar.expired}</p></Shell>;
  if (!data) return <Shell><div className="py-10 text-center"><Loader2 size={20} className="mx-auto animate-spin text-primary" /></div></Shell>;
  const t = T[data.lang];
  return (
    <Shell rtl={data.lang === "ar"}>
      <h1 className="text-lg font-bold text-foreground">{data.business.name}</h1>
      <p className="mt-3 text-sm text-foreground">{t.hello(data.name)}</p>
      <p className="text-sm text-muted-foreground">{t.intro}</p>
      <div className="mt-4 rounded-xl border bg-muted/40 px-4 py-3">
        <p className="flex items-center gap-2 text-base font-bold text-foreground"><CalendarDays size={16} className="shrink-0 text-primary" /> {data.when}</p>
        {data.service && <p className="mt-1 text-sm text-foreground">{data.service}</p>}
        {data.business.address && <p className="mt-1 flex items-start gap-2 text-xs text-muted-foreground"><MapPin size={13} className="mt-0.5 shrink-0" /> {data.business.address}</p>}
      </div>
      {data.state === "open" ? (
        <Button onClick={take} disabled={busy} className="mt-4 gap-1.5" data-testid="offer-take">{busy ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} {t.take}</Button>
      ) : (
        <p className={`mt-4 text-sm ${data.state === "yours" ? "text-[#16a34a]" : "text-muted-foreground"}`} data-testid="offer-state">{t.states[data.state]}</p>
      )}
      {data.state !== "yours" && (left ? <p className="mt-4 text-xs text-muted-foreground">{t.left}</p> : <button onClick={leave} disabled={busy} className="mt-6 text-[11px] text-muted-foreground underline">{t.leave}</button>)}
    </Shell>
  );
}
