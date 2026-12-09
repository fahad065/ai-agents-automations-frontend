"use client";

// The "Custom" pricing card for every service (agents, automations, chatbots)
// and its "Request a quote" form. Owner rule: list only what LogicMate really
// gives a Custom customer — no team logins, SLA or integrations until they
// exist. The form posts to POST /contact/quote, which emails the team and
// notifies the admins.

import { useState } from "react";
import { CheckCircle2, Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/auth.store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type ServiceType = "agent" | "automation" | "chatbot";

// What a Custom plan really includes, per service. Keep in step with the
// code: tracker limits live in the backend's TRACKER_LIMITS.custom.
export function customPlanBullets(type: ServiceType, pipelineType: string | undefined, isAr: boolean): string[] {
  const out: string[] = [];
  out.push(isAr ? "كل مميزات باقة برو" : "Everything in Pro");
  if (pipelineType === "document_tracker") {
    out.push(isAr ? "١٠٬٠٠٠ مستند و٢٠٠ جيجابايت، وأكثر لو تحتاج — نتفق عليه وياك" : "10,000 documents and 200 GB — or more, agreed with you");
  }
  if (type === "chatbot") out.push(isAr ? "أكثر من بوت في حساب واحد" : "Several bots on one account");
  if (type === "chatbot") out.push(isAr ? "ربط مع أنظمتك، نبنيه لك بسعر منفصل" : "Links to your own systems, built and quoted for you");
  out.push(isAr ? "السعر نتفق عليه وياك، وفاتورة كل شهر" : "Price agreed with you, invoiced monthly");
  out.push(isAr ? "نساعدك في الإعداد ونقل بياناتك الحالية" : "Help setting up and bringing in your existing data");
  out.push(isAr ? "دعم أولوية عن طريق الإيميل" : "Priority email support");
  return out;
}

export function CustomPlanCard({ serviceName, serviceSlug, serviceType, pipelineType, label, isAr, heading }: {
  serviceName: string; serviceSlug: string; serviceType: ServiceType; pipelineType?: string;
  label?: string; isAr: boolean; heading?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col rounded-2xl border bg-background p-7 text-left" data-testid="custom-plan-card">
      <p className="mb-2 text-[13px] font-semibold tracking-[0.05em] text-muted-foreground uppercase">{heading || (isAr ? "مخصص" : "Custom")}</p>
      <div className="mb-5">
        <span className="text-4xl font-extrabold text-foreground">{isAr ? "تواصل معنا" : "Contact us"}</span>
      </div>
      <p className="mb-5 text-[13px] leading-relaxed text-muted-foreground" dir={isAr ? "rtl" : undefined}>
        {label || (isAr ? "تحتاج حدود أعلى أو مساعدة في الإعداد؟" : "Need higher limits or help getting set up?")}
      </p>
      <ul className="mb-6 flex-1 list-none p-0" dir={isAr ? "rtl" : undefined}>
        {customPlanBullets(serviceType, pipelineType, isAr).map((f) => (
          <li key={f} className="flex items-center gap-2 py-1.5 text-[13px] text-muted-foreground">
            <CheckCircle2 size={13} className="shrink-0 text-primary" />
            {f}
          </li>
        ))}
      </ul>
      <Button variant="outline" onClick={() => setOpen(true)} className="border-primary/30 bg-primary/6 font-semibold text-[#a78bfa]" data-testid="custom-plan-request">
        {isAr ? "اطلب عرض سعر" : "Request a quote"} →
      </Button>
      {open && <QuoteDialog serviceName={serviceName} serviceSlug={serviceSlug} serviceType={serviceType} isAr={isAr} onClose={() => setOpen(false)} />}
    </div>
  );
}

function QuoteDialog({ serviceName, serviceSlug, serviceType, isAr, onClose }: {
  serviceName: string; serviceSlug: string; serviceType: ServiceType; isAr: boolean; onClose: () => void;
}) {
  const { user } = useAuthStore();
  const [f, setF] = useState({ name: user?.name || "", email: user?.email || "", company: "", phone: "", teamSize: "", volume: "", message: "", website: "" });
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const t = (en: string, ar: string) => (isAr ? ar : en);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) { toast.error(t("Please add your name", "اكتب اسمك لو سمحت")); return; }
    if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) { toast.error(t("Please add a valid email address", "اكتب إيميل صحيح")); return; }
    if (f.message.trim().length < 10) { toast.error(t("Tell us a little about what you need", "خبرنا شوي عن اللي تحتاجه")); return; }
    setSending(true);
    try {
      await api.post("/contact/quote", { ...f, serviceName, serviceSlug, serviceType });
      setSent(true);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || t("Couldn't send — please email hello@logicmate.io", "ما قدرنا نرسل — راسلنا على hello@logicmate.io"));
    }
    setSending(false);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg" dir={isAr ? "rtl" : undefined}>
        <DialogHeader>
          <DialogTitle>{t(`Custom plan — ${serviceName}`, `خطة مخصصة — ${serviceName}`)}</DialogTitle>
          <DialogDescription>{t("Tell us what you need and we'll reply by email with a price.", "خبرنا اللي تحتاجه ونرد عليك بالإيميل بالسعر.")}</DialogDescription>
        </DialogHeader>
        {sent ? (
          <div className="py-6 text-center" data-testid="quote-sent">
            <CheckCircle2 size={32} className="mx-auto mb-2 text-[#22c55e]" />
            <p className="text-sm font-semibold text-foreground">{t("Thanks — your request is with our team.", "شكراً — طلبك وصل لفريقنا.")}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t(`We'll reply to ${f.email}.`, `بنرد عليك على ${f.email}.`)}</p>
            <Button className="mt-4" onClick={onClose}>{t("Close", "إغلاق")}</Button>
          </div>
        ) : (
          <form onSubmit={submit} noValidate className="flex flex-col gap-3">
            {/* Hidden from people; bots fill it in. */}
            <input type="text" name="website" value={f.website} onChange={set("website")} tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div><Label className="mb-1.5 text-xs">{t("Name *", "الاسم *")}</Label><Input value={f.name} onChange={set("name")} maxLength={120} data-testid="quote-name" /></div>
              <div><Label className="mb-1.5 text-xs">{t("Email *", "الإيميل *")}</Label><Input type="email" value={f.email} onChange={set("email")} maxLength={200} data-testid="quote-email" /></div>
              <div><Label className="mb-1.5 text-xs">{t("Company", "الشركة")}</Label><Input value={f.company} onChange={set("company")} maxLength={160} /></div>
              <div><Label className="mb-1.5 text-xs">{t("Phone", "رقم الهاتف")}</Label><Input value={f.phone} onChange={set("phone")} maxLength={40} /></div>
              <div><Label className="mb-1.5 text-xs">{t("Team size", "حجم الفريق")}</Label><Input value={f.teamSize} onChange={set("teamSize")} maxLength={40} placeholder={t("e.g. 25 people", "مثلاً ٢٥ شخص")} /></div>
              <div>
                <Label className="mb-1.5 text-xs">{t("Expected volume", "الحجم المتوقع")}</Label>
                <Input value={f.volume} onChange={set("volume")} maxLength={120}
                  placeholder={serviceType === "chatbot" ? t("e.g. 3 bots, 5,000 chats a month", "مثلاً ٣ بوتات، ٥٠٠٠ محادثة بالشهر") : t("e.g. 3,000 documents", "مثلاً ٣٠٠٠ مستند")} />
              </div>
            </div>
            <div>
              <Label className="mb-1.5 text-xs">{t("What do you need? *", "شو تحتاج؟ *")}</Label>
              <Textarea rows={4} value={f.message} onChange={set("message")} maxLength={3000} data-testid="quote-message" />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>{t("Cancel", "إلغاء")}</Button>
              <Button type="submit" disabled={sending} className="gap-1.5" data-testid="quote-submit">
                {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} {t("Send request", "أرسل الطلب")}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
