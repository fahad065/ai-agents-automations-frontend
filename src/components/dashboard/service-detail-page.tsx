"use client";

// One agent/automation the customer subscribed to — opened from My
// Services. Everything about it lives here, in tabs (same vertical-nav
// layout as the chatbot page): Overview, Settings, Runs (what ran, its
// steps and log, run again) and Billing (same bank-transfer flow as
// chatbots). Chatbots keep their own page at /dashboard/chatbots/[id].
// Services that work on their own (the Document Expiry & Renewal Tracker)
// swap Settings for their own tabs and have no "Run now".

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeft, Bell, Building2, CalendarDays, CalendarPlus, CheckCircle2, ChevronDown, ChevronRight, CreditCard, ExternalLink, FileSpreadsheet, FileText, Info, ListOrdered,
  Loader2, Pause, Play, Receipt, RefreshCw, Save, Settings2, Terminal, Trash2, Users, XCircle,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/auth.store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Combobox } from "@/components/ui/combobox";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { SubscriptionBillingTab } from "./subscription-billing-tab";
import { ApiKeyDialog, PROVIDERS } from "./api-key-dialog";
import { DocumentsTab, ImportTab, RemindersTab, TrackerCustomLimitsCard, useTrackerSummary } from "./document-tracker-tabs";
import { BusinessTab, CustomersTab, InvoicesTab, PaymentImportTab, PaymentRemindersTab, PaymentsCustomLimitsCard, usePaymentSummary } from "./payment-reminders-tabs";
import {
  AppointmentsTab, ApptBusinessTab, ApptCustomLimitsCard, ApptImportTab, ApptRemindersTab, CalendarsTab, ClientsTab, WaitlistTab, useApptSummary,
} from "./appointment-reminders-tabs";

interface ServiceRow {
  _id: string;
  name: string;
  moduleName: string;
  moduleType: "agent" | "automation";
  pipelineType?: string;
  status: string;
  paused: boolean;
  scheduleFrequency: string;
  scheduleTime: string;
  scheduleDays: string[];
  customPrompt?: string;
  useCustomPrompt?: boolean;
  aiProvider?: "auto" | "openai" | "anthropic" | "gemini";
  totalRuns: number;
  totalCost: number;
  lastRunAt?: string;
  // Counted from the run records (file reads included); cost is tokens x list price.
  usage?: { runs: number; failed: number; runsThisMonth: number; cost: number; costThisMonth: number };
  trialEndDate?: string;
  nextRenewalDate?: string;
  isFreeForever?: boolean;
  plan?: { tier?: string; monthlyFee?: number; currency?: string };
  userId?: string;
  moduleId?: { name: string; slug: string; icon?: string; color?: string; capabilities?: string[] };
}

interface Run {
  _id: string;
  runId: string;
  status: string;
  currentStep?: number;
  currentStepLabel?: string;
  totalSteps?: number;
  title?: string;
  resultUrl?: string;
  errorMessage?: string;
  totalCost?: number;
  createdAt: string;
  completedAt?: string;
  logs?: string[];
}

type TabKey = "overview" | "settings" | "runs" | "billing" | "documents" | "import" | "reminders" | "invoices" | "customers" | "business"
  | "appointments" | "clients" | "waitlist" | "calendars";
type TabDef = { key: TabKey; label: string; icon: typeof Info };
const TABS: TabDef[] = [
  { key: "overview", label: "Overview", icon: Info },
  { key: "settings", label: "Settings", icon: Settings2 },
  { key: "runs", label: "Runs", icon: Terminal },
  { key: "billing", label: "Billing", icon: CreditCard },
];
// Document tracker: works on its own — no schedule, no Run now.
const TRACKER_TABS: TabDef[] = [
  { key: "overview", label: "Overview", icon: Info },
  { key: "documents", label: "Documents", icon: FileText },
  { key: "import", label: "Import", icon: FileSpreadsheet },
  { key: "reminders", label: "Reminders", icon: Bell },
  { key: "runs", label: "File reading", icon: Terminal },
  { key: "billing", label: "Billing", icon: CreditCard },
];
// Invoice & Payment Reminders: also works on its own.
const PAYMENTS_TABS: TabDef[] = [
  { key: "overview", label: "Overview", icon: Info },
  { key: "invoices", label: "Invoices", icon: Receipt },
  { key: "customers", label: "Customers", icon: Users },
  { key: "import", label: "Import", icon: FileSpreadsheet },
  { key: "reminders", label: "Reminders", icon: Bell },
  { key: "business", label: "Business details", icon: Building2 },
  { key: "runs", label: "File reading", icon: Terminal },
  { key: "billing", label: "Billing", icon: CreditCard },
];
// Appointment Reminders & Waitlist: works on its own, no AI (no File reading tab).
const APPT_TABS: TabDef[] = [
  { key: "overview", label: "Overview", icon: Info },
  { key: "appointments", label: "Appointments", icon: CalendarDays },
  { key: "clients", label: "Clients", icon: Users },
  { key: "waitlist", label: "Waitlist", icon: ListOrdered },
  { key: "calendars", label: "Calendars", icon: CalendarPlus },
  { key: "import", label: "Import", icon: FileSpreadsheet },
  { key: "reminders", label: "Reminders", icon: Bell },
  { key: "business", label: "Business details", icon: Building2 },
  { key: "billing", label: "Billing", icon: CreditCard },
];
const ALL_KEYS = new Set<string>([...TABS, ...TRACKER_TABS, ...PAYMENTS_TABS, ...APPT_TABS].map((t) => t.key));

