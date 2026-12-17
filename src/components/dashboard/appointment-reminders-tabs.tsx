"use client";

// Appointment Reminders & Waitlist Automation — the tabs on its service page
// (/dashboard/modules/[id]): Appointments, Clients, Waitlist (Pro), Calendars,
// Import, Reminders and Business details. Every route is owner-scoped on the
// server; nothing here uses AI.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  CalendarDays, CalendarPlus, CheckCircle2, Download, FileSpreadsheet, Link2, Loader2, MessageCircle, MoreHorizontal,
  Pencil, Plus, RefreshCw, Save, Search, Send, Trash2, Upload, UserX, XCircle,
} from "lucide-react";
import { api } from "@/lib/api";
import { readSheet, toIsoDate, type DateFormat, type Sheet } from "@/lib/sheet-parse";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { MultiCombobox } from "@/components/ui/multi-combobox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { Card, errMsg, fieldLabel } from "./document-tracker-tabs";
import { ProChip } from "./upload-sources";

// ── Types ───────────────────────────────────────────────────────────────
export interface ApptSettings {
  timezone: string; reminders: number[]; morningEmail: boolean; morningHour: number; morningMinute: number;
  defaultLanguage: "en" | "ar"; defaultDuration: number; waitlistOn: boolean;
}
export interface ApptBusiness { businessName: string; replyToEmail: string; address: string; phone: string; mapUrl: string }
interface Calendar { id: string; kind: "ics" | "google" | "outlook" | "calendly"; label: string; service: string; accountEmail: string; lastSyncAt: string | null; lastError: string; events: number; urlHint: string }
interface WhatsApp { enabled: boolean; phoneNumberId: string; hasToken: boolean; reminderTemplate: string; offerTemplate: string; templateLanguage: string; lastError: string; lastSentAt: string | null }
export interface ApptSummary {
  tier: string; pro: boolean; live: boolean; today: string; settings: ApptSettings; business: ApptBusiness; businessMissing: string | null;
  senderConfigured: boolean; timezoneSet: boolean;
  limits: { appointmentsPerMonth: number; emailsPerMonth: number; calendars: number; waitlist: number };
  usage: { appointmentsThisMonth: number; emailsThisMonth: number; waiting: number; calendars: number };
  counts: { today: number; upcoming: number; unconfirmed: number; noContact: number; monthAttended: number; monthNoShows: number; monthCancelled: number };
  noShowRate: number | null; calendars: Calendar[]; whatsapp: WhatsApp; oauth: { google: boolean; outlook: boolean };
}
interface Appt {
  _id: string; clientId: string | null; clientName: string; service: string; notes: string; startAt: string; date: string; time: string; duration: number;
  when: string; status: string; past: boolean; clientMessage: string; cancelledBy: string; source: string; calendarId: string; pageUrl: string;
  remindersSent: number; lastReminderAt: string | null; lastChannel: string; lastSendError: string;
  email: string; phone: string; language: "en" | "ar"; noContact: boolean; repeatNoShow: boolean; clientOptedOut: boolean; clientAutoReminders: boolean;
}
interface Client { _id: string; name: string; email: string; phone: string; language: "en" | "ar"; notes: string; autoReminders: boolean; optedOut: boolean; bounced: boolean; attended: number; noShows: number; repeatNoShow: boolean }
interface Waiting { _id: string; name: string; email: string; phone: string; language: "en" | "ar"; service: string; calendarId: string; days: number[]; from: string; to: string; dateFrom: string; dateTo: string; status: string }

const unwrap = <T,>(res: { data?: unknown }): T => {
  const body = res.data as { data?: unknown } | undefined;
  if (body && typeof body === "object" && !Array.isArray(body) && "data" in body && !Array.isArray(body.data)) return body.data as T;
  return body as T;
};

export function useApptSummary(serviceId: string) {
  const [summary, setSummary] = useState<ApptSummary | null>(null);
  const reload = useCallback(async () => {
    try { setSummary(unwrap<ApptSummary>(await api.get(`/appointment-reminders/${serviceId}/summary`))); } catch { /* shown by each tab */ }
  }, [serviceId]);
  useEffect(() => { reload(); }, [reload]);
  return { summary, reload };
}

const STATUS_PILL: Record<string, string> = {
  scheduled: "bg-[#f59e0b]/10 text-[#b45309]", confirmed: "bg-[#22c55e]/10 text-[#15803d]", reschedule_requested: "bg-[#ef4444]/10 text-[#b91c1c]",
  cancelled: "bg-muted text-muted-foreground", attended: "bg-[#22c55e]/10 text-[#15803d]", no_show: "bg-destructive/10 text-destructive",
};
const STATUS_LABEL: Record<string, string> = {
  scheduled: "Not confirmed", confirmed: "Confirmed", reschedule_requested: "Wants to reschedule", cancelled: "Cancelled", attended: "Attended", no_show: "No-show",
};
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const REMINDER_PRESETS = [4320, 2880, 1440, 720, 240, 180, 120, 60];
const reminderLabel = (m: number) => (m % 1440 === 0 ? `${m / 1440} day${m === 1440 ? "" : "s"} before` : `${m / 60} hour${m === 60 ? "" : "s"} before`);
const KIND_LABEL: Record<string, string> = { ics: "Calendar link", google: "Google Calendar", outlook: "Outlook", calendly: "Calendly" };
const fmtAgo = (d: string | null) => (d ? new Date(d).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "never");

function waLink(a: Appt, business: ApptBusiness) {
  const text = a.language === "ar"
    ? `مرحبا ${a.clientName}، تذكير بموعدك مع ${business.businessName || "نا"} يوم ${a.when}.${a.service ? ` (${a.service})` : ""}\nأكّد أو غيّر موعدك من هنا: ${a.pageUrl}`
    : `Hello ${a.clientName}, a reminder of your appointment with ${business.businessName || "us"} on ${a.when}${a.service ? ` (${a.service})` : ""}.\nPlease confirm or change it here: ${a.pageUrl}`;
  return `https://wa.me/${a.phone.replace(/[^\d]/g, "")}?text=${encodeURIComponent(text)}`;
}

function UsageBars({ summary }: { summary: ApptSummary }) {
  const rows = [
    { label: "Appointments this month", used: summary.usage.appointmentsThisMonth, max: summary.limits.appointmentsPerMonth },
    { label: "Reminder emails this month", used: summary.usage.emailsThisMonth, max: summary.limits.emailsPerMonth },
  ];
  return (
    <div className="mb-4 grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 200px), 1fr))" }} data-testid="appt-usage">
      {[
        { label: "Today", value: String(summary.counts.today) },
        { label: "Upcoming · not confirmed", value: `${summary.counts.upcoming} · ${summary.counts.unconfirmed}` },
        { label: "No-show rate this month", value: summary.noShowRate === null ? "—" : `${summary.noShowRate}%` },
      ].map((s) => (
        <div key={s.label} className="rounded-xl border bg-card px-4 py-3"><p className="text-sm font-bold text-foreground">{s.value}</p><p className="text-[11px] text-muted-foreground">{s.label}</p></div>
      ))}
      {rows.map((r) => {
        const pct = r.max ? Math.min(100, Math.round((r.used / r.max) * 100)) : 0;
        return (
          <div key={r.label} className="rounded-xl border bg-card px-4 py-3">
            <div className="flex items-baseline justify-between gap-2"><p className="text-sm font-bold text-foreground">{r.used.toLocaleString()} <span className="text-xs font-normal text-muted-foreground">/ {r.max.toLocaleString()}</span></p><span className="text-[11px] text-muted-foreground">{pct}%</span></div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"><div className={cn("h-full rounded-full", pct >= 100 ? "bg-destructive" : pct >= 80 ? "bg-[#f59e0b]" : "bg-primary")} style={{ width: `${pct}%` }} /></div>
            <p className="mt-1 text-[11px] text-muted-foreground">{r.label}</p>
          </div>
        );
      })}
    </div>
  );
}

// ── Appointments ────────────────────────────────────────────────────────
const FILTERS = [
  { key: "upcoming", label: "Upcoming" }, { key: "today", label: "Today" }, { key: "unconfirmed", label: "Not confirmed" },
  { key: "needs_mark", label: "Mark attendance" }, { key: "no_contact", label: "No contact" }, { key: "cancelled", label: "Cancelled" },
  { key: "reschedule_requested", label: "Wants to reschedule" }, { key: "past", label: "Past" },
];

