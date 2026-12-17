"use client";

// The page a business's client sees from an appointment reminder: the date,
// time, service and address, and three answers — Confirm, I can't come, Ask to
// reschedule — which tell the business at once. Links in emails only preselect
// an answer (?do=confirm|cancel|unsubscribe); nothing changes until a tap, so
// mail scanners that open links can't answer for the client.

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CalendarDays, CheckCircle2, Loader2, MapPin, Phone } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

interface PageData {
  lang: "en" | "ar"; business: { name: string; address: string; phone: string; mapUrl: string; replyToEmail: string };
  clientName: string; service: string; when: string; status: string; past: boolean; optedOut: boolean; waitlistAvailable: boolean;
}

const T = {
  en: {
    hello: (n: string) => `Hello ${n},`, intro: (b: string) => `Your appointment with ${b}:`, map: "Open map", call: "Call",
    confirm: "Confirm", cant: "I can't come", reschedule: "Ask to reschedule", message: "Message (optional)", why: "Anything they should know? (optional)",
    joinWaitlist: "Offer me an earlier free slot if one opens", send: "Send",
    states: { confirmed: "You've confirmed — see you then.", cancelled: "This appointment is cancelled. Thank you for letting them know.", reschedule_requested: "Thank you — they'll be in touch about a new time.", attended: "Thank you for coming.", no_show: "This appointment has passed." } as Record<string, string>,
    past: "This appointment has passed.", expired: "This link has expired or isn't valid.",
    unsub: "Stop appointment reminders", unsubbed: "You won't get automatic appointment reminders from them any more.", unsubAsk: "Stop automatic reminders from this business?",
    footer: "Sent with LogicMate on behalf of the business above.",
  },
  ar: {
    hello: (n: string) => `مرحبا ${n}،`, intro: (b: string) => `موعدك مع ${b}:`, map: "الخريطة", call: "اتصال",
    confirm: "أأكد الموعد", cant: "ما أقدر أجي", reschedule: "أبي أغيّر الموعد", message: "رسالة (اختياري)", why: "تبي تقول لهم شي؟ (اختياري)",
    joinWaitlist: "عطوني موعد أبكر لو فضى", send: "إرسال",
    states: { confirmed: "أكدت الموعد — نشوفك.", cancelled: "الموعد ملغي. مشكور إنك خبرتهم.", reschedule_requested: "مشكور — بيتواصلون معك عشان موعد جديد.", attended: "مشكور على حضورك.", no_show: "الموعد خلص." } as Record<string, string>,
    past: "الموعد خلص.", expired: "هالرابط منتهي أو مب صحيح.",
    unsub: "إيقاف تذكيرات المواعيد", unsubbed: "ما بتوصلك تذكيرات مواعيد تلقائية منهم بعد.", unsubAsk: "توقف التذكيرات التلقائية من هالمحل؟",
    footer: "أرسلها LogicMate نيابة عن المحل اللي فوق.",
  },
};

