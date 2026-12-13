"use client";

// The page a business's customer sees from a payment reminder: their open
// invoices with that business, how to pay, and three answers — "I've paid",
// "I'll pay on…", "There's a problem" — which pause reminders and tell the
// business at once. Plus unsubscribe. No LogicMate account involved; the
// API only returns this customer's own open invoices.

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

interface PageData {
  business: { name: string; logoUrl: string; replyToEmail: string; address: string };
  payment: { bankDetails: string; paymentLink: string; mpesa: string };
  customer: { name: string; language: "en" | "ar"; optedOut: boolean };
  invoices: { _id: string; invoiceNumber: string; currency: string; amount: number; balance: number; issueDate: string; dueDate: string; daysLate: number; answer: string; promisedDate: string }[];
  today: string;
}

const T = {
  en: {
    hello: (n: string) => `Hello ${n},`, intro: (b: string) => `These invoices from ${b} are open. Thank you for arranging payment.`,
    invoice: "Invoice", due: "Due", amount: "Amount due", late: (d: number) => `${d} day${d === 1 ? "" : "s"} overdue`, total: "Total due",
    how: "How to pay", payNow: "Pay online", bank: "Bank transfer", mpesa: "M-Pesa", ref: "Please quote the invoice number as the payment reference.",
    answer: "Let us know", paid: "I've paid", promise: "I'll pay on…", problem: "There's a problem",
    reference: "Payment reference (optional)", message: "Message (optional)", problemMsg: "What's the problem?", date: "Date you will pay",
    send: "Send", sent: "Thank you — we've let them know. Reminders for these invoices are paused.", contact: (e: string) => `Questions? Reply to ${e}.`,
    unsubTitle: "Stop reminder emails?", unsubBody: (b: string) => `You won't get automatic payment reminders from ${b} any more. Your invoices stay open.`,
    unsub: "Unsubscribe", unsubbed: "You're unsubscribed from these reminder emails.", none: "Nothing is open — thank you!", expired: "This link has expired or isn't valid.",
    already: { claimed_paid: "You told us you've paid", promised: "You'll pay on", disputed: "You reported a problem" } as Record<string, string>,
    footer: "Sent with LogicMate on behalf of the business above. LogicMate does not handle payments.", unsubLink: "Unsubscribe from reminder emails",
  },
  ar: {
    hello: (n: string) => `مرحبا ${n}،`, intro: (b: string) => `هذي الفواتير من ${b} للحين مفتوحة. شاكرين لكم ترتيب الدفع.`,
    invoice: "الفاتورة", due: "الاستحقاق", amount: "المبلغ المستحق", late: (d: number) => `متأخرة ${d} يوم`, total: "المجموع المستحق",
    how: "طريقة الدفع", payNow: "الدفع أونلاين", bank: "تحويل بنكي", mpesa: "M-Pesa", ref: "نرجو كتابة رقم الفاتورة كمرجع للدفع.",
    answer: "خبرونا", paid: "دفعت", promise: "بدفع يوم…", problem: "في مشكلة",
    reference: "مرجع الدفع (اختياري)", message: "رسالة (اختياري)", problemMsg: "شو المشكلة؟", date: "التاريخ اللي بتدفع فيه",
    send: "إرسال", sent: "مشكورين — وصلهم الخبر. التذكيرات لهالفواتير متوقفة.", contact: (e: string) => `عندك سؤال؟ رد على ${e}.`,
    unsubTitle: "توقف إيميلات التذكير؟", unsubBody: (b: string) => `ما بتوصلك تذكيرات دفع تلقائية من ${b} بعد. الفواتير تبقى مفتوحة.`,
    unsub: "إلغاء الاشتراك", unsubbed: "تم إلغاء اشتراكك في إيميلات التذكير.", none: "ما في شي مفتوح — مشكورين!", expired: "هالرابط منتهي أو مب صحيح.",
    already: { claimed_paid: "خبرتونا إنكم دفعتوا", promised: "بتدفعون يوم", disputed: "بلغتوا عن مشكلة" } as Record<string, string>,
    footer: "أرسلها LogicMate نيابة عن الشركة اللي فوق. LogicMate ما يتعامل مع أي دفعات.", unsubLink: "إلغاء الاشتراك في إيميلات التذكير",
  },
};

