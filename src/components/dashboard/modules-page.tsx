"use client";

import { useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import {
  Package, Plus, Play, Pause, Trash2,
  Loader2, Search, Check, Settings2,
  ArrowRight, ChevronLeft, ChevronRight,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Combobox } from "@/components/ui/combobox";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { CHATBOT_TEMPLATE_META, SERVICE_SLUG_TO_TEMPLATE } from "@/lib/chatbot-templates";

interface UserModule {
  _id: string;
  name: string;
  niche?: string;
  status: string;
  moduleType: "agent" | "automation";
  pipelineType: string;
  moduleName: string;
  scheduleFrequency?: string;
  scheduleTime?: string;
  customPrompt?: string;
  useCustomPrompt?: boolean;
  totalRuns?: number;
  totalCost?: number;
  // Counted from the run records (document tracker: its file reads).
  usage?: { runs: number; cost: number };
  // Document tracker only: its daily reminder time, in its own time zone.
  trackerReminder?: { hour: number; minute: number; timezone: string };
  createdAt: string;
  trialEndDate?: string;
  nextRenewalDate?: string;
  isFreeForever?: boolean;
  plan?: { tier?: string; monthlyFee?: number; currency?: string };
  moduleId?: {
    name: string; slug: string; tagline?: string;
    icon: string; color: string; capabilities: string[];
  };
}

export interface AvailableModule {
  _id: string; name: string; slug: string; tagline?: string; description?: string;
  type: string; pipelineType: string;
  pipelineCategory: string; nicheSlug: string;
  icon: string; color: string; badge?: string;
  capabilities: string[]; requiredApiKeys: string[];
  platforms: string[];
  pricing?: { monthly: number; annual: number; features?: string[] };
  pricingTiers?: { key: "basic" | "pro"; monthly: number; annual: number; features: string[] }[];
  status: "active" | "inactive" | "coming_soon";
  components?: { key: string; name: string; description: string; icon: string; isRequired: boolean; sortOrder: number }[];
}

// ── Start free trial (every service type) ────────────────────
// One dialog for chatbots, agents and automations (owner decision
// 2026-12-09): a name and Basic/Pro, nothing else — setup happens on the
// service's own page in My Services. Chatbots: POST /chatbots (moduleSlug +
// tier). Agents/automations: POST /userservices/subscribe (serviceId + tier).
export function StartTrialModal({ module, onClose, onSuccess }: {
  module: AvailableModule; onClose: () => void; onSuccess: () => void;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [name, setName] = useState(module.name);
  const tiers = module.pricingTiers?.length
    ? module.pricingTiers
    : [{ key: "basic" as const, monthly: module.pricing?.monthly || 0, annual: module.pricing?.annual || 0, features: module.pricing?.features || [] }];
  const [tier, setTier] = useState<"basic" | "pro">("basic");

  const isBot = module.type === "chatbot";
  const noun = isBot ? "chatbot" : module.type === "agent" ? "agent" : "automation";

  const handleAdd = async () => {
    if (!name.trim()) { setError(`Enter a name for your ${noun}`); return; }
    setSaving(true); setError("");
    try {
      if (isBot) {
        const res = await api.post("/chatbots", {
          name: name.trim(),
          description: module.description || module.tagline,
          template: SERVICE_SLUG_TO_TEMPLATE[module.slug] || "custom",
          language: "both",
          moduleSlug: module.slug,
          tier,
        });
        const created = res.data?.data || res.data;
        toast.success("Chatbot created — 30-day free trial started!");
        onSuccess(); onClose();
        router.push(`/dashboard/chatbots/${created._id}`);
      } else {
        const res = await api.post("/userservices/subscribe", { serviceId: module._id, name: name.trim(), tier });
        const created = res.data?.data || res.data;
        toast.success("Added — 30-day free trial started!");
        onSuccess(); onClose();
        router.push(created?._id ? `/dashboard/modules/${created._id}` : "/dashboard/modules");
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || "Couldn't start the free trial");
    }
    setSaving(false);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-xl">
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <div className="flex size-9.5 items-center justify-center rounded-[9px] border text-lg" style={{ background: `${module.color}12`, borderColor: `${module.color}20` }}>
              {module.icon}
            </div>
            <div>
              <DialogTitle>{module.name}</DialogTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">30-day free trial · No credit card</p>
            </div>
          </div>
        </DialogHeader>

        <div className="-mx-1 overflow-y-auto px-1">
          {module.tagline && <p className="mb-4 text-[13px] leading-relaxed text-muted-foreground">{module.tagline}</p>}

          <Label className="mb-1.5 block text-xs font-medium text-muted-foreground">{isBot ? "Chatbot name" : "Name"}</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={`Name your ${noun}`} className="mb-4" data-testid="trial-name" />

          <Label className="mb-1.5 block text-xs font-medium text-muted-foreground">Choose a plan</Label>
          <div className={cn("mb-3 grid gap-2.5", tiers.length > 1 ? "sm:grid-cols-2" : "")} role="radiogroup" aria-label="Plan">
            {tiers.map((t) => {
              const active = tier === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setTier(t.key)}
                  className={cn("rounded-[10px] border-[1.5px] p-3.5 text-left transition-colors", active ? "border-primary bg-primary/[0.05]" : "bg-background")}
                >
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-[13px] font-bold tracking-wide text-foreground uppercase">{t.key === "pro" ? "Pro" : "Basic"}</span>
                    {active && <Check size={14} className="text-primary" />}
                  </div>
                  {t.monthly > 0 && (
                    <>
                      <p className="text-xl font-extrabold text-foreground">${t.monthly}<span className="text-xs font-normal text-muted-foreground">/mo</span></p>
                      {t.annual > 0 && t.annual < t.monthly && (
                        <p className="text-[11px] text-muted-foreground">or ${t.annual}/mo billed annually</p>
                      )}
                    </>
                  )}
                  <ul className="mt-2 space-y-1">
                    {t.features.slice(0, 5).map((f) => (
                      <li key={f} className="flex items-start gap-1.5 text-[11px] leading-snug text-muted-foreground">
                        <Check size={11} className="mt-0.5 shrink-0 text-[#22c55e]" /> {f}
                      </li>
                    ))}
                  </ul>
                </button>
              );
            })}
          </div>

          <p className="text-xs leading-relaxed text-muted-foreground">
            You won&apos;t be charged during the trial. Next you&apos;ll set it up on its page in My Services
            {isBot ? " — add your business details and AI key, then go live when you're ready" : " — your settings, AI key and everything else are there"}.
            You can change plan later from the Billing tab.
          </p>

          {error && (
            <div className="mt-4 rounded-lg border border-destructive/25 bg-destructive/8 px-3.5 py-2.5 text-[13px] text-destructive">
              {error}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} className="flex-1">Cancel</Button>
          <Button onClick={handleAdd} disabled={saving} className="flex-2 gap-2" data-testid="trial-start">
            {saving ? <Loader2 size={14} className="animate-spin" /> : <>Start free trial <ArrowRight size={13} /></>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface MyChatbot {
  _id: string;
  name: string;
  template?: string;
  status: "draft" | "active" | "inactive";
  description?: string;
  channels?: { website?: { enabled?: boolean }; whatsapp?: { enabled?: boolean }; instagram?: { enabled?: boolean } };
  billing?: { tier?: "basic" | "pro" | "custom"; status?: string; trialEndsAt?: string; nextBillingDate?: string; monthlyFee?: number; currency?: string; isFreeForever?: boolean };
}

const trialDaysLeft = (iso?: string) =>
  iso ? Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000)) : null;

// ── Service card (design D, owner choice 2026-12-09) ─────────────────────
// Logo + title, status chip top right, type and plan chips under the title,
// a short description, one coloured line saying what needs doing (trial,
// next payment, payment due, draft, paused), then three stats and the
// buttons at the bottom so every card lines up.
type Tone = "ok" | "warn" | "bad" | "mute" | "brand";
const TONE: Record<Tone, string> = { ok: "#16a34a", warn: "#d97706", bad: "#dc2626", mute: "#64748b", brand: "#7c3aed" };
const TYPE_CHIP: Record<string, { label: string; color: string }> = {
  chatbot: { label: "Chatbot", color: "#db2777" },
  agent: { label: "Agent", color: "#7c3aed" },
  automation: { label: "Automation", color: "#16a34a" },
};
interface CardModel {
  key: string; icon: string; color: string; title: string; type: string; desc: string;
  status: { label: string; tone: Tone }; tier: string;
  line: { text: string; tone: Tone; progress?: number };
  stats: { label: string; value: string; testId?: string }[];
  primary: { label: string; href: string; testId?: string };
  pause?: { paused: boolean; title: string; onClick: () => void };
  onDelete: () => void; testId: string;
}
const tierName = (t?: string) => (t === "pro" ? "Pro" : t === "custom" ? "Custom" : "Basic");
const shortDate = (d?: string) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "");
const price = (n?: number, c = "USD") => `${c} ${(n || 0).toLocaleString("en-US")}`;
// Trial or paid-month line shared by every type.
function billingLine(o: { status: string; trialEnd?: string; next?: string; fee?: number; currency?: string; free?: boolean }): CardModel["line"] {
  if (o.free) return { text: "Free forever", tone: "ok" };
  if (o.status === "past_due" || o.status === "expired") return { text: "Payment due — paused until it's paid", tone: "bad" };
  if (o.status === "suspended") return { text: "Suspended — contact us at billing@logicmate.io", tone: "bad" };
  if (o.status === "cancelled") return { text: "Cancelled", tone: "mute" };
  if (o.status === "trial") {
    const left = trialDaysLeft(o.trialEnd) ?? 0;
    return { text: `Trial ends ${shortDate(o.trialEnd)} (${left} day${left === 1 ? "" : "s"} left)${o.fee ? ` · then ${price(o.fee, o.currency)}/mo` : ""}`, tone: "warn", progress: Math.min(100, Math.max(4, ((30 - left) / 30) * 100)) };
  }
  if (o.next) return { text: `Paid · next payment ${shortDate(o.next)} (${price(o.fee, o.currency)})`, tone: "ok" };
  return { text: "Active", tone: "ok" };
}

function ServiceCard({ c }: { c: CardModel }) {
  const router = useRouter();
  const tc = TYPE_CHIP[c.type] || TYPE_CHIP.agent;
  const tone = TONE[c.line.tone];
  const st = TONE[c.status.tone];
  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-card p-4" data-testid={c.testId}>
      <div className="flex items-start gap-3">
        <div className="flex size-11 shrink-0 items-center justify-center rounded-[11px] border text-[22px]" style={{ background: `${c.color}15`, borderColor: `${c.color}30` }}>{c.icon}</div>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-[15px] leading-snug font-semibold text-foreground" title={c.title}>{c.title}</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap" style={{ background: `${tc.color}18`, color: tc.color }} data-testid="card-type">{tc.label}</span>
            <span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap", c.tier === "Basic" ? "text-foreground" : "border-primary/40 text-primary")} data-testid="card-tier">{c.tier}</span>
          </div>
        </div>
        <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap" style={{ background: `${st}18`, color: st }} data-testid="card-status">{c.status.label}</span>
      </div>
      {c.desc && <p className="line-clamp-2 text-[13px] leading-relaxed text-muted-foreground">{c.desc}</p>}
      <div className="flex flex-col gap-1.5 rounded-lg px-3 py-2.5 text-[12.5px] font-semibold" style={{ background: `${tone}14`, color: tone }} data-testid="card-line">
        <span>{c.line.text}</span>
        {c.line.progress !== undefined && (
          <div className="h-1.5 overflow-hidden rounded-full bg-black/10 dark:bg-white/10"><i className="block h-full rounded-full" style={{ width: `${c.line.progress}%`, background: tone }} /></div>
        )}
      </div>
      <div className="flex-1" />
      <div className="grid grid-cols-3 items-stretch gap-2">
        {c.stats.map((x) => (
          <div key={x.label} className="min-w-0 rounded-lg border px-1.5 py-2 text-center" data-testid={x.testId}>
            <p className="line-clamp-2 text-[13px] leading-tight font-bold break-words text-foreground" title={x.value}>{x.value}</p>
            <p className="mt-0.5 line-clamp-2 text-[11px] leading-tight text-muted-foreground" title={x.label}>{x.label}</p>
          </div>
        ))}
      </div>
      <div className="flex items-stretch gap-2">
        <Button onClick={() => router.push(c.primary.href)} className="flex-1 gap-1.5 text-[13px]" data-testid={c.primary.testId}>
          <Settings2 size={14} /> {c.primary.label}
        </Button>
        {c.pause && (
          <Button variant="outline" size="icon" onClick={c.pause.onClick} title={c.pause.title} className={c.pause.paused ? "text-[#16a34a]" : "text-[#d97706]"}>
            {c.pause.paused ? <Play size={14} /> : <Pause size={14} />}
          </Button>
        )}
        <Button variant="outline" size="icon" onClick={c.onDelete} title="Remove" className="border-destructive/20 bg-destructive/6 text-destructive">
          <Trash2 size={14} />
        </Button>
      </div>
    </div>
  );
}