export function AppointmentPage({ token }: { token: string }) {
  const params = useSearchParams();
  const pre = params.get("do");
  const [data, setData] = useState<PageData | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"" | "cancel" | "reschedule">(pre === "cancel" ? "cancel" : "");
  const [message, setMessage] = useState("");
  const [join, setJoin] = useState(true);
  const [busy, setBusy] = useState(false);
  const [unsubAsk, setUnsubAsk] = useState(pre === "unsubscribe");

  useEffect(() => {
    api.get(`/appt/${token}`).then((r) => setData(r.data?.data || r.data)).catch(() => setError("expired"));
  }, [token]);

  const t = T[data?.lang || "en"];
  const answer = async (action: "confirm" | "cancel" | "reschedule") => {
    setBusy(true);
    try {
      const r = await api.post(`/appt/${token}/answer`, { action, message: message.trim() || undefined, joinWaitlist: action === "reschedule" && data?.waitlistAvailable ? join : undefined });
      setData(r.data?.data || r.data); setMode("");
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setError(msg || "Something went wrong — please try again.");
    }
    setBusy(false);
  };
  const unsubscribe = async () => {
    setBusy(true);
    try { const r = await api.post(`/appt/${token}/unsubscribe`); setData(r.data?.data || r.data); setUnsubAsk(false); } catch { setError("Something went wrong — please try again."); }
    setBusy(false);
  };

  if (error === "expired") return <Shell><p className="text-center text-sm text-muted-foreground" data-testid="appt-page-expired">{T.en.expired}<br />{T.ar.expired}</p></Shell>;
  if (!data) return <Shell><div className="py-10 text-center"><Loader2 size={20} className="mx-auto animate-spin text-primary" /></div></Shell>;
  const rtl = data.lang === "ar";
  const open = !data.past && ["scheduled", "confirmed"].includes(data.status);
  return (
    <Shell rtl={rtl}>
      <h1 className="text-lg font-bold text-foreground">{data.business.name}</h1>
      <p className="mt-3 text-sm text-foreground">{t.hello(data.clientName)}</p>
      <p className="text-sm text-muted-foreground">{t.intro(data.business.name)}</p>
      <div className="mt-4 rounded-xl border bg-muted/40 px-4 py-3" data-testid="appt-page-when">
        <p className="flex items-center gap-2 text-base font-bold text-foreground"><CalendarDays size={16} className="shrink-0 text-primary" /> {data.when}</p>
        {data.service && <p className="mt-1 text-sm text-foreground">{data.service}</p>}
        {data.business.address && <p className="mt-1 flex items-start gap-2 text-xs text-muted-foreground"><MapPin size={13} className="mt-0.5 shrink-0" /> {data.business.address}</p>}
        <div className="mt-2 flex flex-wrap gap-3 text-xs">
          {data.business.mapUrl && <a href={data.business.mapUrl} target="_blank" rel="noopener noreferrer" className="text-primary">{t.map}</a>}
          {data.business.phone && <a href={`tel:${data.business.phone}`} className="inline-flex items-center gap-1 text-primary"><Phone size={12} /> {t.call} {data.business.phone}</a>}
        </div>
      </div>

      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
      {data.status !== "scheduled" && t.states[data.status] && (
        <p className="mt-4 flex items-center gap-2 text-sm text-[#16a34a]" data-testid="appt-page-state"><CheckCircle2 size={16} /> {t.states[data.status]}</p>
      )}
      {data.past && data.status === "scheduled" && <p className="mt-4 text-sm text-muted-foreground">{t.past}</p>}

      {open && !mode && (
        <div className="mt-4 flex flex-wrap gap-2">
          {data.status !== "confirmed" && <Button onClick={() => answer("confirm")} disabled={busy} className={cn("gap-1.5", pre === "confirm" && "ring-2 ring-primary/40")} data-testid="appt-page-confirm">{busy ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} {t.confirm}</Button>}
          <Button variant="outline" onClick={() => setMode("cancel")} disabled={busy} data-testid="appt-page-cant">{t.cant}</Button>
          <Button variant="outline" onClick={() => setMode("reschedule")} disabled={busy} data-testid="appt-page-reschedule">{t.reschedule}</Button>
        </div>
      )}
      {open && mode && (
        <div className="mt-4 flex flex-col gap-3 rounded-xl border px-4 py-3">
          <p className="text-sm font-semibold text-foreground">{mode === "cancel" ? t.cant : t.reschedule}</p>
          <Textarea value={message} onChange={(e) => setMessage(e.target.value)} placeholder={t.why} rows={3} maxLength={500} data-testid="appt-page-message" />
          {mode === "reschedule" && data.waitlistAvailable && <label className="flex items-center gap-2 text-xs text-foreground"><Switch checked={join} onCheckedChange={(v) => setJoin(!!v)} /> {t.joinWaitlist}</label>}
          <div className="flex gap-2">
            <Button onClick={() => answer(mode)} disabled={busy} data-testid="appt-page-send">{busy ? <Loader2 size={14} className="animate-spin" /> : null} {t.send}</Button>
            <Button variant="ghost" onClick={() => setMode("")} disabled={busy}>←</Button>
          </div>
        </div>
      )}

      {unsubAsk && !data.optedOut && (
        <div className="mt-4 rounded-xl border px-4 py-3">
          <p className="text-sm text-foreground">{t.unsubAsk}</p>
          <Button variant="outline" className="mt-2" onClick={unsubscribe} disabled={busy} data-testid="appt-page-unsub">{t.unsub}</Button>
        </div>
      )}
      {data.optedOut && <p className="mt-4 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground" data-testid="appt-page-unsubscribed">{t.unsubbed}</p>}
      <p className="mt-6 text-[11px] text-muted-foreground">{t.footer}{!data.optedOut && !unsubAsk && <> · <button className="underline" onClick={() => setUnsubAsk(true)}>{t.unsub}</button></>}</p>
    </Shell>
  );
}

export function Shell({ children, rtl }: { children: React.ReactNode; rtl?: boolean }) {
  return (
    <div className="min-h-screen bg-muted/40 px-4 py-8" dir={rtl ? "rtl" : "ltr"}>
      <div className="mx-auto w-full max-w-lg rounded-2xl border bg-card px-5 py-6 shadow-sm">{children}</div>
    </div>
  );
}