const fmt = (n: number, c: string) => `${(Math.round(n * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`;

export function PayPage({ token }: { token: string }) {
  const params = useSearchParams();
  const [data, setData] = useState<PageData | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"" | "paid" | "promise" | "problem">(params.get("a") === "paid" ? "paid" : "");
  const [unsub, setUnsub] = useState(params.get("unsubscribe") === "1");
  const [reference, setReference] = useState("");
  const [message, setMessage] = useState("");
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<"" | "answered" | "unsubscribed">("");

  useEffect(() => {
    api.get(`/pay/${encodeURIComponent(token)}`)
      .then((r) => setData(r.data?.data || r.data))
      .catch((e) => setError(e?.response?.status === 404 ? "expired" : "error"));
  }, [token]);

  const lang: "en" | "ar" = data?.customer.language === "ar" ? "ar" : "en";
  const t = T[lang];
  const totals = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of data?.invoices || []) m.set(i.currency, (m.get(i.currency) || 0) + i.balance);
    return [...m.entries()].map(([c, n]) => fmt(n, c)).join(" + ");
  }, [data]);

  const answer = async () => {
    setBusy(true);
    try {
      await api.post(`/pay/${encodeURIComponent(token)}/answer`, { action: mode, reference, message, date });
      setDone("answered"); setMode("");
    } catch (e) {
      alert((e as { response?: { data?: { message?: string } } })?.response?.data?.message || "Something went wrong — please try again.");
    }
    setBusy(false);
  };
  const unsubscribe = async () => {
    setBusy(true);
    try { await api.post(`/pay/${encodeURIComponent(token)}/unsubscribe`); setDone("unsubscribed"); setUnsub(false); } catch { alert("Something went wrong — please try again."); }
    setBusy(false);
  };

  if (error) return <Shell><p className="py-10 text-center text-sm text-muted-foreground">{error === "expired" ? `${T.en.expired} · ${T.ar.expired}` : "Something went wrong — please try again later."}</p></Shell>;
  if (!data) return <Shell><Loader2 className="mx-auto my-10 animate-spin text-primary" /></Shell>;

  const b = data.business;
  return (
    <Shell dir={lang === "ar" ? "rtl" : "ltr"}>
      <div className="mb-5 flex items-center gap-3">
        {b.logoUrl && <img src={b.logoUrl} alt="" className="h-12 max-w-40 object-contain" />}
        <p className="text-lg font-bold text-foreground">{b.name}</p>
      </div>
      {done === "unsubscribed" || (data.customer.optedOut && !done) ? (
        <p className="mb-4 rounded-lg bg-muted px-4 py-3 text-sm text-foreground" data-testid="pay-unsubscribed">{t.unsubbed}</p>
      ) : null}
      {unsub && !data.customer.optedOut && done !== "unsubscribed" && (
        <div className="mb-5 rounded-xl border px-4 py-4">
          <p className="font-semibold text-foreground">{t.unsubTitle}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t.unsubBody(b.name)}</p>
          <Button onClick={unsubscribe} disabled={busy} className="mt-3" data-testid="pay-unsubscribe">{t.unsub}</Button>
        </div>
      )}
      <p className="text-sm text-foreground">{t.hello(data.customer.name)}</p>
      {data.invoices.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">{t.none}</p> : (
        <>
          <p className="mt-1 mb-4 text-sm text-muted-foreground">{t.intro(b.name)}</p>
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm" data-testid="pay-invoices">
              <thead className="bg-muted/50 text-xs text-muted-foreground"><tr><th className="px-3 py-2 text-start">{t.invoice}</th><th className="px-3 py-2 text-start">{t.due}</th><th className="px-3 py-2 text-end">{t.amount}</th></tr></thead>
              <tbody>
                {data.invoices.map((i) => (
                  <tr key={i._id} className="border-t">
                    <td className="px-3 py-2 font-medium">{i.invoiceNumber || "—"}{i.answer !== "none" && t.already[i.answer] && <span className="block text-[11px] font-normal text-[#0284c7]">{t.already[i.answer]}{i.answer === "promised" ? ` ${i.promisedDate}` : ""}</span>}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{i.dueDate}{i.daysLate > 0 && <span className="block text-[11px] text-destructive">{t.late(i.daysLate)}</span>}</td>
                    <td className="px-3 py-2 text-end font-semibold whitespace-nowrap">{fmt(i.balance, i.currency)}</td>
                  </tr>
                ))}
                <tr className="border-t bg-muted/30"><td className="px-3 py-2 font-bold" colSpan={2}>{t.total}</td><td className="px-3 py-2 text-end font-bold whitespace-nowrap">{totals}</td></tr>
              </tbody>
            </table>
          </div>

          {(data.payment.paymentLink || data.payment.bankDetails || data.payment.mpesa) && (
            <div className="mt-5">
              <p className="mb-2 text-xs font-bold tracking-wide text-muted-foreground uppercase">{t.how}</p>
              {data.payment.paymentLink && <Button nativeButton={false} render={<a href={data.payment.paymentLink} target="_blank" rel="noopener noreferrer nofollow" />} className="mb-3">{t.payNow}</Button>}
              {data.payment.bankDetails && <><p className="text-sm font-semibold">{t.bank}</p><p className="mb-3 text-sm whitespace-pre-line text-foreground">{data.payment.bankDetails}</p></>}
              {data.payment.mpesa && <><p className="text-sm font-semibold">{t.mpesa}</p><p className="mb-3 text-sm">{data.payment.mpesa}</p></>}
              <p className="text-xs text-muted-foreground">{t.ref}</p>
            </div>
          )}

          <div className="mt-6 border-t pt-5">
            {done === "answered" ? (
              <p className="flex items-center gap-2 text-sm text-[#16a34a]" data-testid="pay-answered"><CheckCircle2 size={16} /> {t.sent}</p>
            ) : (
              <>
                <p className="mb-2 text-xs font-bold tracking-wide text-muted-foreground uppercase">{t.answer}</p>
                <div className="flex flex-wrap gap-2">
                  {(["paid", "promise", "problem"] as const).map((m) => (
                    <button key={m} type="button" onClick={() => setMode(m)} data-testid={`pay-${m}`}
                      className={cn("rounded-lg border px-3 py-2 text-sm font-medium", mode === m ? "border-primary bg-primary/10 text-primary" : "bg-background text-foreground")}>
                      {t[m]}
                    </button>
                  ))}
                </div>
                {mode && (
                  <div className="mt-3 flex flex-col gap-2">
                    {mode === "paid" && <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder={t.reference} maxLength={120} data-testid="pay-reference" />}
                    {mode === "promise" && <label className="text-xs text-muted-foreground">{t.date}<Input type="date" value={date} min={data.today} onChange={(e) => setDate(e.target.value)} className="mt-1" data-testid="pay-date" /></label>}
                    <Textarea value={message} onChange={(e) => setMessage(e.target.value)} placeholder={mode === "problem" ? t.problemMsg : t.message} rows={3} maxLength={1000} data-testid="pay-message" />
                    <Button onClick={answer} disabled={busy || (mode === "promise" && !date) || (mode === "problem" && !message.trim())} className="w-fit" data-testid="pay-send">
                      {busy && <Loader2 size={14} className="animate-spin" />} {t.send}
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
      <p className="mt-6 text-xs text-muted-foreground">{b.replyToEmail && t.contact(b.replyToEmail)}{b.address ? ` · ${b.address}` : ""}</p>
      <p className="mt-6 text-[11px] text-muted-foreground">
        {t.footer}{!data.customer.optedOut && done !== "unsubscribed" && <> · <button type="button" className="underline" onClick={() => setUnsub(true)}>{t.unsubLink}</button></>}
      </p>
    </Shell>
  );
}

function Shell({ children, dir }: { children: React.ReactNode; dir?: "rtl" | "ltr" }) {
  return (
    <div className="min-h-screen bg-muted/40 px-4 py-8" dir={dir}>
      <div className="mx-auto max-w-2xl rounded-2xl border bg-background p-5 shadow-sm sm:p-8">{children}</div>
    </div>
  );
}
