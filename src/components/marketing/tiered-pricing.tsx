"use client";

// Basic / Pro (+ optional Custom) pricing cards for agents and automations
// whose admin Pricing tab is set to "Basic + Pro". Chatbots keep their own
// section in chatbot-detail-page.tsx (it creates the bot in place).

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface PricingTierView {
  key: string;
  monthly: number;
  annual: number;
  features: string[];
  features_ar?: string[];
}

interface Props {
  tiers: PricingTierView[];
  custom?: { hasCustomPlan?: boolean; customLabel?: string; customLabel_ar?: string };
  isAr: boolean;
  isLive: boolean;
  isAuthenticated: boolean;
  getStartedHref: string;
}

export function TieredPricing({ tiers, custom, isAr, isLive, isAuthenticated, getStartedHref }: Props) {
  const [cycle, setCycle] = useState<"monthly" | "annual">("monthly");
  const basic = tiers.find((t) => t.key === "basic");
  const pro = tiers.find((t) => t.key === "pro");
  if (!basic || !pro) return null;

  const price = (t: PricingTierView) => (cycle === "annual" ? t.annual : t.monthly);
  const features = (t: PricingTierView) => (isAr && t.features_ar?.length ? t.features_ar : t.features);
  const maxSavePct = Math.max(0, ...[basic, pro].map((t) =>
    t.monthly > 0 && t.annual > 0 && t.annual < t.monthly ? Math.round((1 - t.annual / t.monthly) * 100) : 0));
  const cta = isLive
    ? (isAuthenticated ? (isAr ? "فتح لوحة التحكم" : "Open dashboard") : (isAr ? "ابدأ التجربة المجانية" : "Start free trial"))
    : (isAr ? "انضم للقائمة" : "Join waitlist");
  const showCustom = !!custom?.hasCustomPlan;

  const card = (t: PricingTierView, label: string, highlighted: boolean) => (
    <div
      className={cn(
        "relative flex flex-col rounded-2xl p-7 text-left",
        highlighted
          ? "border-2 border-primary/40 bg-gradient-to-br from-primary/8 to-[#6d28d9]/4 shadow-[0_0_40px_rgba(124,58,237,0.1)]"
          : "border bg-background",
      )}
    >
      {highlighted && (
        <div className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-gradient-to-br from-primary to-[#6d28d9] px-4 py-1 text-[11px] font-bold whitespace-nowrap text-white">
          ⭐ {isAr ? "الأكثر شيوعاً" : "Most Popular"}
        </div>
      )}
      <p className={cn("mb-2 text-[13px] font-semibold tracking-[0.05em] uppercase", highlighted ? "text-[#a78bfa]" : "text-muted-foreground")}>{label}</p>
      <div className="mb-5">
        <span className="text-4xl font-extrabold text-foreground">${price(t)}</span>
        <span className="text-sm text-muted-foreground">/mo</span>
      </div>
      <ul className="mb-6 flex-1 list-none p-0" dir={isAr ? "rtl" : undefined}>
        {features(t).map((f) => (
          <li key={f} className={cn("flex items-center gap-2 py-1.5 text-[13px]", highlighted ? "text-foreground" : "text-muted-foreground")}>
            <CheckCircle2 size={13} className="shrink-0 text-[#22c55e]" />
            {f}
          </li>
        ))}
      </ul>
      <Button
        nativeButton={false}
        variant={highlighted ? "default" : "outline"}
        render={<Link href={getStartedHref} />}
        className={cn("w-full gap-1.5", highlighted && "shadow-[0_4px_20px_rgba(124,58,237,0.35)]")}
      >
        {cta} {highlighted && <ArrowRight size={14} />}
      </Button>
    </div>
  );

  return (
    <section id="pricing" className="border-b px-6 py-20">
      <div className="mx-auto max-w-[960px] text-center">
        <h2 className="mb-3 text-[clamp(24px,3vw,40px)] font-bold text-foreground">{isAr ? "اختر خطتك" : "Choose your plan"}</h2>
        <p className="mb-8 text-base text-muted-foreground">
          {isAr ? "تجربة مجانية ٣٠ يوم. إلغاء في أي وقت." : "30-day free trial. Cancel anytime."}
        </p>

        <div className="mb-10 inline-flex items-center gap-1 rounded-full border bg-background p-1">
          {(["monthly", "annual"] as const).map((c) => (
            <button
              key={c}
              onClick={() => setCycle(c)}
              className={cn(
                "rounded-full border-none px-4 py-1.5 text-[13px] font-semibold",
                cycle === c ? "bg-primary text-primary-foreground" : "bg-transparent text-muted-foreground",
              )}
            >
              {c === "monthly" ? (isAr ? "شهري" : "Monthly") : maxSavePct > 0
                ? (isAr ? `سنوي (وفّر لين ${maxSavePct.toLocaleString("ar-EG")}٪)` : `Annual (save up to ${maxSavePct}%)`)
                : (isAr ? "سنوي" : "Annual")}
            </button>
          ))}
        </div>

        <div className={cn("mx-auto grid grid-cols-1 gap-4", showCustom ? "sm:grid-cols-3" : "max-w-[640px] sm:grid-cols-2")}>
          {card(basic, isAr ? "أساسي" : "Basic", false)}
          {card(pro, isAr ? "برو" : "Pro", true)}
          {showCustom && (
            <div className="flex flex-col rounded-2xl border bg-background p-7 text-left">
              <p className="mb-2 text-[13px] font-semibold tracking-[0.05em] text-muted-foreground uppercase">{isAr ? "مخصص" : "Custom"}</p>
              <div className="mb-5">
                <span className="text-4xl font-extrabold text-foreground">{isAr ? "تواصل معنا" : "Contact us"}</span>
              </div>
              <p className="mb-6 flex-1 text-[13px] leading-relaxed text-muted-foreground" dir={isAr ? "rtl" : undefined}>
                {(isAr && custom?.customLabel_ar) || custom?.customLabel || (isAr ? "تحتاج خطة على مقاسك؟" : "Need a plan built around your business?")}
              </p>
              <a href="mailto:hello@logicmate.io" className="flex items-center justify-center gap-1.5 rounded-[10px] border border-primary/30 bg-primary/6 p-3 text-sm font-semibold text-[#a78bfa] no-underline">
                {isAr ? "تواصل معنا" : "Contact us"} →
              </a>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