const PAGE_SIZE = 12;
const CHANNEL_NAME = { website: "Website", whatsapp: "WhatsApp", instagram: "Instagram" } as const;

// One page for everything the user has subscribed to: chatbots (their own
// Chatbot docs) next to agents and automations (UserModule docs). Adding a
// new service happens on /dashboard/services (Browse Services).
export function MyModulesPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [agents, setAgents] = useState<UserModule[]>([]);
  const [chatbots, setChatbots] = useState<MyChatbot[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [kindFilter, setKindFilter] = useState<"all" | "chatbot" | "pipeline">("all");
  const [deleteTarget, setDeleteTarget] = useState<UserModule | null>(null);
  const [deleteBot, setDeleteBot] = useState<MyChatbot | null>(null);
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [search, statusFilter, kindFilter]);

  useEffect(() => { fetchModules(); }, []);

  // Old deep link (marketing "Get started" → signup → here with
  // ?openModule=<slug>) now opens that service on Browse Services.
  useEffect(() => {
    const slug = searchParams.get("openModule");
    if (!slug) return;
    router.replace(`/dashboard/services?open=${encodeURIComponent(slug)}`, { scroll: false });
  }, [searchParams, router]);

  const fetchModules = async () => {
    setLoading(true);
    const [mods, bots] = await Promise.allSettled([api.get("/userservices/my"), api.get("/chatbots")]);
    if (mods.status === "fulfilled") setAgents(mods.value.data?.data || mods.value.data || []);
    if (bots.status === "fulfilled") setChatbots(bots.value.data?.data || bots.value.data || []);
    setLoading(false);
  };

  const toggleModule = async (id: string) => {
    try { await api.patch(`/userservices/${id}/toggle`); fetchModules(); } catch {}
  };

  const deleteModule = async () => {
    if (!deleteTarget) return;
    try {
      await api.delete(`/userservices/${deleteTarget._id}`);
      toast.success("Service removed");
      fetchModules();
    } catch {
      toast.error("Failed to remove service");
    }
    setDeleteTarget(null);
  };

  const deleteChatbot = async () => {
    if (!deleteBot) return;
    try {
      await api.delete(`/chatbots/${deleteBot._id}`);
      toast.success("Chatbot deleted");
      fetchModules();
    } catch {
      toast.error("Failed to delete chatbot");
    }
    setDeleteBot(null);
  };

  const q = search.toLowerCase();
  const filtered = kindFilter === "chatbot" ? [] : agents.filter((m) => {
    const matchSearch = !q || m.name.toLowerCase().includes(q) || m.niche?.toLowerCase().includes(q);
    const matchStatus = statusFilter === "all" || m.status === statusFilter;
    return matchSearch && matchStatus;
  });
  const filteredBots = kindFilter === "pipeline" ? [] : chatbots.filter((b) => {
    const matchSearch = !q || b.name.toLowerCase().includes(q) || (b.template || "").includes(q);
    const onTrial = b.billing?.status === "trial";
    const matchStatus = statusFilter === "all" || b.status === statusFilter || (statusFilter === "trial" && onTrial)
      || (statusFilter === "paused" && b.status === "inactive");
    return matchSearch && matchStatus;
  });
  const total = filtered.length + filteredBots.length;

  const clock = (h: number, m: number) => `${h === 0 ? 12 : h > 12 ? h - 12 : h}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
  // Small AI costs need more than 2 decimals: one document read is about a cent.
  const fmtCost = (n: number) => (!n ? "$0.00" : n < 0.001 ? "< $0.001" : n < 1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);

  // The card's three numbers. The document tracker has no run schedule: it
  // reads files as they're added and sends reminders at its own local time.
  const cardStats = (module: UserModule) => {
    const tracker = module.pipelineType === "document_tracker" || module.pipelineType === "payment_reminders";
    const r = module.trackerReminder;
    const place = r?.timezone ? r.timezone.split("/").pop()!.replace(/_/g, " ") : "";
    // Appointment reminders: no AI, no runs — only its morning email time.
    if (module.pipelineType === "appointment_reminders") {
      return [{ label: place ? `Morning email (${place})` : "Morning email", value: r ? clock(r.hour, r.minute) : "—", testId: "card-reminders" }];
    }
    return [
      { label: tracker ? "Files read" : "Runs", value: String(module.usage?.runs ?? module.totalRuns ?? 0), testId: "card-runs" },
      { label: "AI cost", value: fmtCost(module.usage?.cost ?? module.totalCost ?? 0), testId: "card-cost" },
      tracker
        ? { label: place ? `Reminders (${place})` : "Reminders", value: r ? `Daily ${clock(r.hour, r.minute)}` : "—", testId: "card-reminders" }
        : { label: "Schedule", value: formatSchedule(module), testId: "card-schedule" },
    ];
  };

  // Format schedule display
  const formatSchedule = (module: UserModule) => {
    if (!module.scheduleFrequency || module.scheduleFrequency === "manual") return "Manual";
    const time = module.scheduleTime || "08:00";
    const [h, m] = time.split(":").map(Number);
    const ampm = h >= 12 ? "PM" : "AM";
    const hour = h === 0 ? 12 : h > 12 ? h - 12 : h;
    return `${module.scheduleFrequency === "daily" ? "Daily" : "Weekly"} ${hour}:${String(m).padStart(2, "0")} ${ampm}`;
  };

  const botCards: CardModel[] = filteredBots.map((bot) => {
    const meta = CHATBOT_TEMPLATE_META[bot.template || "custom"] || CHATBOT_TEMPLATE_META.custom;
    const b = bot.billing || {};
    const bs = b.status || "trial";
    const channels = (["website", "whatsapp", "instagram"] as const).filter((ch) => bot.channels?.[ch]?.enabled);
    const blocked = ["past_due", "suspended", "cancelled"].includes(bs) && !b.isFreeForever;
    const days = bs === "trial" ? trialDaysLeft(b.trialEndsAt) : null;
    let line = billingLine({ status: bs, trialEnd: b.trialEndsAt, next: b.nextBillingDate, fee: b.monthlyFee, currency: b.currency, free: b.isFreeForever });
    if (!blocked && bot.status === "draft") line = { text: "Draft — not answering yet. Switch it on in Overview when it's ready.", tone: "brand" };
    else if (!blocked && bot.status === "inactive") line = { text: "Paused — switch it back on in Overview any time", tone: "mute" };
    return {
      key: `bot-${bot._id}`, testId: "my-chatbot-card", icon: meta.emoji, color: "#db2777", title: bot.name, type: "chatbot",
      desc: bot.description || `${meta.name} chatbot for your website${channels.includes("whatsapp") ? ", WhatsApp" : ""}${channels.includes("instagram") ? " and Instagram" : ""}.`,
      status: blocked ? { label: bs === "suspended" ? "Suspended" : bs === "cancelled" ? "Cancelled" : "Payment due", tone: "bad" }
        : bot.status === "active" ? { label: "Live", tone: "ok" } : bot.status === "draft" ? { label: "Draft", tone: "warn" } : { label: "Paused", tone: "mute" },
      tier: tierName(b.tier), line,
      stats: [
        days !== null ? { label: "Trial left", value: `${days} day${days === 1 ? "" : "s"}` }
          : { label: "Next payment", value: b.isFreeForever ? "Free" : blocked ? "Due now" : shortDate(b.nextBillingDate) || "—" },
        { label: "Channels", value: channels.length ? channels.map((ch) => CHANNEL_NAME[ch]).join(", ") : "None yet" },
        { label: "Per month", value: b.isFreeForever ? "Free" : price(b.monthlyFee, b.currency) },
      ],
      primary: { label: "Configure", href: `/dashboard/chatbots/${bot._id}` },
      onDelete: () => setDeleteBot(bot),
    };
  });
  const moduleCards: CardModel[] = filtered.map((m) => {
    const svc = m.moduleId;
    const tracker = m.pipelineType === "document_tracker" || m.pipelineType === "payment_reminders" || m.pipelineType === "appointment_reminders";
    const running = ["active", "trial"].includes(m.status);
    let line = billingLine({ status: m.status, trialEnd: m.trialEndDate, next: m.nextRenewalDate, fee: m.plan?.monthlyFee, currency: m.plan?.currency, free: m.isFreeForever });
    if (m.status === "paused") line = { text: tracker ? "Paused — no reminders are sent until you resume" : "Paused — resume any time", tone: "mute" };
    const statusLabel: Record<string, { label: string; tone: Tone }> = {
      active: { label: "Active", tone: "ok" }, trial: { label: "Trial", tone: "warn" }, paused: { label: "Paused", tone: "mute" },
      expired: { label: "Payment due", tone: "bad" }, suspended: { label: "Suspended", tone: "bad" }, cancelled: { label: "Cancelled", tone: "mute" },
    };
    return {
      key: `svc-${m._id}`, testId: "my-service-card", icon: svc?.icon || "🤖", color: svc?.color || "#7c3aed", title: m.name, type: m.moduleType,
      desc: svc?.tagline || (m.name !== m.moduleName ? m.moduleName : "") || m.niche || "",
      status: statusLabel[m.status] || { label: m.status, tone: "mute" }, tier: m.isFreeForever ? "Free" : tierName(m.plan?.tier), line,
      stats: cardStats(m),
      primary: { label: "Open", href: `/dashboard/modules/${m._id}`, testId: "open-service" },
      pause: ["active", "trial", "paused"].includes(m.status) ? {
        paused: !running,
        title: tracker ? (running ? "Pause reminders" : "Resume reminders") : (running ? "Pause" : "Resume"),
        onClick: () => toggleModule(m._id),
      } : undefined,
      onDelete: () => setDeleteTarget(m),
    };
  });
  const cards = [...botCards, ...moduleCards];
  const pages = Math.max(1, Math.ceil(cards.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const pageCards = cards.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const go = (n: number) => { setPage(n); window.scrollTo({ top: 0, behavior: "smooth" }); };

  return (
    <div>
      {/* Header */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="mb-1 text-xl font-bold text-foreground">My Services</h1>
          <p className="text-sm text-muted-foreground">Your chatbots, agents and automations in one place.</p>
        </div>
        <Button onClick={() => router.push("/dashboard/services")} className="gap-2">
          <Plus size={15} /> Add Service
        </Button>
      </div>

      {/* Filters */}
      <div className="mb-5 flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-[200px] flex-1">
          <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search services..." className="h-8 w-full pl-7.5 text-[13px]" />
        </div>
        <Combobox
          value={kindFilter}
          onChange={(v) => setKindFilter((v || "all") as typeof kindFilter)}
          options={[
            { value: "all", label: "All types" },
            { value: "chatbot", label: "Chatbots" },
            { value: "pipeline", label: "Agents & automations" },
          ]}
          className="w-auto min-w-[170px]"
        />
        <Combobox
          value={statusFilter}
          onChange={(v) => setStatusFilter(v || "all")}
          options={[
            { value: "all", label: "All Status" },
            { value: "active", label: "Active / Live" },
            { value: "trial", label: "Trial" },
            { value: "draft", label: "Draft" },
            { value: "paused", label: "Paused" },
            { value: "expired", label: "Expired" },
          ]}
          className="w-auto min-w-[150px]"
        />
        <span className="ml-auto text-xs text-muted-foreground">{total} service{total !== 1 ? "s" : ""}</span>
      </div>

      {/* Grid */}
      {loading ? (
        <div className="p-15 text-center">
          <Loader2 size={28} className="mx-auto animate-spin text-primary" />
        </div>
      ) : total === 0 ? (
        <div className="rounded-xl border bg-card px-6 py-15 text-center">
          <Package size={40} className="mx-auto mb-4 text-muted-foreground" />
          <h2 className="mb-2 text-base font-semibold text-foreground">{search || statusFilter !== "all" || kindFilter !== "all" ? "No services found" : "No services yet"}</h2>
          <p className="mb-5 text-sm text-muted-foreground">{search ? "Try a different search term." : "Browse services to start your first 30-day free trial."}</p>
          <Button onClick={() => router.push("/dashboard/services")} className="gap-2">
            <Plus size={15} /> Browse Services
          </Button>
        </div>
      ) : (
        <>
          <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 320px), 1fr))" }}>
            {pageCards.map((c) => <ServiceCard key={c.key} c={c} />)}
          </div>
          {pages > 1 && (
            <div className="mt-6 flex flex-wrap items-center justify-center gap-1.5" data-testid="services-pager">
              <Button variant="outline" size="sm" disabled={current <= 1} onClick={() => go(current - 1)}><ChevronLeft size={14} /> Previous</Button>
              {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
                <Button key={n} size="sm" variant={n === current ? "default" : "outline"} className="min-w-8" onClick={() => go(n)} aria-current={n === current ? "page" : undefined}>{n}</Button>
              ))}
              <Button variant="outline" size="sm" disabled={current >= pages} onClick={() => go(current + 1)}>Next <ChevronRight size={14} /></Button>
            </div>
          )}
        </>
      )}


      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this service?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget && `"${deleteTarget.name}" will be removed. This can't be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={deleteModule} className="bg-destructive text-white hover:bg-destructive/90">
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={!!deleteBot} onOpenChange={(open) => !open && setDeleteBot(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this chatbot?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteBot && `"${deleteBot.name}" and its knowledge base and conversations will be deleted. This can't be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={deleteChatbot} className="bg-destructive text-white hover:bg-destructive/90">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