export function AppointmentsTab({ serviceId, canEdit, summary, reloadSummary }: { serviceId: string; canEdit: boolean; summary: ApptSummary | null; reloadSummary: () => void }) {
  const [filter, setFilter] = useState("upcoming");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Appt[]>([]);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [edit, setEdit] = useState<Appt | "new" | null>(null);
  const [deleting, setDeleting] = useState<Appt | null>(null);
  const [stats, setStats] = useState<{ month: string; total: number; attended: number; noShows: number; cancelled: number; fromWaitlist: number; rate: number | null }[]>([]);

  useEffect(() => { const t = setTimeout(() => { setQuery(search); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);
  const load = useCallback(async () => {
    const statusKeys = ["unconfirmed", "needs_mark", "no_contact", "cancelled", "reschedule_requested"];
    const params: Record<string, unknown> = { page, limit: 25, search: query || undefined };
    if (statusKeys.includes(filter)) { params.status = filter; params.range = filter === "needs_mark" ? "past" : "all"; } else params.range = filter;
    try {
      const d = unwrap<{ data: Appt[]; pages: number }>(await api.get(`/appointment-reminders/${serviceId}/appointments`, { params }));
      setRows(d.data || []); setPages(d.pages || 1);
    } catch (e) { toast.error(errMsg(e, "Couldn't load appointments")); }
    setLoading(false);
  }, [serviceId, filter, query, page]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.get(`/appointment-reminders/${serviceId}/stats`).then((r) => setStats(unwrap(r) || [])).catch(() => undefined); }, [serviceId]);

  const refresh = () => { load(); reloadSummary(); };
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast.success(ok); refresh(); } catch (e) { toast.error(errMsg(e, "That didn't work")); }
  };
  const base = `/appointment-reminders/${serviceId}/appointments`;
  const exportCsv = async () => {
    try {
      const res = await api.get(`/appointment-reminders/${serviceId}/export.csv`, { responseType: "blob" });
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement("a"); a.href = url; a.download = `appointments-${summary?.today || "export"}.csv`; a.click(); URL.revokeObjectURL(url);
    } catch (e) { toast.error(errMsg(e, "Couldn't download")); }
  };

  return (
    <>
      {summary && <UsageBars summary={summary} />}
      {summary?.businessMissing && (
        <p className="mb-4 rounded-lg border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-4 py-3 text-xs text-[#b45309]">{summary.businessMissing} on the Business details tab — it goes into every reminder your clients get.</p>
      )}
      <Card title="Appointments" right={
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={refresh} className="gap-1.5"><RefreshCw size={13} /> Refresh</Button>
          <Button size="sm" variant="outline" onClick={exportCsv} className="gap-1.5"><Download size={13} /> CSV</Button>
          {canEdit && <Button size="sm" onClick={() => setEdit("new")} className="gap-1.5" data-testid="appt-add"><Plus size={13} /> Add appointment</Button>}
        </div>
      }>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button key={f.key} onClick={() => { setFilter(f.key); setPage(1); }} data-testid={`appt-filter-${f.key}`}
                className={cn("rounded-full border px-3 py-1 text-xs whitespace-nowrap", filter === f.key ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted")}>
                {f.label}{f.key === "unconfirmed" && summary?.counts.unconfirmed ? ` · ${summary.counts.unconfirmed}` : ""}{f.key === "no_contact" && summary?.counts.noContact ? ` · ${summary.counts.noContact}` : ""}
              </button>
            ))}
          </div>
          <div className="relative ml-auto w-full sm:w-60">
            <Search size={14} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search client or service" className="pl-8" />
          </div>
        </div>
        {loading ? <div className="p-8 text-center"><Loader2 size={20} className="mx-auto animate-spin text-primary" /></div>
          : rows.length === 0 ? (
            <div className="rounded-lg border border-dashed px-6 py-10 text-center" data-testid="appt-empty">
              <CalendarDays size={22} className="mx-auto mb-2 text-muted-foreground" />
              <p className="text-sm text-foreground">{filter === "upcoming" && !query ? "No upcoming appointments yet." : "Nothing matches."}</p>
              {filter === "upcoming" && !query && <p className="mt-1 text-xs text-muted-foreground">Add one by hand, import a spreadsheet, or link your calendar on the Calendars tab.</p>}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {rows.map((a) => (
                <div key={a._id} className="rounded-lg border px-4 py-3" data-testid="appt-row">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold whitespace-nowrap text-foreground">{a.date} · {a.time}</span>
                        <span className="min-w-0 truncate text-sm font-semibold text-foreground">{a.clientName}</span>
                        <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold whitespace-nowrap", STATUS_PILL[a.status])} data-testid="appt-status">{STATUS_LABEL[a.status] || a.status}</span>
                        {a.repeatNoShow && summary?.pro && <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-destructive">Missed before</span>}
                        {a.source === "waitlist" && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-primary">From waitlist</span>}
                      </div>
                      <p className="mt-0.5 text-xs break-words text-muted-foreground">
                        {[a.service, `${a.duration} min`, a.email, a.phone].filter(Boolean).join(" · ")}
                        {a.noContact && <span className="text-[#b45309]"> · No email or phone — add one so reminders can go out</span>}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {a.remindersSent ? `Reminded${a.lastChannel ? ` by ${a.lastChannel === "whatsapp" ? "WhatsApp" : "email"}` : ""}` : "No reminder sent yet"}
                        {a.lastSendError && <span className="text-destructive"> · {a.lastSendError}</span>}
                        {a.clientOptedOut && " · Unsubscribed"}{!a.clientAutoReminders && " · Reminders off for this client"}
                      </p>
                      {a.clientMessage && <p className="mt-1 rounded-md bg-muted px-2 py-1 text-xs text-foreground">“{a.clientMessage}”</p>}
                    </div>
                    {canEdit && (
                      <div className="flex shrink-0 items-center gap-1.5">
                        {a.past && ["scheduled", "confirmed"].includes(a.status) ? (
                          <>
                            <Button size="sm" variant="outline" onClick={() => act(() => api.post(`${base}/${a._id}/status`, { status: "attended" }), "Marked attended")} className="gap-1" data-testid="appt-attended"><CheckCircle2 size={13} /> Attended</Button>
                            <Button size="sm" variant="outline" onClick={() => act(() => api.post(`${base}/${a._id}/status`, { status: "no_show" }), "Marked no-show")} className="gap-1" data-testid="appt-noshow"><UserX size={13} /> No-show</Button>
                          </>
                        ) : !a.past && ["scheduled", "confirmed", "reschedule_requested"].includes(a.status) && a.phone ? (
                          <Button size="sm" variant="outline" nativeButton={false} render={<a href={waLink(a, summary?.business || { businessName: "", replyToEmail: "", address: "", phone: "", mapUrl: "" })} target="_blank" rel="noopener noreferrer" />} className="gap-1" data-testid="appt-whatsapp">
                            <MessageCircle size={13} /> Remind
                          </Button>
                        ) : null}
                        <DropdownMenu>
                          <DropdownMenuTrigger render={<Button size="icon" variant="ghost" className="size-8" data-testid="appt-menu" />}><MoreHorizontal size={15} /></DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => setEdit(a)}><Pencil size={13} /> Edit</DropdownMenuItem>
                            {!a.past && ["scheduled", "confirmed"].includes(a.status) && (
                              <DropdownMenuItem onClick={() => act(() => api.post(`${base}/${a._id}/remind`), "Reminder sent")} data-testid="appt-remind-now"><Send size={13} /> Send reminder now</DropdownMenuItem>
                            )}
                            {!a.past && a.status === "scheduled" && <DropdownMenuItem onClick={() => act(() => api.post(`${base}/${a._id}/status`, { status: "confirmed" }), "Marked confirmed")}><CheckCircle2 size={13} /> Mark confirmed</DropdownMenuItem>}
                            {!a.past && a.status !== "cancelled" && <DropdownMenuItem onClick={() => act(() => api.post(`${base}/${a._id}/status`, { status: "cancelled" }), summary?.pro && summary.settings.waitlistOn ? "Cancelled — the slot is offered to your waitlist" : "Cancelled")} data-testid="appt-cancel"><XCircle size={13} /> Cancel appointment</DropdownMenuItem>}
                            {a.past && ["attended", "no_show"].includes(a.status) && <DropdownMenuItem onClick={() => act(() => api.post(`${base}/${a._id}/status`, { status: a.status === "attended" ? "no_show" : "attended" }), "Changed")}><RefreshCw size={13} /> Mark {a.status === "attended" ? "no-show" : "attended"} instead</DropdownMenuItem>}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => setDeleting(a)} className="text-destructive"><Trash2 size={13} /> Delete</DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        {pages > 1 && (
          <div className="mt-3 flex items-center justify-center gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
            <span className="text-xs text-muted-foreground">Page {page} of {pages}</span>
            <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        )}
      </Card>

      {stats.length > 0 && (
        <Card title="No-shows by month">
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="appt-stats">
              <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1.5 pr-3">Month</th><th className="pr-3">Appointments</th><th className="pr-3">Attended</th><th className="pr-3">No-shows</th><th className="pr-3">Rate</th><th className="pr-3">Cancelled</th><th>From waitlist</th></tr></thead>
              <tbody>{stats.slice(0, 12).map((m) => (
                <tr key={m.month} className="border-t"><td className="py-1.5 pr-3 font-medium">{m.month}</td><td className="pr-3">{m.total}</td><td className="pr-3">{m.attended}</td><td className="pr-3">{m.noShows}</td><td className="pr-3">{m.rate === null ? "—" : `${m.rate}%`}</td><td className="pr-3">{m.cancelled}</td><td>{m.fromWaitlist}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </Card>
      )}

      {edit && summary && <ApptDialog serviceId={serviceId} appt={edit === "new" ? null : edit} summary={summary} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh(); }} />}
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete this appointment?</AlertDialogTitle>
            <AlertDialogDescription>{deleting?.clientName} · {deleting?.when}. No more reminders go out for it. To free the slot for your waitlist, cancel it instead.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => deleting && act(() => api.delete(`${base}/${deleting._id}`), "Deleted").then(() => setDeleting(null))} className="bg-destructive text-white hover:bg-destructive/90">Delete</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function ApptDialog({ serviceId, appt, summary, onClose, onSaved }: { serviceId: string; appt: Appt | null; summary: ApptSummary; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    clientName: appt?.clientName || "", email: appt?.email || "", phone: appt?.phone || "", language: appt?.language || summary.settings.defaultLanguage,
    service: appt?.service || "", date: appt?.date || summary.today, time: appt?.time || "10:00", duration: String(appt?.duration || summary.settings.defaultDuration), notes: appt?.notes || "",
  });
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const save = async () => {
    if (!f.clientName.trim()) { toast.error("Add the client's name"); return; }
    setSaving(true);
    try {
      const body = { ...f, duration: Number(f.duration) };
      if (appt) await api.patch(`/appointment-reminders/${serviceId}/appointments/${appt._id}`, body);
      else await api.post(`/appointment-reminders/${serviceId}/appointments`, body);
      toast.success(appt ? "Saved" : "Appointment added"); onSaved();
    } catch (e) { toast.error(errMsg(e, "Couldn't save")); }
    setSaving(false);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{appt ? "Edit appointment" : "Add an appointment"}</DialogTitle>
          <DialogDescription>Times are in {summary.settings.timezone}. Changing the time restarts its reminders.</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">{fieldLabel("Client *")}<Input value={f.clientName} onChange={set("clientName")} maxLength={200} data-testid="appt-f-client" /></div>
          <div>{fieldLabel("Email")}<Input type="email" value={f.email} onChange={set("email")} maxLength={254} data-testid="appt-f-email" /></div>
          <div>{fieldLabel("WhatsApp / phone (with country code)")}<Input value={f.phone} onChange={set("phone")} placeholder="+971 50 123 4567" maxLength={30} data-testid="appt-f-phone" /></div>
          <div className="sm:col-span-2">{fieldLabel("Service (shown in the reminder)")}<Input value={f.service} onChange={set("service")} maxLength={120} placeholder="e.g. Haircut, Check-up, Consultation" data-testid="appt-f-service" /></div>
          <div>{fieldLabel("Date *")}<Input type="date" value={f.date} onChange={set("date")} data-testid="appt-f-date" /></div>
          <div>{fieldLabel("Time *")}<Input type="time" value={f.time} onChange={set("time")} data-testid="appt-f-time" /></div>
          <div>{fieldLabel("Length (minutes)")}<Input inputMode="numeric" value={f.duration} onChange={set("duration")} /></div>
          <div>{fieldLabel("Reminder language")}<Combobox value={f.language} onChange={(v) => setF((s) => ({ ...s, language: (v as "en" | "ar") || "en" }))} options={[{ value: "en", label: "English" }, { value: "ar", label: "العربية (Arabic)" }]} /></div>
          <div className="sm:col-span-2">{fieldLabel("Notes (only you see these — never sent)")}<Textarea value={f.notes} onChange={set("notes")} rows={2} maxLength={1000} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={saving} className="gap-1.5" data-testid="appt-f-save">{saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Clients ─────────────────────────────────────────────────────────────
export function ClientsTab({ serviceId, canEdit, summary }: { serviceId: string; canEdit: boolean; summary: ApptSummary | null }) {
  const [rows, setRows] = useState<Client[]>([]);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [repeatOnly, setRepeatOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [edit, setEdit] = useState<Client | "new" | null>(null);
  const [deleting, setDeleting] = useState<Client | null>(null);
  useEffect(() => { const t = setTimeout(() => { setQuery(search); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);
  const load = useCallback(async () => {
    try {
      const d = unwrap<{ data: Client[]; pages: number }>(await api.get(`/appointment-reminders/${serviceId}/clients`, { params: { search: query || undefined, filter: repeatOnly ? "repeat" : undefined, page, limit: 25 } }));
      setRows(d.data || []); setPages(d.pages || 1);
    } catch (e) { toast.error(errMsg(e, "Couldn't load clients")); }
  }, [serviceId, query, repeatOnly, page]);
  useEffect(() => { load(); }, [load]);
  return (
    <Card title="Clients" right={canEdit ? <Button size="sm" onClick={() => setEdit("new")} className="gap-1.5" data-testid="client-add"><Plus size={13} /> Add client</Button> : null}>
      <p className="mb-3 text-xs text-muted-foreground">Each client&apos;s email and phone are saved once and used for every appointment. Clients are added for you when an appointment or calendar entry has their contact.</p>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64"><Search size={14} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, email or phone" className="pl-8" /></div>
        {summary?.pro && <label className="flex items-center gap-2 text-xs text-foreground"><Switch checked={repeatOnly} onCheckedChange={(v) => { setRepeatOnly(!!v); setPage(1); }} /> Missed 2 or more</label>}
      </div>
      {rows.length === 0 ? <p className="rounded-lg border border-dashed px-6 py-8 text-center text-sm text-muted-foreground">No clients yet.</p> : (
        <div className="flex flex-col gap-2">
          {rows.map((c) => (
            <div key={c._id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border px-4 py-3" data-testid="client-row">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="min-w-0 truncate text-sm font-semibold text-foreground">{c.name}</p>
                  {c.language === "ar" && <span className="rounded bg-muted px-1.5 text-[10px] font-semibold whitespace-nowrap text-muted-foreground">العربية</span>}
                  {c.optedOut && <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-muted-foreground">Unsubscribed</span>}
                  {c.bounced && <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-destructive">Email bounced</span>}
                  {!c.autoReminders && <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-muted-foreground">Reminders off</span>}
                  {c.repeatNoShow && summary?.pro && <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-destructive">Missed {c.noShows}</span>}
                </div>
                <p className="mt-0.5 text-xs break-words text-muted-foreground">{[c.email, c.phone].filter(Boolean).join(" · ") || "No contact details"} · attended {c.attended}, no-shows {c.noShows}</p>
              </div>
              {canEdit && <div className="flex shrink-0 gap-1">
                <Button size="icon" variant="ghost" className="size-8" onClick={() => setEdit(c)} aria-label="Edit"><Pencil size={14} /></Button>
                <Button size="icon" variant="ghost" className="size-8 text-destructive" onClick={() => setDeleting(c)} aria-label="Delete"><Trash2 size={14} /></Button>
              </div>}
            </div>
          ))}
        </div>
      )}
      {pages > 1 && (
        <div className="mt-3 flex items-center justify-center gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="text-xs text-muted-foreground">Page {page} of {pages}</span>
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
      {edit && <ClientDialog serviceId={serviceId} c={edit === "new" ? null : edit} defaultLanguage={summary?.settings.defaultLanguage || "en"} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete {deleting?.name}?</AlertDialogTitle>
            <AlertDialogDescription>Their appointments stay, without contact details — so no reminders can reach them.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Keep</AlertDialogCancel>
            <AlertDialogAction onClick={async () => { try { await api.delete(`/appointment-reminders/${serviceId}/clients/${deleting!._id}`); toast.success("Deleted"); setDeleting(null); load(); } catch (e) { toast.error(errMsg(e, "Couldn't delete")); } }} className="bg-destructive text-white hover:bg-destructive/90">Delete</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function ClientDialog({ serviceId, c, defaultLanguage, onClose, onSaved }: { serviceId: string; c: Client | null; defaultLanguage: "en" | "ar"; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: c?.name || "", email: c?.email || "", phone: c?.phone || "", language: c?.language || defaultLanguage, notes: c?.notes || "", autoReminders: c ? c.autoReminders : true });
  const [resub, setResub] = useState(false);
  const [saving, setSaving] = useState(false);
  const set = (k: "name" | "email" | "phone" | "notes") => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const save = async () => {
    if (!f.name.trim()) { toast.error("Give the client a name"); return; }
    setSaving(true);
    try {
      const body = { ...f, ...(resub ? { resubscribe: true } : {}) };
      if (c) await api.patch(`/appointment-reminders/${serviceId}/clients/${c._id}`, body); else await api.post(`/appointment-reminders/${serviceId}/clients`, body);
      toast.success("Saved"); onSaved();
    } catch (e) { toast.error(errMsg(e, "Couldn't save")); }
    setSaving(false);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{c ? "Edit client" : "Add a client"}</DialogTitle><DialogDescription>Used for every appointment with this client.</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">{fieldLabel("Name *")}<Input value={f.name} onChange={set("name")} maxLength={200} data-testid="client-f-name" /></div>
          <div>{fieldLabel("Email")}<Input type="email" value={f.email} onChange={set("email")} maxLength={254} data-testid="client-f-email" /></div>
          <div>{fieldLabel("WhatsApp / phone")}<Input value={f.phone} onChange={set("phone")} placeholder="+971 50 123 4567" maxLength={30} data-testid="client-f-phone" /></div>
          <div>{fieldLabel("Reminder language")}<Combobox value={f.language} onChange={(v) => setF((s) => ({ ...s, language: (v as "en" | "ar") || "en" }))} options={[{ value: "en", label: "English" }, { value: "ar", label: "العربية (Arabic)" }]} /></div>
          <div className="sm:col-span-2">{fieldLabel("Notes (only you see these)")}<Textarea value={f.notes} onChange={set("notes")} rows={2} maxLength={1000} /></div>
        </div>
        <label className="flex items-start gap-2.5 rounded-lg border px-3 py-3 text-xs text-foreground">
          <Switch checked={f.autoReminders} onCheckedChange={(v) => setF((s) => ({ ...s, autoReminders: !!v }))} data-testid="client-f-auto" />
          <span><b>Send automatic reminders to this client</b><br /><span className="text-muted-foreground">Switch off for a client you never want reminded — you can still press Send reminder now.</span></span>
        </label>
        {c?.optedOut && (
          <label className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-xs text-foreground">
            <Switch checked={resub} onCheckedChange={(v) => setResub(!!v)} /> {c.name} unsubscribed. Switch on only if they asked to get reminders again.
          </label>
        )}
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={saving} data-testid="client-f-save">{saving ? <Loader2 size={14} className="animate-spin" /> : null} Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Waitlist (Pro) ──────────────────────────────────────────────────────
export function WaitlistTab({ serviceId, canEdit, summary, reloadSummary }: { serviceId: string; canEdit: boolean; summary: ApptSummary | null; reloadSummary: () => void }) {
  const [rows, setRows] = useState<Waiting[]>([]);
  const [offers, setOffers] = useState<{ _id: string; when: string; service: string; status: string; offeredTo: number; createdAt: string }[]>([]);
  const [edit, setEdit] = useState<Waiting | "new" | null>(null);
  const pro = !!summary?.pro;
  const load = useCallback(async () => {
    if (!pro) return;
    try {
      const d = unwrap<{ data: Waiting[]; offers: typeof offers }>(await api.get(`/appointment-reminders/${serviceId}/waitlist`));
      setRows(d.data || []); setOffers(d.offers || []);
    } catch (e) { toast.error(errMsg(e, "Couldn't load the waitlist")); }
  }, [serviceId, pro]);
  useEffect(() => { load(); }, [load]);
  if (!summary) return <div className="p-8 text-center"><Loader2 size={20} className="mx-auto animate-spin text-primary" /></div>;
  if (!pro) {
    return (
      <Card title="Waitlist" right={<ProChip />}>
        <p className="text-sm text-muted-foreground">On Pro, when a client cancels, the freed slot is offered straight away to people waiting for that service and time — the first to tap takes it, and you get the new booking. Upgrade on the Billing tab.</p>
      </Card>
    );
  }
  const cals = summary.calendars;
  const remove = async (w: Waiting) => {
    try { await api.delete(`/appointment-reminders/${serviceId}/waitlist/${w._id}`); toast.success("Removed"); load(); reloadSummary(); } catch (e) { toast.error(errMsg(e, "Couldn't remove")); }
  };
  return (
    <>
      <Card title={`Waitlist (${rows.length} waiting)`} right={canEdit ? <Button size="sm" onClick={() => setEdit("new")} className="gap-1.5" data-testid="wait-add"><Plus size={13} /> Add to waitlist</Button> : null}>
        <p className="mb-3 text-xs text-muted-foreground">
          When an appointment is cancelled at least 2 hours ahead, its slot is offered to up to 3 matching people here, in the order they joined. Each offer lasts 30 minutes; the first to tap takes it.
          {!summary.settings.waitlistOn && <b className="text-[#b45309]"> The waitlist is switched off on the Reminders tab.</b>}
        </p>
        {rows.length === 0 ? <p className="rounded-lg border border-dashed px-6 py-8 text-center text-sm text-muted-foreground">Nobody is waiting.</p> : (
          <div className="flex flex-col gap-2">
            {rows.map((w) => (
              <div key={w._id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border px-4 py-3" data-testid="wait-row">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground">{w.name} <span className="text-xs font-normal text-muted-foreground">{[w.email, w.phone].filter(Boolean).join(" · ")}</span></p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {[w.service || "Any service", w.calendarId ? cals.find((c) => c.id === w.calendarId)?.label || "One calendar" : "",
                      w.days.length ? w.days.map((d) => DAY_NAMES[d]).join(", ") : "Any day", w.from || w.to ? `${w.from || "…"}–${w.to || "…"}` : "Any time",
                      w.dateFrom || w.dateTo ? `${w.dateFrom || "now"} to ${w.dateTo || "any date"}` : ""].filter(Boolean).join(" · ")}
                  </p>
                </div>
                {canEdit && <div className="flex shrink-0 gap-1">
                  <Button size="icon" variant="ghost" className="size-8" onClick={() => setEdit(w)} aria-label="Edit"><Pencil size={14} /></Button>
                  <Button size="icon" variant="ghost" className="size-8 text-destructive" onClick={() => remove(w)} aria-label="Remove"><Trash2 size={14} /></Button>
                </div>}
              </div>
            ))}
          </div>
        )}
      </Card>
      {offers.length > 0 && (
        <Card title="Recent offers">
          <div className="flex flex-col gap-1.5" data-testid="wait-offers">
            {offers.map((o) => (
              <p key={o._id} className="text-xs text-foreground">{o.when}{o.service ? ` · ${o.service}` : ""} — offered to {o.offeredTo} · <b className={o.status === "taken" ? "text-[#15803d]" : o.status === "open" ? "text-primary" : "text-muted-foreground"}>{o.status === "taken" ? "Taken" : o.status === "open" ? "Waiting for a reply" : "Nobody took it"}</b></p>
            ))}
          </div>
        </Card>
      )}
      {edit && <WaitDialog serviceId={serviceId} w={edit === "new" ? null : edit} summary={summary} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); reloadSummary(); }} />}
    </>
  );
}

function WaitDialog({ serviceId, w, summary, onClose, onSaved }: { serviceId: string; w: Waiting | null; summary: ApptSummary; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    name: w?.name || "", email: w?.email || "", phone: w?.phone || "", language: w?.language || summary.settings.defaultLanguage, service: w?.service || "",
    calendarId: w?.calendarId || "", days: (w?.days || []).map(String), from: w?.from || "", to: w?.to || "", dateFrom: w?.dateFrom || "", dateTo: w?.dateTo || "",
  });
  const [saving, setSaving] = useState(false);
  const set = (k: "name" | "email" | "phone" | "service" | "from" | "to" | "dateFrom" | "dateTo") => (e: React.ChangeEvent<HTMLInputElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const save = async () => {
    setSaving(true);
    try {
      const body = { ...f, days: f.days.map(Number) };
      if (w) await api.patch(`/appointment-reminders/${serviceId}/waitlist/${w._id}`, body); else await api.post(`/appointment-reminders/${serviceId}/waitlist`, body);
      toast.success("Saved"); onSaved();
    } catch (e) { toast.error(errMsg(e, "Couldn't save")); }
    setSaving(false);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{w ? "Edit waitlist entry" : "Add to the waitlist"}</DialogTitle><DialogDescription>They&apos;re offered a freed slot that matches what suits them. Leave a field empty for &quot;any&quot;.</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">{fieldLabel("Name *")}<Input value={f.name} onChange={set("name")} maxLength={200} data-testid="wait-f-name" /></div>
          <div>{fieldLabel("Email")}<Input type="email" value={f.email} onChange={set("email")} maxLength={254} data-testid="wait-f-email" /></div>
          <div>{fieldLabel("WhatsApp / phone")}<Input value={f.phone} onChange={set("phone")} maxLength={30} /></div>
          <div>{fieldLabel("Service")}<Input value={f.service} onChange={set("service")} maxLength={120} placeholder="Any service" data-testid="wait-f-service" /></div>
          <div>{fieldLabel("Staff / room calendar")}<Combobox value={f.calendarId} onChange={(v) => setF((s) => ({ ...s, calendarId: v || "" }))} placeholder="Any" options={summary.calendars.map((c) => ({ value: c.id, label: c.label }))} /></div>
          <div className="sm:col-span-2">{fieldLabel("Days")}<MultiCombobox values={f.days} onChange={(v) => setF((s) => ({ ...s, days: v }))} options={DAY_NAMES.map((d, i) => ({ value: String(i), label: d }))} placeholder="Any day" searchPlaceholder="Search" /></div>
          <div>{fieldLabel("From (time)")}<Input type="time" value={f.from} onChange={set("from")} /></div>
          <div>{fieldLabel("To (time)")}<Input type="time" value={f.to} onChange={set("to")} /></div>
          <div>{fieldLabel("From date")}<Input type="date" value={f.dateFrom} onChange={set("dateFrom")} /></div>
          <div>{fieldLabel("Until date")}<Input type="date" value={f.dateTo} onChange={set("dateTo")} /></div>
          <div>{fieldLabel("Language")}<Combobox value={f.language} onChange={(v) => setF((s) => ({ ...s, language: (v as "en" | "ar") || "en" }))} options={[{ value: "en", label: "English" }, { value: "ar", label: "العربية (Arabic)" }]} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={saving} data-testid="wait-f-save">{saving ? <Loader2 size={14} className="animate-spin" /> : null} Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Calendars ───────────────────────────────────────────────────────────
export function CalendarsTab({ serviceId, canEdit, summary, reloadSummary }: { serviceId: string; canEdit: boolean; summary: ApptSummary | null; reloadSummary: () => void }) {
  const router = useRouter();
  const params = useSearchParams();
  const [adding, setAdding] = useState<"ics" | "calendly" | null>(null);
  const [picking, setPicking] = useState<{ kind: string; accountEmail: string; calendars: { id: string; name: string; primary: boolean }[] } | null>(null);
  const [removing, setRemoving] = useState<Calendar | null>(null);
  const [busy, setBusy] = useState(false);
  const handled = useRef(false);

  // Back from Google / Microsoft sign-in: choose which calendars to watch.
  useEffect(() => {
    if (handled.current) return;
    const pick = params.get("pick");
    const err = params.get("calendar_error");
    if (!pick && !err) return;
    handled.current = true;
    router.replace(`/dashboard/modules/${serviceId}?tab=calendars`, { scroll: false });
    if (err) { toast.error(err === "cancelled" ? "Sign-in was cancelled" : "We couldn't connect that calendar — please try again"); return; }
    api.get(`/appointment-reminders/${serviceId}/calendars/remote`).then((r) => setPicking(unwrap(r))).catch((e) => toast.error(errMsg(e, "Couldn't list your calendars")));
  }, [params, router, serviceId]);

  if (!summary) return <div className="p-8 text-center"><Loader2 size={20} className="mx-auto animate-spin text-primary" /></div>;
  const full = summary.calendars.length >= summary.limits.calendars;
  const connect = async (kind: "google" | "outlook") => {
    setBusy(true);
    try { const { url } = unwrap<{ url: string }>(await api.post(`/appointment-reminders/${serviceId}/calendars/connect/${kind}`)); window.location.href = url; }
    catch (e) { toast.error(errMsg(e, "Couldn't start sign-in")); setBusy(false); }
  };
  const sync = async () => {
    setBusy(true);
    try { await api.post(`/appointment-reminders/${serviceId}/calendars/sync`); toast.success("Calendars checked"); reloadSummary(); } catch (e) { toast.error(errMsg(e, "Couldn't check calendars")); }
    setBusy(false);
  };
  return (
    <>
      <Card title={`Calendars (${summary.calendars.length} of ${summary.limits.calendars})`} right={summary.calendars.length ? <Button size="sm" variant="outline" onClick={sync} disabled={busy} className="gap-1.5" data-testid="cal-sync"><RefreshCw size={13} /> Check now</Button> : null}>
        <p className="mb-3 text-xs text-muted-foreground">New and changed appointments are picked up every 15 minutes. LogicMate only reads your calendar — nothing in it is ever changed. A cancelled or deleted entry cancels the appointment{summary.pro ? " and offers the slot to your waitlist" : ""}.</p>
        {summary.calendars.length === 0 ? <p className="mb-3 rounded-lg border border-dashed px-6 py-6 text-center text-sm text-muted-foreground" data-testid="cal-empty">No calendar linked yet.</p> : (
          <div className="mb-3 flex flex-col gap-2">
            {summary.calendars.map((c) => (
              <div key={c.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border px-4 py-3" data-testid="cal-row">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground">{c.label} <span className="ml-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-muted-foreground">{KIND_LABEL[c.kind]}</span></p>
                  <p className="mt-0.5 text-xs break-words text-muted-foreground">{[c.accountEmail || c.urlHint, c.service ? `Service: ${c.service}` : "", `${c.events} upcoming`, `Checked ${fmtAgo(c.lastSyncAt)}`].filter(Boolean).join(" · ")}</p>
                  {c.lastError && <p className="mt-0.5 text-xs text-destructive">{c.lastError}</p>}
                </div>
                {canEdit && <Button size="icon" variant="ghost" className="size-8 text-destructive" onClick={() => setRemoving(c)} aria-label="Remove"><Trash2 size={14} /></Button>}
              </div>
            ))}
          </div>
        )}
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={full} onClick={() => setAdding("ics")} className="gap-1.5" data-testid="cal-add-ics"><Link2 size={13} /> Add a calendar link</Button>
            <Button size="sm" variant="outline" disabled={full || busy || !summary.pro} onClick={() => connect("google")} className="gap-1.5" data-testid="cal-google"><CalendarPlus size={13} /> Google Calendar {!summary.pro && <ProChip />}</Button>
            <Button size="sm" variant="outline" disabled={full || busy || !summary.pro} onClick={() => connect("outlook")} className="gap-1.5" data-testid="cal-outlook"><CalendarPlus size={13} /> Outlook / Microsoft 365 {!summary.pro && <ProChip />}</Button>
            <Button size="sm" variant="outline" disabled={full || !summary.pro} onClick={() => setAdding("calendly")} className="gap-1.5" data-testid="cal-calendly"><CalendarPlus size={13} /> Calendly {!summary.pro && <ProChip />}</Button>
          </div>
        )}
        {full && <p className="mt-2 text-[11px] text-muted-foreground">{summary.pro ? "Your plan's calendars are all used." : "Basic includes 1 calendar link — Pro links up to 10 (Google, Outlook and Calendly sign-in too)."}</p>}
      </Card>
      <Card title="How calendar entries become reminders">
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          <li>The client&apos;s name comes from the guest on the entry, or else the entry&apos;s title.</li>
          <li>An email or phone number in the entry&apos;s guests or notes is saved on the client. If there&apos;s none, the appointment shows <b>No contact</b> — add it once and every later entry with that name uses it.</li>
          <li>The service shown in reminders is the one you set for the calendar (e.g. &quot;Dental check-up&quot;), or the entry&apos;s title.</li>
          <li>All-day entries are ignored.</li>
        </ul>
      </Card>
      {adding && <AddCalendarDialog serviceId={serviceId} kind={adding} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); reloadSummary(); }} />}
      {picking && <PickCalendarsDialog serviceId={serviceId} data={picking} onClose={() => { setPicking(null); reloadSummary(); }} />}
      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Remove &quot;{removing?.label}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>Upcoming appointments that came from it are removed, so no more reminders go out for them. Past ones stay.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Keep</AlertDialogCancel>
            <AlertDialogAction onClick={async () => { try { await api.delete(`/appointment-reminders/${serviceId}/calendars/${removing!.id}`); toast.success("Removed"); setRemoving(null); reloadSummary(); } catch (e) { toast.error(errMsg(e, "Couldn't remove")); } }} className="bg-destructive text-white hover:bg-destructive/90">Remove</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function AddCalendarDialog({ serviceId, kind, onClose, onSaved }: { serviceId: string; kind: "ics" | "calendly"; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ url: "", token: "", label: "", service: "" });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      if (kind === "ics") await api.post(`/appointment-reminders/${serviceId}/calendars/ics`, { url: f.url, label: f.label, service: f.service });
      else await api.post(`/appointment-reminders/${serviceId}/calendars/calendly`, { token: f.token, label: f.label, service: f.service });
      toast.success("Calendar linked — appointments are being read now"); onSaved();
    } catch (e) { toast.error(errMsg(e, "Couldn't link that calendar")); }
    setSaving(false);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{kind === "ics" ? "Add a calendar link" : "Connect Calendly"}</DialogTitle>
          <DialogDescription>{kind === "ics" ? "Paste your calendar's private link (it ends in .ics or starts with webcal://)." : "Paste a Calendly personal access token. Calendly → Integrations & apps → API & webhooks → Get a token."}</DialogDescription></DialogHeader>
        {kind === "ics" ? (
          <>
            <div>{fieldLabel("Calendar link *")}<Input value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" data-testid="cal-f-url" /></div>
            <ul className="list-disc space-y-1 pl-5 text-[11px] text-muted-foreground">
              <li><b>Google Calendar:</b> Settings → your calendar → Integrate calendar → &quot;Secret address in iCal format&quot;.</li>
              <li><b>Outlook:</b> Settings → Calendar → Shared calendars → Publish a calendar → &quot;Can view all details&quot; → ICS link.</li>
              <li><b>Apple Calendar:</b> right-click the calendar → Share → Public calendar → copy the link.</li>
              <li><b>Booking tools</b> (Fresha, SimplyBook, Setmore…): look for &quot;iCal&quot;, &quot;ICS&quot; or &quot;calendar feed&quot;.</li>
            </ul>
          </>
        ) : (
          <div>{fieldLabel("Personal access token *")}<Input type="password" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} data-testid="cal-f-token" /></div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>{fieldLabel("Name (e.g. Dr Sara, Room 2)")}<Input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} maxLength={60} data-testid="cal-f-label" /></div>
          <div>{fieldLabel("Service shown in reminders")}<Input value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })} maxLength={120} placeholder="Use each entry's title" /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={saving || (kind === "ics" ? !f.url.trim() : !f.token.trim())} data-testid="cal-f-save">{saving ? <Loader2 size={14} className="animate-spin" /> : null} Link calendar</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PickCalendarsDialog({ serviceId, data, onClose }: { serviceId: string; data: { kind: string; accountEmail: string; calendars: { id: string; name: string; primary: boolean }[] }; onClose: () => void }) {
  const [adding, setAdding] = useState<string | null>(null);
  const [added, setAdded] = useState<string[]>([]);
  const add = async (c: { id: string; name: string }) => {
    setAdding(c.id);
    try { await api.post(`/appointment-reminders/${serviceId}/calendars/remote`, { remoteId: c.id, label: c.name }); setAdded((a) => [...a, c.id]); toast.success(`"${c.name}" connected`); }
    catch (e) { toast.error(errMsg(e, "Couldn't connect that calendar")); }
    setAdding(null);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>Choose calendars to watch</DialogTitle><DialogDescription>{KIND_LABEL[data.kind]}{data.accountEmail ? ` · ${data.accountEmail}` : ""}. Read-only — nothing is ever changed.</DialogDescription></DialogHeader>
        <div className="flex flex-col gap-2">
          {data.calendars.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
              <p className="min-w-0 truncate text-sm text-foreground">{c.name}{c.primary && <span className="ml-1 text-[11px] text-muted-foreground">(main)</span>}</p>
              {added.includes(c.id) ? <span className="text-xs font-semibold whitespace-nowrap text-[#15803d]">Connected</span>
                : <Button size="sm" variant="outline" disabled={!!adding} onClick={() => add(c)}>{adding === c.id ? <Loader2 size={13} className="animate-spin" /> : "Connect"}</Button>}
            </div>
          ))}
        </div>
        <DialogFooter><Button onClick={onClose}>Done</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Import ──────────────────────────────────────────────────────────────
const IMPORT_FIELDS: { key: string; label: string; required?: boolean; guess: RegExp }[] = [
  { key: "clientName", label: "Client", required: true, guess: /client|customer|patient|name|guest/i },
  { key: "email", label: "Email", guess: /e-?mail/i },
  { key: "phone", label: "Phone / WhatsApp", guess: /phone|mobile|whatsapp|tel/i },
  { key: "service", label: "Service", guess: /service|treatment|type|reason/i },
  { key: "date", label: "Date", required: true, guess: /date|day/i },
  { key: "time", label: "Time", required: true, guess: /time|start|hour/i },
  { key: "duration", label: "Length (minutes)", guess: /duration|length|mins?|minutes/i },
];

export function ApptImportTab({ serviceId, canEdit, onImported }: { serviceId: string; canEdit: boolean; onImported: () => void }) {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [fileName, setFileName] = useState("");
  const [map, setMap] = useState<Record<string, string>>({});
  const [fmt, setFmt] = useState<DateFormat>("dmy");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ row: number; message: string }[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const pick = async (file?: File) => {
    if (!file) return;
    setErrors([]);
    try {
      const s = await readSheet(file);
      setSheet(s); setFileName(file.name);
      const auto: Record<string, string> = {};
      const taken = new Set<number>();
      for (const fd of IMPORT_FIELDS) {
        const i = s.headers.findIndex((h, idx) => !taken.has(idx) && fd.guess.test(h.trim()));
        if (i >= 0) { auto[fd.key] = String(i); taken.add(i); }
      }
      setMap(auto);
    } catch (e) { toast.error(errMsg(e, "Couldn't read that file")); }
  };
  const columnOptions: ComboboxOption[] = useMemo(() => (sheet ? sheet.headers.map((h, i) => ({ value: String(i), label: h || `Column ${i + 1}` })) : []), [sheet]);
  const built = useMemo(() => {
    if (!sheet) return { rows: [] as Record<string, unknown>[], problems: [] as { row: number; message: string }[] };
    const rows: Record<string, unknown>[] = [];
    const problems: { row: number; message: string }[] = [];
    sheet.rows.forEach((r, i) => {
      const get = (k: string) => (map[k] !== undefined && map[k] !== "" ? (r[Number(map[k])] || "").trim() : "");
      const out: Record<string, unknown> = {};
      for (const fd of IMPORT_FIELDS) {
        const v = get(fd.key);
        if (!v) { if (fd.required) problems.push({ row: i + 1, message: `${fd.label} is empty` }); continue; }
        if (fd.key === "date") { const iso = toIsoDate(v, fmt); if (!iso) { problems.push({ row: i + 1, message: `Date "${v}" isn't in the chosen format` }); continue; } out.date = iso; }
        else if (fd.key === "time") {
          const m = v.match(/^(\d{1,2})[:.](\d{2})\s*(am|pm)?$/i) || v.match(/^(\d{1,2})\s*(am|pm)$/i);
          if (!m) { problems.push({ row: i + 1, message: `Time "${v}" isn't like 16:30 or 4:30 PM` }); continue; }
          let h = Number(m[1]); const min = m[3] !== undefined || /^\d{1,2}[:.]\d{2}/.test(v) ? Number(m[2]) || 0 : 0;
          const ap = (v.match(/(am|pm)$/i)?.[1] || "").toLowerCase();
          if (ap === "pm" && h < 12) h += 12; if (ap === "am" && h === 12) h = 0;
          out.time = `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
        } else if (fd.key === "duration") out.duration = Number(v) || undefined;
        else out[fd.key] = v;
      }
      rows.push(out);
    });
    return { rows, problems };
  }, [sheet, map, fmt]);
  const doImport = async () => {
    if (built.problems.length) { setErrors(built.problems); return; }
    setBusy(true); setErrors([]);
    try {
      const d = unwrap<{ imported: number }>(await api.post(`/appointment-reminders/${serviceId}/appointments/import`, { rows: built.rows }));
      toast.success(`${d.imported} appointments imported`); setSheet(null); setFileName(""); onImported();
    } catch (e: unknown) {
      const p = (e as { response?: { data?: { problems?: { row: number; message: string }[] } } })?.response?.data?.problems;
      if (p?.length) setErrors(p); toast.error(errMsg(e, "Nothing was imported"));
    }
    setBusy(false);
  };
  return (
    <Card title="Import appointments from a spreadsheet">
      <p className="mb-3 text-xs text-muted-foreground">CSV or Excel, up to 500 rows. The file is read in your browser; all rows are imported or none. Columns: client, date and time (required), email, phone, service, length.</p>
      <input ref={input} type="file" hidden accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} data-testid="appt-import-input" />
      {canEdit && <Button variant="outline" onClick={() => input.current?.click()} className="gap-1.5"><FileSpreadsheet size={14} /> {fileName ? `Change file (${fileName})` : "Choose a file"}</Button>}
      {sheet && (
        <div className="mt-4 flex flex-col gap-3">
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 200px), 1fr))" }}>
            {IMPORT_FIELDS.map((fd) => (
              <div key={fd.key}>{fieldLabel(`${fd.label}${fd.required ? " *" : ""}`)}<Combobox value={map[fd.key] || ""} onChange={(v) => setMap((m) => ({ ...m, [fd.key]: v || "" }))} options={columnOptions} placeholder="Not in file" /></div>
            ))}
            <div>{fieldLabel("Dates are written as")}<Combobox value={fmt} onChange={(v) => setFmt((v as DateFormat) || "dmy")} options={[{ value: "dmy", label: "Day/Month/Year" }, { value: "mdy", label: "Month/Day/Year" }, { value: "ymd", label: "Year-Month-Day" }]} /></div>
          </div>
          <p className="text-xs text-muted-foreground">{built.rows.length} rows · {built.problems.length ? <span className="text-destructive">{built.problems.length} problem{built.problems.length === 1 ? "" : "s"}</span> : "ready"}</p>
          {(errors.length > 0 || built.problems.length > 0) && (
            <ul className="max-h-40 overflow-y-auto rounded-md bg-destructive/5 px-4 py-2 text-xs text-destructive" data-testid="appt-import-problems">
              {(errors.length ? errors : built.problems).slice(0, 50).map((p, i) => <li key={i}>Row {p.row}: {p.message}</li>)}
            </ul>
          )}
          <Button onClick={doImport} disabled={busy || !built.rows.length} className="w-fit gap-1.5" data-testid="appt-import-go">{busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} Import {built.rows.length} appointments</Button>
        </div>
      )}
    </Card>
  );
}

// ── Reminders: settings, WhatsApp, wording ──────────────────────────────
export function ApptRemindersTab({ serviceId, canEdit, summary, onSaved }: { serviceId: string; canEdit: boolean; summary: ApptSummary | null; onSaved: () => void }) {
  const [form, setForm] = useState<ApptSettings | null>(summary?.settings || null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (summary && !form) setForm(summary.settings); }, [summary, form]);
  if (!summary || !form) return <div className="p-8 text-center"><Loader2 size={20} className="mx-auto animate-spin text-primary" /></div>;
  const zones: string[] = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") || [form.timezone];
  const times = Array.from({ length: 96 }, (_, i) => { const h = Math.floor(i / 4); const m = (i % 4) * 15; return { value: `${h}:${m}`, label: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}` }; });
  const save = async () => {
    if (!form.reminders.length) { toast.error("Pick at least one reminder time"); return; }
    setSaving(true);
    try {
      const body: Record<string, unknown> = { timezone: form.timezone, reminders: form.reminders, morningEmail: form.morningEmail, morningHour: form.morningHour, morningMinute: form.morningMinute, defaultLanguage: form.defaultLanguage, defaultDuration: form.defaultDuration };
      if (summary.pro) body.waitlistOn = form.waitlistOn;
      setForm(unwrap<ApptSettings>(await api.patch(`/appointment-reminders/${serviceId}/settings`, body)));
      toast.success("Reminder settings saved"); onSaved();
    } catch (e) { toast.error(errMsg(e, "Couldn't save")); }
    setSaving(false);
  };
  return (
    <>
      <Card title="Reminders" right={canEdit ? <Button size="sm" onClick={save} disabled={saving} className="gap-1.5" data-testid="appt-settings-save">{saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save</Button> : null}>
        <p className="mb-4 text-xs text-muted-foreground">
          One schedule for every appointment. Each client gets a reminder {summary.pro && summary.whatsapp.enabled ? "by WhatsApp (or email if they have no WhatsApp number)" : "by email"} with Confirm, I can&apos;t come and Reschedule.
          Sent from <b>reminders@notify.logicmate.io</b> as &ldquo;{summary.business.businessName || "your business"} via LogicMate&rdquo;; replies go to {summary.business.replyToEmail || "your reply-to email"}.
        </p>
        {!summary.senderConfigured && <p className="mb-3 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">Reminder emails aren&apos;t switched on for this site yet.</p>}
        <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 260px), 1fr))" }}>
          <div>{fieldLabel("Time zone")}<Combobox value={form.timezone} onChange={(v) => v && setForm({ ...form, timezone: v })} options={zones.map((z) => ({ value: z, label: z }))} disabled={!canEdit} /></div>
          <div>{fieldLabel("Remind clients (up to 3 times)")}
            <MultiCombobox data-testid="appt-reminder-times" values={form.reminders.map(String)} onChange={(v) => setForm({ ...form, reminders: v.map(Number).sort((a, b) => b - a) })}
              options={REMINDER_PRESETS.map((m) => ({ value: String(m), label: reminderLabel(m) }))} max={3} disabled={!canEdit} placeholder="Pick times" searchPlaceholder="Search" /></div>
          <div>{fieldLabel("Default appointment length (minutes)")}<Input inputMode="numeric" value={String(form.defaultDuration)} onChange={(e) => setForm({ ...form, defaultDuration: Number(e.target.value) || 30 })} disabled={!canEdit} /></div>
          <div>{fieldLabel("Default language for new clients")}<Combobox value={form.defaultLanguage} onChange={(v) => setForm({ ...form, defaultLanguage: (v as "en" | "ar") || "en" })} options={[{ value: "en", label: "English" }, { value: "ar", label: "العربية (Arabic)" }]} disabled={!canEdit} /></div>
        </div>
        <div className="mt-4 flex flex-col gap-3 border-t pt-4">
          <label className="flex flex-wrap items-center gap-2.5 text-sm text-foreground">
            <Switch checked={form.morningEmail} onCheckedChange={(v) => setForm({ ...form, morningEmail: !!v })} disabled={!canEdit} /> Morning email with today&apos;s appointments at
            <span className="w-28"><Combobox value={`${form.morningHour}:${form.morningMinute}`} options={times} disabled={!canEdit || !form.morningEmail} onChange={(v) => { const [h, m] = (v || "8:0").split(":").map(Number); setForm({ ...form, morningHour: h, morningMinute: m }); }} /></span>
          </label>
          <label className={cn("flex items-center gap-2.5 text-sm", summary.pro ? "text-foreground" : "text-muted-foreground")}>
            <Switch checked={summary.pro && form.waitlistOn} onCheckedChange={(v) => setForm({ ...form, waitlistOn: !!v })} disabled={!canEdit || !summary.pro} data-testid="appt-waitlist-on" /> Offer freed slots to the waitlist {!summary.pro && <ProChip />}
          </label>
          <p className="text-[11px] text-muted-foreground">Cancellation alerts always reach you at once by email and in your dashboard.{summary.pro ? " You also get a monthly report on the 1st." : ""}</p>
        </div>
      </Card>
      <WhatsAppCard serviceId={serviceId} canEdit={canEdit} summary={summary} onSaved={onSaved} />
      {summary.pro && <ApptWordingCard serviceId={serviceId} canEdit={canEdit} />}
    </>
  );
}

function WhatsAppCard({ serviceId, canEdit, summary, onSaved }: { serviceId: string; canEdit: boolean; summary: ApptSummary; onSaved: () => void }) {
  const w = summary.whatsapp;
  const [f, setF] = useState({ phoneNumberId: w.phoneNumberId, accessToken: "", reminderTemplate: w.reminderTemplate, offerTemplate: w.offerTemplate, templateLanguage: w.templateLanguage });
  const [saving, setSaving] = useState(false);
  const [testTo, setTestTo] = useState("");
  if (!summary.pro) {
    return <Card title="Automatic WhatsApp reminders" right={<ProChip />}><p className="text-sm text-muted-foreground">On Pro, reminders go by WhatsApp from your own WhatsApp Business number (Meta charges those messages to your own account). On every plan, the Remind button opens a ready message in your own WhatsApp.</p></Card>;
  }
  const save = async (enabled?: boolean) => {
    setSaving(true);
    try {
      const body: Record<string, unknown> = { phoneNumberId: f.phoneNumberId, reminderTemplate: f.reminderTemplate, offerTemplate: f.offerTemplate, templateLanguage: f.templateLanguage };
      if (f.accessToken) body.accessToken = f.accessToken;
      if (enabled !== undefined) body.enabled = enabled;
      await api.patch(`/appointment-reminders/${serviceId}/whatsapp`, body);
      setF({ ...f, accessToken: "" }); toast.success(enabled === undefined ? "Saved" : enabled ? "WhatsApp reminders switched on" : "WhatsApp reminders switched off"); onSaved();
    } catch (e) { toast.error(errMsg(e, "Couldn't save")); }
    setSaving(false);
  };
  const test = async () => {
    try { await api.post(`/appointment-reminders/${serviceId}/whatsapp/test`, { to: testTo }); toast.success("Test sent — check that phone"); } catch (e) { toast.error(errMsg(e, "The test didn't go through")); }
  };
  return (
    <Card title="Automatic WhatsApp reminders" right={canEdit ? (
      <label className="flex items-center gap-2 text-xs text-foreground"><Switch checked={w.enabled} onCheckedChange={(v) => save(!!v)} disabled={saving} data-testid="wa-enabled" /> {w.enabled ? "On" : "Off"}</label>
    ) : null}>
      <p className="mb-3 text-xs text-muted-foreground">Uses your own WhatsApp Business number on Meta&apos;s WhatsApp Business Platform (the same set-up as a Pro chatbot). Meta only allows business-started messages through approved templates — create these two in WhatsApp Manager (category <b>Utility</b>), with these exact variables:</p>
      <div className="mb-3 grid gap-2 text-xs" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 280px), 1fr))" }}>
        <div className="rounded-md bg-muted px-3 py-2"><b>{f.reminderTemplate || "appointment_reminder"}</b><br />Hello {"{{1}}"}, this is a reminder of your appointment with {"{{2}}"} on {"{{3}}"} ({"{{4}}"}). Confirm, cancel or reschedule here: {"{{5}}"}</div>
        <div className="rounded-md bg-muted px-3 py-2"><b>{f.offerTemplate || "waitlist_offer"}</b><br />Hello {"{{1}}"}, a slot just opened at {"{{2}}"} on {"{{3}}"} ({"{{4}}"}). It goes to the first person who takes it: {"{{5}}"}</div>
      </div>
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 220px), 1fr))" }}>
        <div>{fieldLabel("Phone number ID")}<Input value={f.phoneNumberId} onChange={(e) => setF({ ...f, phoneNumberId: e.target.value })} disabled={!canEdit} data-testid="wa-phone-id" /></div>
        <div>{fieldLabel(w.hasToken ? "Access token (saved — paste to replace)" : "Access token")}<Input type="password" value={f.accessToken} onChange={(e) => setF({ ...f, accessToken: e.target.value })} disabled={!canEdit} data-testid="wa-token" /></div>
        <div>{fieldLabel("Reminder template name")}<Input value={f.reminderTemplate} onChange={(e) => setF({ ...f, reminderTemplate: e.target.value })} disabled={!canEdit} /></div>
        <div>{fieldLabel("Waitlist offer template name")}<Input value={f.offerTemplate} onChange={(e) => setF({ ...f, offerTemplate: e.target.value })} disabled={!canEdit} /></div>
        <div>{fieldLabel("Template language code")}<Input value={f.templateLanguage} onChange={(e) => setF({ ...f, templateLanguage: e.target.value })} placeholder="en, en_US or ar" disabled={!canEdit} /></div>
      </div>
      {w.lastError && <p className="mt-2 text-xs text-destructive">Last WhatsApp error: {w.lastError}</p>}
      {canEdit && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => save()} disabled={saving} className="gap-1.5" data-testid="wa-save">{saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save</Button>
          <Input value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="+971 50 123 4567" className="w-48" />
          <Button size="sm" variant="outline" onClick={test} disabled={!testTo.trim()} className="gap-1.5"><Send size={13} /> Send a test</Button>
        </div>
      )}
    </Card>
  );
}

function ApptWordingCard({ serviceId, canEdit }: { serviceId: string; canEdit: boolean }) {
  type W = Record<"en" | "ar", Record<"reminder" | "offer", { subject: string; body: string }>>;
  const [w, setW] = useState<W | null>(null);
  const [lang, setLang] = useState<"en" | "ar">("en");
  const [kind, setKind] = useState<"reminder" | "offer">("reminder");
  const [saving, setSaving] = useState(false);
  useEffect(() => { api.get(`/appointment-reminders/${serviceId}/wording`).then((r) => setW(unwrap<W>(r))).catch(() => undefined); }, [serviceId]);
  if (!w) return null;
  const cur = w[lang][kind];
  const set = (k: "subject" | "body", v: string) => setW({ ...w, [lang]: { ...w[lang], [kind]: { ...cur, [k]: v } } });
  const save = async (body: unknown, msg: string) => {
    setSaving(true);
    try { setW(unwrap<W>(await api.patch(`/appointment-reminders/${serviceId}/wording`, body))); toast.success(msg); } catch (e) { toast.error(errMsg(e, "Couldn't save")); }
    setSaving(false);
  };
  return (
    <Card title="Email wording" right={canEdit ? <Button size="sm" onClick={() => save({ [lang]: { [kind]: cur } }, "Wording saved")} disabled={saving} className="gap-1.5" data-testid="appt-wording-save"><Save size={13} /> Save</Button> : null}>
      <p className="mb-3 text-xs text-muted-foreground">Each email shows your message, then the date, time, service and address, and the Confirm / I can&apos;t come buttons. Plain text; use {"{client}"}, {"{business}"}, {"{when}"} and {"{service}"}.</p>
      <div className="mb-3 flex flex-wrap gap-2">
        <Combobox value={lang} onChange={(v) => setLang((v as "en" | "ar") || "en")} options={[{ value: "en", label: "English" }, { value: "ar", label: "العربية" }]} />
        <Combobox value={kind} onChange={(v) => setKind((v as "reminder" | "offer") || "reminder")} options={[{ value: "reminder", label: "Appointment reminder" }, { value: "offer", label: "Waitlist offer" }]} />
      </div>
      <div className="flex flex-col gap-3" dir={lang === "ar" ? "rtl" : "ltr"}>
        <div>{fieldLabel("Subject")}<Input value={cur.subject} onChange={(e) => set("subject", e.target.value)} maxLength={150} disabled={!canEdit} /></div>
        <div>{fieldLabel("Message")}<Textarea value={cur.body} onChange={(e) => set("body", e.target.value)} rows={5} maxLength={1500} disabled={!canEdit} /></div>
      </div>
      {canEdit && <Button size="sm" variant="ghost" className="mt-2" onClick={() => save({ reset: true }, "Back to the default wording")}>Use the default wording</Button>}
    </Card>
  );
}

// ── Business details ────────────────────────────────────────────────────
export function ApptBusinessTab({ serviceId, canEdit, summary, onSaved }: { serviceId: string; canEdit: boolean; summary: ApptSummary | null; onSaved: () => void }) {
  const [f, setF] = useState<ApptBusiness | null>(summary?.business || null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (summary && !f) setF(summary.business); }, [summary, f]);
  if (!f) return <div className="p-8 text-center"><Loader2 size={20} className="mx-auto animate-spin text-primary" /></div>;
  const set = (k: keyof ApptBusiness) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setSaving(true);
    try { setF(unwrap<ApptBusiness>(await api.patch(`/appointment-reminders/${serviceId}/business`, f))); toast.success("Business details saved"); onSaved(); }
    catch (e) { toast.error(errMsg(e, "Couldn't save")); }
    setSaving(false);
  };
  return (
    <Card title="Business details" right={canEdit ? <Button size="sm" onClick={save} disabled={saving} className="gap-1.5" data-testid="appt-business-save">{saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save</Button> : null}>
      <p className="mb-4 text-xs text-muted-foreground">Shown to your clients in every reminder and on their appointment page.</p>
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 260px), 1fr))" }}>
        <div>{fieldLabel("Business name *")}<Input value={f.businessName} onChange={set("businessName")} maxLength={120} disabled={!canEdit} data-testid="appt-b-name" /></div>
        <div>{fieldLabel("Reply-to email * (clients' replies go here)")}<Input type="email" value={f.replyToEmail} onChange={set("replyToEmail")} maxLength={254} disabled={!canEdit} placeholder="bookings@yourbusiness.com" data-testid="appt-b-reply" />
          <p className="mt-1 text-[11px] text-muted-foreground">An inbox you read — yours or your front desk&apos;s. Not a LogicMate address.</p></div>
        <div>{fieldLabel("Phone (clients can call)")}<Input value={f.phone} onChange={set("phone")} maxLength={30} disabled={!canEdit} placeholder="+971 4 123 4567" /></div>
        <div>{fieldLabel("Address")}<Input value={f.address} onChange={set("address")} maxLength={300} disabled={!canEdit} /></div>
        <div>{fieldLabel("Map link (https://…)")}<Input value={f.mapUrl} onChange={set("mapUrl")} maxLength={500} disabled={!canEdit} placeholder="https://maps.google.com/…" /></div>
      </div>
    </Card>
  );
}

export function ApptCustomLimitsCard({ serviceId }: { serviceId: string }) {
  const { summary, reload } = useApptSummary(serviceId);
  const [f, setF] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!summary) return;
    setF({ appointmentsPerMonth: String(summary.limits.appointmentsPerMonth), emailsPerMonth: String(summary.limits.emailsPerMonth), calendars: String(summary.limits.calendars), waitlist: String(summary.limits.waitlist) });
  }, [summary]);
  if (!summary || summary.tier !== "custom") return null;
  const save = async (body: Record<string, unknown>) => {
    setSaving(true);
    try { await api.patch(`/appointment-reminders/${serviceId}/limits`, body); toast.success("Limits saved"); reload(); } catch (e) { toast.error(errMsg(e, "Couldn't save")); }
    setSaving(false);
  };
  return (
    <Card title="Custom plan limits (admin)">
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 180px), 1fr))" }}>
        {[["appointmentsPerMonth", "Appointments a month"], ["emailsPerMonth", "Reminder emails a month"], ["calendars", "Calendars"], ["waitlist", "People on the waitlist"]].map(([k, l]) => (
          <div key={k}>{fieldLabel(l)}<Input inputMode="numeric" value={f[k] || ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></div>
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        <Button size="sm" disabled={saving} onClick={() => save(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, Number(v)])))}>{saving ? "Saving…" : "Save limits"}</Button>
        <Button size="sm" variant="outline" disabled={saving} onClick={() => save({ reset: true })}>Back to standard Custom limits</Button>
      </div>
    </Card>
  );
}

