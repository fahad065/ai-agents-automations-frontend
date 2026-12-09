"use client";

import { useState, useEffect } from "react";
import { useTheme } from "@/hooks/use-theme";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import {
  Package, Plus, Play, Pause, Trash2,
  Loader2, Search, Check, Settings2,
  MessageCircle, ArrowRight,
} from "lucide-react";
import { toast } from "sonner";
import { PipelineStatusWidget } from "./pipeline-status-widget";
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
  moduleId?: {
    name: string; slug: string;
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

const STATUS_CONFIG: Record<string, string> = {
  active:    "bg-[#22c55e]/10 text-[#22c55e]",
  trial:     "bg-[#f59e0b]/10 text-[#f59e0b]",
  paused:    "bg-secondary text-muted-foreground",
  expired:   "bg-destructive/10 text-destructive",
  cancelled: "bg-secondary text-muted-foreground",
};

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
  channels?: { website?: { enabled?: boolean }; whatsapp?: { enabled?: boolean }; instagram?: { enabled?: boolean } };
  billing?: { tier?: "basic" | "pro" | "custom"; status?: string; trialEndsAt?: string };
}

const BOT_STATUS: Record<string, { className: string; label: string }> = {
  active: { className: "bg-[#22c55e]/10 text-[#22c55e]", label: "Live" },
  draft: { className: "bg-[#f59e0b]/10 text-[#f59e0b]", label: "Draft" },
  inactive: { className: "bg-secondary text-muted-foreground", label: "Paused" },
};

const trialDaysLeft = (iso?: string) =>
  iso ? Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000)) : null;

// One page for everything the user has subscribed to: chatbots (their own
// Chatbot docs) next to agents and automations (UserModule docs). Adding a
// new service happens on /dashboard/services (Browse Services).
export function MyModulesPage() {
  const { colors } = useTheme();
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
    const tracker = module.pipelineType === "document_tracker";
    const r = module.trackerReminder;
    const place = r?.timezone ? r.timezone.split("/").pop()!.replace(/_/g, " ") : "";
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
        <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))" }}>
          {filteredBots.map((bot) => {
            const meta = CHATBOT_TEMPLATE_META[bot.template || "custom"] || CHATBOT_TEMPLATE_META.custom;
            const st = BOT_STATUS[bot.status] || BOT_STATUS.draft;
            const days = bot.billing?.status === "trial" ? trialDaysLeft(bot.billing?.trialEndsAt) : null;
            const channels = (["website", "whatsapp", "instagram"] as const).filter((c) => bot.channels?.[c]?.enabled);
            return (
              <div key={bot._id} className="flex flex-col rounded-xl border bg-card p-4.5" data-testid="my-chatbot-card">
                <div className="mb-2.5 flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-[10px] border border-primary/20 bg-primary/[0.06] text-xl">{meta.emoji}</div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">{bot.name}</p>
                      <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                        <MessageCircle size={10} /> {meta.name} chatbot · {bot.billing?.tier === "pro" ? "Pro" : bot.billing?.tier === "custom" ? "Custom" : "Basic"}
                      </p>
                    </div>
                  </div>
                  <span className={cn("shrink-0 rounded-full px-2 py-0.75 text-[10px] font-semibold", st.className)}>{st.label}</span>
                </div>
                <div className="mb-3 flex gap-1.5">
                  <div className="flex-1 rounded-md border bg-background px-2 py-1.5 text-center">
                    <p className="text-[11px] font-bold text-foreground">{days !== null ? `${days} day${days === 1 ? "" : "s"}` : bot.billing?.status === "active" ? "Paid" : "—"}</p>
                    <p className="text-[10px] text-muted-foreground">{days !== null ? "Trial left" : "Billing"}</p>
                  </div>
                  <div className="flex-1 rounded-md border bg-background px-2 py-1.5 text-center">
                    <p className="truncate text-[11px] font-bold text-foreground capitalize">{channels.length ? channels.join(", ") : "None yet"}</p>
                    <p className="text-[10px] text-muted-foreground">Channels</p>
                  </div>
                </div>
                <div className="mt-auto flex items-stretch gap-1.5">
                  <Button onClick={() => router.push(`/dashboard/chatbots/${bot._id}`)} className="flex-1 gap-1.5 text-xs">
                    <Settings2 size={13} /> Configure
                  </Button>
                  <Button variant="outline" size="icon" onClick={() => setDeleteBot(bot)} title="Delete" className="border-destructive/20 bg-destructive/6 text-destructive">
                    <Trash2 size={13} />
                  </Button>
                </div>
              </div>
            );
          })}
          {filtered.map((module) => {
            const scClass = STATUS_CONFIG[module.status] || STATUS_CONFIG.paused;
            return (
              <div key={module._id} className="rounded-xl border bg-card p-4.5">
                {/* Card header */}
                <div className="mb-2.5 flex items-start justify-between">
                  <div className="flex items-center gap-2.5">
                    <div
                      className="flex size-10 shrink-0 items-center justify-center rounded-[10px] border text-xl"
                      style={{ background: `${(module.moduleId as any)?.color || "#7c3aed"}15`, borderColor: `${(module.moduleId as any)?.color || "#7c3aed"}25` }}
                    >
                      {(module.moduleId as any)?.icon || "🤖"}
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-foreground">{module.name}</p>
                      <p className="text-[11px] text-muted-foreground">{module.moduleName}</p>
                    </div>
                  </div>
                  <span className={cn("rounded-full px-2 py-0.75 text-[10px] font-semibold", scClass)}>
                    {module.status}
                  </span>
                </div>

                {/* Niche */}
                {module.niche && (
                  <p className="mb-2.5 text-xs leading-relaxed text-muted-foreground">{module.niche}</p>
                )}

                {/* Stats row */}
                <div className="mb-3 flex gap-1.5">
                  {cardStats(module).map((s, i) => (
                    <div key={i} className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1.5 text-center" data-testid={s.testId}>
                      <p className="overflow-hidden text-[11px] font-bold text-ellipsis whitespace-nowrap text-foreground">{s.value}</p>
                      <p className="overflow-hidden text-[10px] text-ellipsis whitespace-nowrap text-muted-foreground" title={s.label}>{s.label}</p>
                    </div>
                  ))}
                </div>

                {/* Pipeline status widget */}
                <div className="mb-2.5">
                  <PipelineStatusWidget
                    userModuleId={module._id}
                    colors={colors}
                    onRunNow={() => router.push(`/dashboard/modules/${module._id}`)}
                  />
                </div>

                {/* Configure & Run button + pause + delete */}
                <div className="flex items-stretch gap-1.5">
                  <Button onClick={() => router.push(`/dashboard/modules/${module._id}`)} className="flex-1 gap-1.5 text-xs" data-testid="open-service">
                    <Settings2 size={13} /> Open
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={() => toggleModule(module._id)}
                    title={module.pipelineType === "document_tracker"
                      ? (["active", "trial"].includes(module.status) ? "Pause reminders" : "Resume reminders")
                      : (["active", "trial"].includes(module.status) ? "Pause" : "Resume")}
                    className={["active", "trial"].includes(module.status) ? "text-[#f59e0b]" : "text-[#22c55e]"}
                  >
                    {["active", "trial"].includes(module.status) ? <Pause size={13} /> : <Play size={13} />}
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={() => setDeleteTarget(module)}
                    title="Remove"
                    className="border-destructive/20 bg-destructive/6 text-destructive"
                  >
                    <Trash2 size={13} />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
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