const STATUS_PILL: Record<string, string> = {
  active: "bg-[#22c55e]/10 text-[#22c55e]",
  trial: "bg-[#f59e0b]/10 text-[#f59e0b]",
  paused: "bg-muted text-muted-foreground",
  expired: "bg-destructive/10 text-destructive",
  suspended: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground",
};

const RUN_PILL: Record<string, string> = {
  completed: "bg-[#22c55e]/10 text-[#22c55e]",
  complete: "bg-[#22c55e]/10 text-[#22c55e]",
  running: "bg-[#f59e0b]/10 text-[#f59e0b]",
  pending: "bg-[#f59e0b]/10 text-[#f59e0b]",
  failed: "bg-destructive/10 text-destructive",
};

const fieldLabel = (t: string) => <Label className="mb-1.5 block text-xs font-medium text-muted-foreground">{t}</Label>;
const fmtDate = (d?: string) => (d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—");
// Small AI costs need more than 2 decimals: one document read is about a cent.
const fmtCost = (n: number) => (!n ? "$0.00" : n < 0.001 ? "< $0.001" : n < 1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);
const fmtTime = (d?: string) => (d ? new Date(d).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

function Card({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mb-4 overflow-hidden rounded-xl border bg-card">
      <div className="flex items-center justify-between gap-2 border-b px-5 py-3.5">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {right}
      </div>
      <div className="p-5">{children}</div>
    </div>
  );
}

export function ServiceDetailPage({ id }: { id: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuthStore();
  const isAdmin = user?.role === "admin";
  const [tab, setTab] = useState<TabKey>(() => {
    const t = searchParams.get("tab");
    return t && ALL_KEYS.has(t) ? (t as TabKey) : "overview";
  });
  const [svc, setSvc] = useState<ServiceRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [starting, setStarting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isOwner = !!svc && !!user && String(svc.userId) === String((user as any)._id);

  // Strip ?tab= once read so a refresh doesn't fight the user's clicks.
  useEffect(() => {
    if (searchParams.get("tab")) router.replace(`/dashboard/modules/${id}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await api.get(`/userservices/${id}`);
      setSvc(res.data?.data || res.data);
    } catch {
      setNotFound(true);
    }
    setLoading(false);
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const runNow = async () => {
    setStarting(true);
    try {
      await api.post(`/userservices/${id}/run`);
      toast.success("Started — follow it in the Runs tab.");
      setTab("runs");
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Couldn't start it");
    }
    setStarting(false);
  };

  const togglePause = async () => {
    try {
      const res = await api.patch(`/userservices/${id}/toggle`);
      setSvc(res.data?.data || res.data);
      toast.success((res.data?.paused ?? res.data?.data?.paused) ? "Paused" : "Resumed");
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Couldn't change it");
    }
  };

  const remove = async () => {
    try {
      await api.delete(`/userservices/${id}`);
      toast.success("Service removed");
      router.push("/dashboard/modules");
    } catch {
      toast.error("Failed to remove service");
    }
  };

  const isTracker = svc?.pipelineType === "document_tracker";
  const isPayments = svc?.pipelineType === "payment_reminders";
  const isAppts = svc?.pipelineType === "appointment_reminders";
  const worksAlone = isTracker || isPayments || isAppts;
  const tabs = isTracker ? TRACKER_TABS : isPayments ? PAYMENTS_TABS : isAppts ? APPT_TABS : TABS;
  const activeTab: TabKey = tabs.some((t) => t.key === tab) ? tab : "overview";

  if (loading) return <div className="p-15 text-center"><Loader2 size={24} className="mx-auto animate-spin text-primary" /></div>;
  if (notFound || !svc) {
    return (
      <div className="rounded-xl border bg-card px-6 py-15 text-center">
        <p className="mb-4 text-sm text-muted-foreground">This service doesn&apos;t exist or isn&apos;t yours.</p>
        <Button nativeButton={false} render={<Link href="/dashboard/modules" />}>Back to My Services</Button>
      </div>
    );
  }

  const color = svc.moduleId?.color || "#7c3aed";
  const pill = STATUS_PILL[svc.status] || STATUS_PILL.paused;

  return (
    <div>
      {/* Header */}
      <Link href="/dashboard/modules" className="mb-3 inline-flex items-center gap-1.5 text-xs text-muted-foreground no-underline hover:text-foreground">
        <ArrowLeft size={13} /> My Services
      </Link>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border text-2xl" style={{ background: `${color}15`, borderColor: `${color}30` }}>
            {svc.moduleId?.icon || "⚡"}
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold text-foreground">{svc.name}</h1>
            <p className="text-xs text-muted-foreground">
              {svc.moduleName} · <span className="capitalize">{svc.moduleType}</span> · {svc.plan?.tier === "pro" ? "Pro" : svc.plan?.tier === "custom" ? "Custom" : "Basic"} plan
            </p>
          </div>
        </div>
        <span className={cn("rounded-full px-2.5 py-1 text-xs font-semibold capitalize", pill)} data-testid="service-status">{svc.status}</span>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-[220px_1fr]">
        <nav className="flex flex-row gap-1 overflow-x-auto rounded-xl border bg-card p-2 md:flex-col md:self-start md:overflow-visible">
          {tabs.map(({ key, label, icon: Icon }) => (
            <button key={key} onClick={() => setTab(key)} data-testid={`tab-${key}`}
              className={cn("flex shrink-0 items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                activeTab === key ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground")}>
              <Icon size={15} /> {label}
            </button>
          ))}
        </nav>

        <div className="min-w-0">
          {activeTab === "overview" && (
            <OverviewTab svc={svc} isOwner={isOwner} canRun={!worksAlone} starting={starting} onRun={runNow} onTogglePause={togglePause}
              onDelete={() => setConfirmDelete(true)} onRename={(s) => setSvc(s)} />
          )}
          {isTracker && ["documents", "import", "reminders"].includes(activeTab) && (
            <TrackerTabs tab={activeTab} serviceId={id} canEdit={isOwner || isAdmin} />
          )}
          {isPayments && ["invoices", "customers", "import", "reminders", "business"].includes(activeTab) && (
            <PaymentTabs tab={activeTab} serviceId={id} canEdit={isOwner || isAdmin} />
          )}
          {isAppts && ["appointments", "clients", "waitlist", "calendars", "import", "reminders", "business"].includes(activeTab) && (
            <ApptTabs tab={activeTab} serviceId={id} canEdit={isOwner || isAdmin} />
          )}
          {activeTab === "settings" && <SettingsTab svc={svc} canEdit={isOwner} onSaved={setSvc} />}
          {activeTab === "runs" && <RunsTab serviceId={id} trackerSid={isTracker ? id : undefined} paymentsSid={isPayments ? id : undefined} canRun={isOwner && !worksAlone} starting={starting} onRun={runNow}
            intro={isTracker ? "Each uploaded file is read once with your own AI key. Failed reads can be retried from the document's menu."
              : isPayments ? "Each uploaded invoice is read once with your own AI key. Failed reads can be retried from the invoice's menu." : undefined} />}
          {activeTab === "billing" && isTracker && isAdmin && <TrackerCustomLimitsCard serviceId={id} />}
          {activeTab === "billing" && isPayments && isAdmin && <PaymentsCustomLimitsCard serviceId={id} />}
          {activeTab === "billing" && isAppts && isAdmin && <ApptCustomLimitsCard serviceId={id} />}
          {activeTab === "billing" && (
            <SubscriptionBillingTab basePath={`/userservices/${id}`} pricingMethod="patch" isAdmin={isAdmin}
              upgradeBlurb="Pro raises your limits and adds the extra features listed on this service's page." />
          )}
        </div>
      </div>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this service?</AlertDialogTitle>
            <AlertDialogDescription>&quot;{svc.name}&quot; will be cancelled and removed from My Services. This can&apos;t be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={remove} className="bg-destructive text-white hover:bg-destructive/90">Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ── Overview ────────────────────────────────────────────────
function OverviewTab({ svc, isOwner, canRun, starting, onRun, onTogglePause, onDelete, onRename }: {
  svc: ServiceRow; isOwner: boolean; canRun: boolean; starting: boolean;
  onRun: () => void; onTogglePause: () => void; onDelete: () => void; onRename: (s: ServiceRow) => void;
}) {
  const [name, setName] = useState(svc.name);
  const [saving, setSaving] = useState(false);
  const [now] = useState(() => Date.now());
  const trialDays = svc.status === "trial" && svc.trialEndDate
    ? Math.max(0, Math.ceil((new Date(svc.trialEndDate).getTime() - now) / 86400000)) : null;

  const saveName = async () => {
    if (!name.trim() || name.trim() === svc.name) return;
    setSaving(true);
    try {
      const res = await api.patch(`/userservices/${svc._id}`, { name: name.trim().slice(0, 120) });
      onRename(res.data?.data || res.data);
      toast.success("Name saved");
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Failed to save");
    }
    setSaving(false);
  };

  const isTrackerSvc = svc.pipelineType === "document_tracker" || svc.pipelineType === "payment_reminders";
  const noAi = svc.pipelineType === "appointment_reminders";
  const allStats: { label: string; value: string; testId?: string }[] = [
    { label: trialDays !== null ? "Trial left" : "Next payment", value: svc.isFreeForever ? "Free" : trialDays !== null ? `${trialDays} day${trialDays === 1 ? "" : "s"}` : fmtDate(svc.nextRenewalDate) },
    { label: isTrackerSvc ? "Files read" : "Runs", value: String(svc.usage?.runs ?? svc.totalRuns ?? 0), testId: "runs-count" },
    { label: "AI cost (your key)", value: fmtCost(svc.usage?.cost ?? svc.totalCost ?? 0), testId: "ai-cost-total" },
    { label: "AI cost this month", value: fmtCost(svc.usage?.costThisMonth ?? 0), testId: "ai-cost-month" },
  ];
  const stats = noAi ? allStats.slice(0, 1) : allStats;

  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-xl border bg-card px-4 py-3" data-testid={s.testId}>
            <p className="truncate text-sm font-bold text-foreground">{s.value}</p>
            <p className="text-[11px] text-muted-foreground">{s.label}</p>
          </div>
        ))}
      </div>

      {!noAi && <p className="-mt-2 mb-4 text-[11px] text-muted-foreground" data-testid="ai-cost-note">
        AI cost is an estimate: each {isTrackerSvc ? "file read" : "run"} reports the tokens it used, priced at the provider&apos;s list price.
        It&apos;s charged to your own AI key — your provider&apos;s billing page shows the exact amount.
        {svc.usage?.runs ? ` ${svc.usage.runsThisMonth} this month${svc.usage.failed ? `, ${svc.usage.failed} failed (a read refused before the AI call costs nothing)` : ""}.` : ""}
        {svc.lastRunAt ? ` Last ${isTrackerSvc ? "read" : "run"}: ${fmtTime(svc.lastRunAt)}.` : ""}
      </p>}

      <Card title="Service">
        <div className="mb-4">
          {fieldLabel("Name")}
          <div className="flex gap-2">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} disabled={!isOwner} />
            {isOwner && (
              <Button onClick={saveName} disabled={saving || !name.trim() || name.trim() === svc.name} className="gap-1.5">
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save
              </Button>
            )}
          </div>
        </div>
        {svc.moduleId?.capabilities?.length ? (
          <div className="flex flex-wrap gap-1.5">
            {svc.moduleId.capabilities.map((c) => (
              <span key={c} className="rounded-md border bg-background px-2 py-1 text-[11px] text-muted-foreground">{c}</span>
            ))}
          </div>
        ) : null}
      </Card>

      {!noAi && <AiKeyCard svc={svc} canEdit={isOwner} onSaved={onRename} />}

      {isOwner && (
        <Card title="Actions">
          <div className="flex flex-wrap gap-2">
            {canRun && (
              <Button onClick={onRun} disabled={starting || svc.paused} className="gap-1.5">
                {starting ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} Run now
              </Button>
            )}
            <Button variant="outline" onClick={onTogglePause} className="gap-1.5">
              {svc.paused ? <><Play size={14} /> Resume</> : <><Pause size={14} /> Pause</>}
            </Button>
            <Button variant="outline" onClick={onDelete} className="gap-1.5 border-destructive/20 text-destructive hover:text-destructive">
              <Trash2 size={14} /> Remove
            </Button>
          </div>
          {svc.paused && <p className="mt-3 text-xs text-muted-foreground">{canRun ? "Paused — scheduled runs are skipped until you resume." : "Paused — no reminders are sent until you resume."}</p>}
        </Card>
      )}
    </>
  );
}

// ── Settings ────────────────────────────────────────────────
const DAYS = [
  { value: "1", label: "Mon" }, { value: "2", label: "Tue" }, { value: "3", label: "Wed" }, { value: "4", label: "Thu" },
  { value: "5", label: "Fri" }, { value: "6", label: "Sat" }, { value: "0", label: "Sun" },
];

function SettingsTab({ svc, canEdit, onSaved }: { svc: ServiceRow; canEdit: boolean; onSaved: (s: ServiceRow) => void }) {
  const [form, setForm] = useState({
    scheduleFrequency: svc.scheduleFrequency || "manual",
    scheduleTime: svc.scheduleTime || "08:00",
    scheduleDays: svc.scheduleDays?.length ? svc.scheduleDays : ["1"],
    useCustomPrompt: !!svc.useCustomPrompt,
    customPrompt: svc.customPrompt || "",
  });
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const res = await api.patch(`/userservices/${svc._id}`, { ...form, customPrompt: form.customPrompt.slice(0, 4000) });
      onSaved(res.data?.data || res.data);
      toast.success("Settings saved");
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Failed to save");
    }
    setSaving(false);
  };

  const toggleDay = (d: string) => setForm((f) => {
    const days = f.scheduleDays.includes(d) ? f.scheduleDays.filter((x) => x !== d) : [...f.scheduleDays, d];
    return { ...f, scheduleDays: days.length ? days : [d] };
  });

  return (
    <>
      <Card title="Schedule">
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div>
            {fieldLabel("How often it runs")}
            <Combobox value={form.scheduleFrequency} onChange={(v) => setForm((f) => ({ ...f, scheduleFrequency: v || "manual" }))}
              options={[{ value: "manual", label: "Only when I click Run now" }, { value: "daily", label: "Every day" }, { value: "weekly", label: "Weekly" }]} />
          </div>
          {form.scheduleFrequency !== "manual" && (
            <div>
              {fieldLabel("At (24-hour)")}
              <Input type="time" value={form.scheduleTime} onChange={(e) => setForm((f) => ({ ...f, scheduleTime: e.target.value }))} />
            </div>
          )}
        </div>
        {form.scheduleFrequency === "weekly" && (
          <div className="mt-3.5 flex flex-wrap gap-1.5">
            {DAYS.map((d) => (
              <button key={d.value} onClick={() => toggleDay(d.value)}
                className={cn("rounded-md border px-3 py-1.5 text-xs font-semibold",
                  form.scheduleDays.includes(d.value) ? "border-primary bg-primary/10 text-[#a78bfa]" : "bg-background text-muted-foreground")}>
                {d.label}
              </button>
            ))}
          </div>
        )}
      </Card>

      <Card title="Custom instructions" right={<Switch checked={form.useCustomPrompt} onCheckedChange={(v) => setForm((f) => ({ ...f, useCustomPrompt: !!v }))} disabled={!canEdit} />}>
        <p className="mb-2 text-xs text-muted-foreground">Optional extra instructions for this service, used on every run.</p>
        {form.useCustomPrompt && (
          <Textarea rows={4} value={form.customPrompt} maxLength={4000} disabled={!canEdit}
            onChange={(e) => setForm((f) => ({ ...f, customPrompt: e.target.value }))} placeholder="e.g. Keep every summary under 100 words." />
        )}
      </Card>

      {canEdit && (
        <div className="flex justify-end">
          <Button onClick={save} disabled={saving} className="gap-2">
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save settings
          </Button>
        </div>
      )}
    </>
  );
}

// ── Runs ────────────────────────────────────────────────────
function RunsTab({ serviceId, trackerSid, paymentsSid, canRun, starting, onRun, intro }: { serviceId: string; trackerSid?: string; paymentsSid?: string; canRun: boolean; starting: boolean; onRun: () => void; intro?: string }) {
  const readsPath = trackerSid ? `/document-tracker/${trackerSid}/reads/` : paymentsSid ? `/payment-reminders/${paymentsSid}/reads/` : null;
  const [runs, setRuns] = useState<Run[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [logs, setLogs] = useState<Record<string, string[]>>({});
  const [reads, setReads] = useState<Record<string, ReadResult | null>>({});
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get("/pipeline-runs", { params: { userserviceId: serviceId, page, limit: 15 } });
      const data = res.data?.data && Array.isArray(res.data.data) ? res.data : res.data?.data || res.data;
      setRuns(data.data || []);
      setPages(data.pages || 1);
    } catch {
      toast.error("Couldn't load runs");
    }
    setLoading(false);
  }, [serviceId, page]);

  useEffect(() => { load(); }, [load, starting]);

  // Refresh every 10 s while something is still running.
  const busy = runs.some((r) => r.status === "running" || r.status === "pending");
  useEffect(() => {
    if (!busy) return;
    timer.current = setInterval(load, 10000);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [busy, load]);

  const toggle = async (run: Run) => {
    if (open === run.runId) { setOpen(null); return; }
    setOpen(run.runId);
    try {
      const res = await api.get(`/pipeline-runs/${encodeURIComponent(run.runId)}`);
      const full = res.data?.data || res.data;
      setLogs((l) => ({ ...l, [run.runId]: full.logs || [] }));
    } catch {
      setLogs((l) => ({ ...l, [run.runId]: ["Couldn't load the log."] }));
    }
    // Document tracker / invoices: what the AI read from this file.
    if (readsPath) {
      try {
        const res = await api.get(`${readsPath}${encodeURIComponent(run.runId)}`);
        setReads((m) => ({ ...m, [run.runId]: res.data?.data || res.data }));
      } catch {
        setReads((m) => ({ ...m, [run.runId]: null }));
      }
    }
  };

  return (
    <Card title="Runs" right={
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={() => { setLoading(true); load(); }} className="gap-1.5"><RefreshCw size={13} /> Refresh</Button>
        {canRun && <Button size="sm" onClick={onRun} disabled={starting} className="gap-1.5">{starting ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Run now</Button>}
      </div>
    }>
      {intro && <p className="mb-3 text-xs text-muted-foreground">{intro}</p>}
      {loading ? (
        <div className="p-8 text-center"><Loader2 size={20} className="mx-auto animate-spin text-primary" /></div>
      ) : runs.length === 0 ? (
        <p className="p-6 text-center text-sm text-muted-foreground" data-testid="runs-empty">No runs yet.</p>
      ) : (
        <div className="flex flex-col gap-2" data-testid="runs-list">
          {runs.map((r) => {
            const isOpen = open === r.runId;
            const running = r.status === "running" || r.status === "pending";
            return (
              <div key={r.runId} className="overflow-hidden rounded-lg border bg-background">
                <button onClick={() => toggle(r)} className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left">
                  {isOpen ? <ChevronDown size={14} className="shrink-0 text-muted-foreground" /> : <ChevronRight size={14} className="shrink-0 text-muted-foreground" />}
                  {r.status === "failed" ? <XCircle size={15} className="shrink-0 text-destructive" />
                    : running ? <Loader2 size={15} className="shrink-0 animate-spin text-[#f59e0b]" />
                    : <CheckCircle2 size={15} className="shrink-0 text-[#22c55e]" />}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-foreground">
                      {r.title || (running ? `Step ${r.currentStep || 1}${r.totalSteps ? `/${r.totalSteps}` : ""} · ${r.currentStepLabel || "Working"}` : r.status === "failed" ? "Run failed" : "Run")}
                    </p>
                    <p className="text-[11px] text-muted-foreground">{fmtTime(r.createdAt)}{r.totalCost ? ` · $${r.totalCost.toFixed(3)} AI cost` : ""}</p>
                  </div>
                  <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold capitalize", RUN_PILL[r.status] || "bg-muted text-muted-foreground")}>{r.status}</span>
                </button>
                {isOpen && (
                  <div className="border-t px-3.5 py-3">
                    {r.errorMessage && <p className="mb-2 rounded-md bg-destructive/8 px-3 py-2 text-xs text-destructive">{r.errorMessage}</p>}
                    {r.resultUrl && /^https:\/\//.test(r.resultUrl) && (
                      <a href={r.resultUrl} target="_blank" rel="noopener noreferrer" className="mb-2 inline-flex items-center gap-1 text-xs font-semibold text-[#a78bfa] no-underline">
                        <ExternalLink size={12} /> Open the result
                      </a>
                    )}
                    {readsPath && <ReadResultPanel read={reads[r.runId]} running={running} fields={paymentsSid ? INVOICE_READ_FIELDS : READ_FIELDS} />}
                    {readsPath && <p className="mb-1 mt-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Log</p>}
                    <pre className="max-h-72 overflow-auto rounded-md bg-[#0d0d0d] p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[#d4d4d4]" data-testid="run-log">
                      {logs[r.runId] === undefined ? "Loading…" : logs[r.runId].length ? logs[r.runId].join("\n") : "No log lines yet."}
                    </pre>
                    {r.status === "failed" && canRun && (
                      <Button size="sm" variant="outline" onClick={onRun} disabled={starting} className="mt-2 gap-1.5"><RefreshCw size={13} /> Run again</Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {pages > 1 && (
            <div className="mt-2 flex items-center justify-center gap-2">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
              <span className="text-xs text-muted-foreground">Page {page} of {pages}</span>
              <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

// ── What the AI read from one file (document tracker) ────────
interface ReadResult {
  found: boolean;
  title?: string;
  fileName?: string;
  status?: string;
  extractionStatus?: string | null;
  extractionError?: string | null;
  fields?: Record<string, string | number | boolean>;
  ambiguous?: string[];
  confidence?: number | null;
  provider?: string | null;
  model?: string | null;
  readAt?: string | null;
}

const READ_FIELDS: { key: string; label: string; date?: boolean }[] = [
  { key: "title", label: "Document" },
  { key: "category", label: "Type" },
  { key: "holderName", label: "Holder / name" },
  { key: "documentNumber", label: "Number / ID" },
  { key: "issuer", label: "Issued by" },
  { key: "issueDate", label: "Issue date", date: true },
  { key: "expiryDate", label: "Expiry date", date: true },
  { key: "renewalDate", label: "Renewal date", date: true },
  { key: "noticeDays", label: "Notice period" },
  { key: "autoRenews", label: "Renews automatically" },
];

const INVOICE_READ_FIELDS: { key: string; label: string; date?: boolean }[] = [
  { key: "direction", label: "To collect / to pay" },
  { key: "partyName", label: "Customer / supplier" },
  { key: "invoiceNumber", label: "Invoice number" },
  { key: "amount", label: "Amount" },
  { key: "currency", label: "Currency" },
  { key: "issueDate", label: "Issue date", date: true },
  { key: "dueDate", label: "Due date", date: true },
  { key: "customerEmail", label: "Customer email" },
];

const fmtIsoDate = (v: string) => {
  const d = new Date(`${v}T00:00:00Z`);
  return isNaN(d.getTime()) ? v : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

function ReadResultPanel({ read, running, fields: FIELDS = READ_FIELDS }: { read: ReadResult | null | undefined; running: boolean; fields?: typeof READ_FIELDS }) {
  if (read === undefined) return <p className="text-xs text-muted-foreground">Loading what the AI read…</p>;
  if (running) return <p className="text-xs text-muted-foreground">Still reading — the details appear here when it finishes.</p>;
  if (read === null) return <p className="text-xs text-muted-foreground">Couldn&apos;t load what the AI read.</p>;
  if (!read.found) {
    return <p className="text-xs text-muted-foreground" data-testid="read-result-none">Nothing to show: this document was deleted, or read again later (the newest read shows the result).</p>;
  }
  const fields = read.fields || {};
  const unsure = new Set(read.ambiguous || []);
  const rows = FIELDS.filter((f) => (fields[f.key] !== undefined && fields[f.key] !== "") || unsure.has(f.key));
  const show = (f: (typeof READ_FIELDS)[number]) => {
    const v = fields[f.key];
    if (v === undefined || v === "" || v === null) return null;
    if (f.key === "direction") return v === "pay" ? "To pay (a supplier's bill)" : "To collect (our invoice)";
    if (f.key === "amount") return Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (f.date) return fmtIsoDate(String(v));
    if (f.key === "noticeDays") return `${v} days`;
    if (f.key === "autoRenews") return v ? "Yes" : "No";
    if (f.key === "category") return String(v).replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
    return String(v);
  };
  const who = read.provider ? (AI_NAMES[read.provider] || read.provider) : null;
  return (
    <div data-testid="read-result">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">What the AI read</p>
        {who && <span className="text-[11px] text-muted-foreground">{who}{read.model ? ` · ${read.model}` : ""}{typeof read.confidence === "number" ? ` · ${Math.round(read.confidence * 100)}% sure` : ""}</span>}
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">The AI couldn&apos;t find any details in this file — fill them in by hand.</p>
      ) : (
        <div className="overflow-hidden rounded-md border">
          {rows.map((f) => {
            const value = show(f);
            return (
              <div key={f.key} className="grid grid-cols-[130px_1fr] gap-3 border-b px-3 py-1.5 text-xs last:border-b-0 sm:grid-cols-[160px_1fr]">
                <span className="text-muted-foreground">{f.label}</span>
                <span className={cn("min-w-0 break-words", value ? "font-medium text-foreground" : "text-[#d97706]")}>
                  {value ?? "Not sure — please check"}
                  {value && unsure.has(f.key) && <span className="ml-1.5 text-[#d97706]">(not sure)</span>}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {read.status === "needs_review" && (
        <p className="mt-2 text-[11px] text-muted-foreground">Nothing is tracked until you check these and click <strong>Confirm &amp; track</strong> in the Documents tab. What you change there is what gets tracked.</p>
      )}
    </div>
  );
}

// ── Document tracker tabs (one shared summary: limits, usage, settings) ──
function TrackerTabs({ tab, serviceId, canEdit }: { tab: TabKey; serviceId: string; canEdit: boolean }) {
  const { summary, reload, setSummary } = useTrackerSummary(serviceId);
  const tzDone = useRef(false);

  // First visit: use the browser's time zone so reminders arrive in the morning, not at 08:00 UTC.
  useEffect(() => {
    if (!summary || summary.timezoneSet || !canEdit || tzDone.current) return;
    tzDone.current = true;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!tz || tz === summary.settings.timezone) return;
    api.patch(`/document-tracker/${serviceId}/settings`, { timezone: tz })
      .then((res) => setSummary((s) => (s ? { ...s, timezoneSet: true, settings: res.data?.data || res.data } : s)))
      .catch(() => { /* leave UTC; the customer can pick it on the Reminders tab */ });
  }, [summary, canEdit, serviceId, setSummary]);

  if (tab === "documents") return <DocumentsTab serviceId={serviceId} canEdit={canEdit} summary={summary} reloadSummary={reload} />;
  if (tab === "import") return <ImportTab serviceId={serviceId} canEdit={canEdit} summary={summary} onImported={reload} />;
  return <RemindersTab serviceId={serviceId} canEdit={canEdit} summary={summary}
    onSaved={(settings) => setSummary((s) => (s ? { ...s, settings, timezoneSet: true } : s))} />;
}

// ── Invoice & Payment Reminders tabs (one shared summary) ──
function PaymentTabs({ tab, serviceId, canEdit }: { tab: TabKey; serviceId: string; canEdit: boolean }) {
  const { summary, reload } = usePaymentSummary(serviceId);
  const tzDone = useRef(false);
  // First visit: the browser's time zone, so the daily list arrives in the morning.
  useEffect(() => {
    if (!summary || summary.timezoneSet || !canEdit || tzDone.current) return;
    tzDone.current = true;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!tz || tz === summary.settings.timezone) return;
    api.patch(`/payment-reminders/${serviceId}/settings`, { timezone: tz }).then(() => reload()).catch(() => undefined);
  }, [summary, canEdit, serviceId, reload]);
  if (tab === "invoices") return <InvoicesTab serviceId={serviceId} canEdit={canEdit} summary={summary} reloadSummary={reload} />;
  if (tab === "customers") return <CustomersTab serviceId={serviceId} canEdit={canEdit} summary={summary} />;
  if (tab === "import") return <PaymentImportTab serviceId={serviceId} canEdit={canEdit} summary={summary} onImported={reload} />;
  if (tab === "business") return <BusinessTab serviceId={serviceId} canEdit={canEdit} summary={summary} onSaved={reload} />;
  return <PaymentRemindersTab serviceId={serviceId} canEdit={canEdit} summary={summary} onSaved={reload} />;
}

// ── Appointment Reminders & Waitlist tabs (one shared summary) ──
function ApptTabs({ tab, serviceId, canEdit }: { tab: TabKey; serviceId: string; canEdit: boolean }) {
  const { summary, reload } = useApptSummary(serviceId);
  const tzDone = useRef(false);
  // First visit: the browser's time zone, so reminders use local time.
  useEffect(() => {
    if (!summary || summary.timezoneSet || !canEdit || tzDone.current) return;
    tzDone.current = true;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!tz) return;
    api.patch(`/appointment-reminders/${serviceId}/settings`, { timezone: tz }).then(() => reload()).catch(() => undefined);
  }, [summary, canEdit, serviceId, reload]);
  if (tab === "appointments") return <AppointmentsTab serviceId={serviceId} canEdit={canEdit} summary={summary} reloadSummary={reload} />;
  if (tab === "clients") return <ClientsTab serviceId={serviceId} canEdit={canEdit} summary={summary} />;
  if (tab === "waitlist") return <WaitlistTab serviceId={serviceId} canEdit={canEdit} summary={summary} reloadSummary={reload} />;
  if (tab === "calendars") return <CalendarsTab serviceId={serviceId} canEdit={canEdit} summary={summary} reloadSummary={reload} />;
  if (tab === "import") return <ApptImportTab serviceId={serviceId} canEdit={canEdit} onImported={reload} />;
  if (tab === "business") return <ApptBusinessTab serviceId={serviceId} canEdit={canEdit} summary={summary} onSaved={reload} />;
  return <ApptRemindersTab serviceId={serviceId} canEdit={canEdit} summary={summary} onSaved={reload} />;
}

// ── Which AI key this service uses ──────────────────────────
// One key per provider per account (API Keys page); each service picks which
// provider it uses. "Automatic" = the first key on file, OpenAI → Claude → Gemini.
const AI_CHOICES = ["openai", "anthropic", "gemini"] as const;
const AI_NAMES: Record<string, string> = { openai: "OpenAI", anthropic: "Claude", gemini: "Gemini" };

function AiKeyCard({ svc, canEdit, onSaved }: { svc: ServiceRow; canEdit: boolean; onSaved: (s: ServiceRow) => void }) {
  const { user } = useAuthStore();
  const isAdmin = user?.role === "admin";
  const [keys, setKeys] = useState<string[] | null>(null);
  const [value, setValue] = useState<string>(svc.aiProvider || "auto");
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);

  const loadKeys = useCallback(async () => {
    try {
      // Always the OWNER's keys (an admin looking at a client's service needs the client's).
      const res = await api.get("/api-keys", { params: isAdmin && svc.userId ? { userId: svc.userId } : {} });
      const list = res.data?.data || res.data || [];
      setKeys(list.filter((k: { status?: string }) => k.status !== "inactive").map((k: { provider: string }) => k.provider));
    } catch {
      setKeys([]);
    }
  }, [isAdmin, svc.userId]);
  useEffect(() => { loadKeys(); }, [loadKeys]);

  const has = (p: string) => !!keys?.includes(p);
  const firstOnFile = AI_CHOICES.find(has);
  const options = [
    { value: "auto", label: `Automatic${firstOnFile ? ` — uses ${AI_NAMES[firstOnFile]}` : ""}` },
    ...AI_CHOICES.map((p) => ({
      value: p,
      label: `${AI_NAMES[p]} · ${keys === null ? "…" : has(p) ? "key added" : "no key yet"}`,
      icon: PROVIDERS.find((x) => x.provider === p)?.icon,
    })),
  ];

  const save = async (next: string) => {
    const v = next || "auto";
    const prev = value;
    setValue(v);
    setSaving(true);
    try {
      const res = await api.patch(`/userservices/${svc._id}`, { aiProvider: v });
      onSaved(res.data?.data || res.data);
      toast.success(v === "auto" ? "This service now uses your first AI key on file" : `This service now uses your ${AI_NAMES[v]} key`);
    } catch (err: any) {
      setValue(prev);
      toast.error(err?.response?.data?.message || "Couldn't change the AI key");
    }
    setSaving(false);
  };

  const missing = value !== "auto" && keys !== null && !has(value) ? value : null;
  const noneAtAll = value === "auto" && keys !== null && !firstOnFile;

  // Like a new chatbot: the owner's first visit to a service with no usable
  // AI key opens the add-key dialog once (per service, per browser session).
  const [prompted, setPrompted] = useState(false);
  useEffect(() => {
    // Only when there's no AI key at all — a missing chosen provider just
    // shows the inline warning (the tracker falls back to the other keys).
    if (prompted || !canEdit || isAdmin || keys === null || firstOnFile) return;
    const k = `lm_keyprompt_${svc._id}`;
    try { if (sessionStorage.getItem(k)) return; sessionStorage.setItem(k, "1"); } catch { /* ignore */ }
    setPrompted(true);
    setAdding(true);
  }, [prompted, canEdit, isAdmin, keys, firstOnFile, svc._id]);

  return (
    <Card title="AI key" right={saving ? <Loader2 size={14} className="animate-spin text-muted-foreground" /> : null}>
      <p className="mb-3 text-xs text-muted-foreground">
        Which of your own AI keys this service uses. Usage is billed by that provider to you — LogicMate never adds a charge.
        {svc.pipelineType === "document_tracker" || svc.pipelineType === "payment_reminders" ? " If that key can't read a file (no usable model, refused, out of credit), your other keys are tried next." : ""}
      </p>
      <div className="max-w-sm" data-testid="ai-key-picker">
        <Combobox value={value} onChange={save} options={options} disabled={!canEdit || saving} placeholder="Automatic" />
      </div>
      {(missing || noneAtAll) && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-[#f59e0b]/30 bg-[#f59e0b]/8 px-3 py-2 text-xs text-[#b45309]" data-testid="ai-key-missing">
          <span>{missing
            ? `There's no ${AI_NAMES[missing]} key on this account yet.${(svc.pipelineType === "document_tracker" || svc.pipelineType === "payment_reminders") && firstOnFile ? ` Files are read with your ${AI_NAMES[firstOnFile]} key until you add one.` : ""}`
            : "No OpenAI, Claude or Gemini key on this account yet."}</span>
          {canEdit || isAdmin ? (
            <Button size="sm" variant="outline" onClick={() => setAdding(true)} className="h-7 text-xs">Add {missing ? AI_NAMES[missing] : "a"} key</Button>
          ) : null}
        </div>
      )}
      <ApiKeyDialog
        open={adding}
        onClose={() => setAdding(false)}
        onSaved={() => { setAdding(false); loadKeys(); }}
        defaultProvider={missing || "openai"}
        ownerId={isAdmin && svc.userId && String(svc.userId) !== String((user as any)?._id) ? String(svc.userId) : undefined}
        notice={prompted && !firstOnFile
          ? `${svc.name} needs one of your own AI keys (OpenAI, Claude or Gemini) to work. It's saved encrypted on your account and billed by that provider to you.`
          : "Saved encrypted on this account and used only for this account's services."}
        cancelLabel="Not now"
      />
    </Card>
  );
}
