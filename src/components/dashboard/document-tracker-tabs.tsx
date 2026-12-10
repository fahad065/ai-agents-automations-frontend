"use client";

// Document Expiry & Renewal Tracker — the tabs shown on its service page
// (/dashboard/modules/[id]) instead of Settings: Documents, Import, Reminders.
// Files go straight from the browser to the private Cloudflare R2 bucket
// (POST /uploads, purpose tracker-document); the backend then reads each one
// with the customer's own AI key and shows it as "Needs review" until the
// customer confirms the dates. Every route is owner-scoped on the server.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { unzipSync } from "fflate";
import {
  AlertTriangle, Archive, Bell, CheckCircle2, ChevronDown, Cloud, Download, Eye, FileSpreadsheet, FileText, FolderUp, Laptop, Loader2, Lock,
  MoreHorizontal, Pencil, Plus, RefreshCw, RotateCcw, Save, Search, Sparkles, Trash2, Upload,
} from "lucide-react";
import { SiGoogledrive } from "react-icons/si";
import { api } from "@/lib/api";
import { fileContentType } from "@/components/ui/upload-button";
import { webPhoto } from "@/lib/web-photo";
import { downloadDriveFile, googleDriveConfigured, pickFromGoogleDrive, preloadGoogleDrive } from "@/lib/google-drive-picker";
import { downloadMicrosoftFile, MicrosoftPickerError, pickFromMicrosoft, preloadMicrosoft, type MsKind } from "@/lib/microsoft-picker";
import { readSheet, toIsoDate, type DateFormat, type Sheet } from "@/lib/sheet-parse";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { MultiCombobox } from "@/components/ui/multi-combobox";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

// ── Types ───────────────────────────────────────────────────────────────
export interface TrackerSettings {
  timezone: string;
  reminderOffsets: number[];
  overdueWeekly: boolean;
  monthlyReport: boolean;
  reminderHour: number;
  reminderMinute: number;
}

export interface TrackerSummary {
  tier: string;
  limits: { documents: number; importsPerMonth: number; storageBytes: number };
  customLimits?: { documents: number; importsPerMonth: number; storageGB: number } | null;
  usage: { documents: number; storageBytes: number; importsThisMonth: number };
  counts: { needsReview: number; expired: number; expiring: number; archived: number };
  settings: TrackerSettings;
  timezoneSet: boolean;
  today: string;
  live: boolean;
}

interface Item {
  _id: string;
  title: string;
  category: string;
  holderName: string;
  holderEmail: string;
  documentNumber: string;
  issuer: string;
  issueDate: string;
  expiryDate: string;
  renewalDate: string;
  noticeDays: number;
  autoRenews: boolean;
  cancelByDate: string | null;
  notes: string;
  status: "needs_review" | "active" | "renewed" | "archived";
  state: string;
  daysLeft: number | null;
  hasFile: boolean;
  fileName: string;
  fileSize: number;
  reminderOffsets: number[] | null;
  extractionStatus: "none" | "pending" | "done" | "failed" | "no_key";
  extractionError: string;
  ambiguous: string[];
  confidence: number | null;
  duplicateOfId: string | null;
  source: string;
  lastReminderAt: string | null;
}

const CATEGORIES: ComboboxOption[] = [
  { value: "licence", label: "Licence" }, { value: "insurance", label: "Insurance" },
  { value: "certification", label: "Certification" }, { value: "contract", label: "Contract" },
  { value: "lease", label: "Lease" }, { value: "permit", label: "Permit" }, { value: "id", label: "ID / passport / visa" },
  { value: "vehicle", label: "Vehicle" }, { value: "equipment", label: "Equipment" }, { value: "warranty", label: "Warranty" },
  { value: "other", label: "Other" },
];
const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.value, c.label]));

const FILE_EXT = /\.(pdf|jpe?g|png|webp|avif|heic|heif|tiff?)$/i;
const FILE_MAX = 25 * 1024 * 1024;
const isPro = (tier?: string) => tier === "pro" || tier === "custom";
const ProChip = () => (
  <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap text-primary"><Lock size={9} /> Pro</span>
);
type ApiErr = { response?: { status?: number; data?: { message?: string; errors?: { row: number; message: string }[] } }; message?: string };
const errMsg = (e: unknown, fallback: string) => (e as ApiErr)?.response?.data?.message || (e as ApiErr)?.message || fallback;
const fmtBytes = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : b >= 1024 ** 2 ? `${(b / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const fmtDay = (d?: string | null) => (d ? new Date(d + "T00:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—");
const fieldLabel = (t: string) => <Label className="mb-1.5 block text-xs font-medium text-muted-foreground">{t}</Label>;

function Card({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mb-4 overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3.5">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {right}
      </div>
      <div className="p-5">{children}</div>
    </div>
  );
}

// ── Shared: load the summary (limits, usage, settings) ──────────────────
export function useTrackerSummary(serviceId: string) {
  const [summary, setSummary] = useState<TrackerSummary | null>(null);
  const reload = useCallback(async () => {
    try {
      const res = await api.get(`/document-tracker/${serviceId}/summary`);
      setSummary(res.data?.data || res.data);
    } catch { /* the tabs show their own errors */ }
  }, [serviceId]);
  useEffect(() => { reload(); }, [reload]);
  return { summary, reload, setSummary };
}

// One file: sign → PUT to R2 → tell the tracker. Retries when rate-limited.
async function uploadOne(serviceId: string, file: File, renewOf?: string): Promise<void> {
  let attempt = 0;
  for (;;) {
    try {
      const { data } = await api.post("/uploads", {
        purpose: "tracker-document", serviceId, contentType: fileContentType(file), size: file.size, name: file.name,
      });
      const put = await fetch(data.uploadUrl, { method: "PUT", headers: data.headers || {}, body: file });
      if (!put.ok) throw new Error(`Upload failed (${put.status})`);
      if (renewOf) await api.post(`/document-tracker/${serviceId}/items/${renewOf}/renew`, { key: data.key, name: file.name });
      else await api.post(`/document-tracker/${serviceId}/items`, { key: data.key, name: file.name });
      return;
    } catch (err) {
      const e = err as ApiErr;
      if (e?.response?.status === 429 && attempt < 5) {
        attempt++;
        await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt + Math.random() * 500));
        continue;
      }
      throw e;
    }
  }
}

// What to send: PDFs as they are, photos as web photos (HEIC/TIFF → JPG).
async function prepareFile(file: File): Promise<File | null> {
  if (file.size > FILE_MAX) return null;
  const type = fileContentType(file);
  if (type === "application/pdf") return file;
  const photo = await webPhoto(file);
  if (!photo || photo.type === "image/gif" || photo.type === "image/bmp" || photo.size > FILE_MAX) return null;
  return photo;
}

// Files from a picked ZIP (in memory; never more than 1,000 files or 25 MB each).
function filesFromZip(buf: ArrayBuffer): File[] {
  const out: File[] = [];
  const entries = unzipSync(new Uint8Array(buf), {
    filter: (f) => FILE_EXT.test(f.name) && !/(^|\/)(__MACOSX|\.)/.test(f.name) && f.originalSize <= FILE_MAX && out.length + 1 <= 1000,
  });
  for (const [path, bytes] of Object.entries(entries)) {
    const name = path.split("/").pop() || "document";
    const file = new File([bytes as BlobPart], name);
    out.push(new File([file], name, { type: fileContentType(file) }));
    if (out.length >= 1000) break;
  }
  return out;
}

// ── Reminder days: one picker for the Reminders tab and each document ──
const PRESET_DAYS = [180, 120, 90, 60, 45, 30, 15, 7, 3, 1, 0];
const dayLabel = (d: number) => (d === 0 ? "On expiry day" : d === 1 ? "1 day" : `${d} days`);
const sortDays = (v: number[]) => [...v].sort((a, b) => b - a);
const sameDays = (a: number[], b: number[]) => a.length === b.length && sortDays(a).every((x, i) => x === sortDays(b)[i]);
// "90, 60, 30, 7 days before and on expiry day"
const daysSentence = (v: number[]) => {
  const d = sortDays(v);
  const nums = d.filter((x) => x > 0);
  const parts = nums.length ? [`${nums.join(", ")} day${nums.length === 1 && nums[0] === 1 ? "" : "s"} before`] : [];
  if (d.includes(0)) parts.push("on expiry day");
  return parts.join(" and ");
};

function ReminderDaysPicker({ values, onChange, disabled, testId, className }: {
  values: number[]; onChange: (v: number[]) => void; disabled?: boolean; testId?: string; className?: string;
}) {
  const options: ComboboxOption[] = Array.from(new Set([...PRESET_DAYS, ...values])).sort((a, b) => b - a)
    .map((d) => ({ value: String(d), label: dayLabel(d) }));
  return (
    <MultiCombobox
      className={className}
      data-testid={testId}
      values={values.map(String)}
      onChange={(vals) => onChange(sortDays(vals.map(Number)))}
      options={options}
      max={8}
      disabled={disabled}
      placeholder="Pick reminder days"
      searchPlaceholder="Search, e.g. 30"
      onCreate={(text) => {
        const n = Number(text);
        if (!Number.isInteger(n) || n < 0 || n > 365) { toast.error("Enter a whole number of days from 0 to 365"); return null; }
        return String(n);
      }}
      createRowLabel="Custom days"
      createTitle="Custom number of days before expiry"
      createInputPlaceholder="e.g. 39, 18 or 9"
    />
  );
}

// ── Documents tab ───────────────────────────────────────────────────────
const STATE_PILL: Record<string, string> = {
  expired: "bg-destructive/10 text-destructive",
  expiring: "bg-[#f59e0b]/10 text-[#d97706]",
  active: "bg-[#22c55e]/10 text-[#16a34a]",
  no_expiry: "bg-muted text-muted-foreground",
  needs_review: "bg-primary/10 text-primary",
  archived: "bg-muted text-muted-foreground",
  renewed: "bg-muted text-muted-foreground",
};
const STATE_LABEL: Record<string, string> = {
  expired: "Expired", expiring: "Expiring soon", active: "Tracked", no_expiry: "No expiry date",
  needs_review: "Needs review", archived: "Archived", renewed: "Renewed (history)",
};

export function DocumentsTab({ serviceId, canEdit, summary, reloadSummary }: {
  serviceId: string; canEdit: boolean; summary: TrackerSummary | null; reloadSummary: () => void;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [state, setState] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [queue, setQueue] = useState<{ done: number; total: number; failed: number } | null>(null);
  const [edit, setEdit] = useState<Item | "new" | null>(null);
  const [renewing, setRenewing] = useState<Item | null>(null);
  const [deleting, setDeleting] = useState<Item | null>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const tier = summary?.tier;
  const defaultDays = summary?.settings.reminderOffsets || [90, 60, 30, 7, 0];

  useEffect(() => { const t = setTimeout(() => { setQuery(search); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);

  const load = useCallback(async () => {
    try {
      const res = await api.get(`/document-tracker/${serviceId}/items`, { params: { state: state || undefined, search: query || undefined, page, limit: 25 } });
      const d = res.data?.data && Array.isArray(res.data.data) ? res.data : res.data?.data || res.data;
      setItems(d.data || []);
      setPages(d.pages || 1);
      setTotal(d.total || 0);
    } catch (e) {
      toast.error(errMsg(e, "Couldn't load documents"));
    }
    setLoading(false);
  }, [serviceId, state, query, page]);

  useEffect(() => { load(); }, [load]);

  // While files are being read, refresh every 8 s.
  const reading = items.some((i) => i.extractionStatus === "pending");
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => { load(); reloadSummary(); }, 8000);
    return () => clearInterval(t);
  }, [reading, load, reloadSummary]);

  const refresh = () => { load(); reloadSummary(); };

  // Files from this computer (ZIPs unpacked here).
  const uploadMany = async (picked: File[]) => {
    const files: File[] = [];
    for (const f of picked) {
      if (/\.zip$/i.test(f.name)) {
        try { files.push(...filesFromZip(await f.arrayBuffer())); } catch { toast.error(`${f.name} couldn't be opened`); }
      } else if (FILE_EXT.test(f.name) || f.type === "application/pdf" || f.type.startsWith("image/")) files.push(f);
    }
    if (!files.length) { toast.error("No PDF or photo files found"); return; }
    await runUploads(files.map((f) => ({ name: f.name, get: async () => f })));
  };

  // Google Drive (Pro): Google's own window; each picked file is downloaded here, then uploaded like any other.
  const pro = isPro(tier);
  const drivesOn = pro && canEdit;
  useEffect(() => { if (drivesOn) { preloadGoogleDrive(); preloadMicrosoft(); } }, [drivesOn]);
  const proOnly = () => toast.info("Picking files from Google Drive, OneDrive or SharePoint is on the Pro plan — upgrade on the Billing tab.");
  const fromGoogleDrive = async () => {
    if (!pro) { proOnly(); return; }
    if (!googleDriveConfigured) { toast.info("Google Drive isn't switched on for this site yet — please try again later."); return; }
    try {
      const { picks, accessToken } = await pickFromGoogleDrive();
      if (!picks.length) return;
      const errors: string[] = [];
      const ok = picks.filter((p) => {
        if (p.sizeBytes > FILE_MAX) { errors.push(`${p.name}: over 25 MB`); return false; }
        return true;
      });
      if (errors.length) toast.error(errors.slice(0, 3).join("\n") + (errors.length > 3 ? `\n…and ${errors.length - 3} more` : ""));
      if (ok.length) await runUploads(ok.map((p) => ({ name: p.name, get: () => downloadDriveFile(p, accessToken) })));
    } catch (e) {
      toast.error(errMsg(e, "Google Drive didn't open — please try again."));
    }
  };

  // OneDrive / SharePoint (Pro): Microsoft's own picker window; files downloaded here, then uploaded like any other.
  const fromMicrosoft = async (kind: MsKind) => {
    if (!pro) { proOnly(); return; }
    try {
      const picks = await pickFromMicrosoft(kind);
      if (!picks.length) return;
      const errors: string[] = [];
      const ok = picks.filter((p) => {
        if (p.size > FILE_MAX) { errors.push(`${p.name}: over 25 MB`); return false; }
        return true;
      });
      if (errors.length) toast.error(errors.slice(0, 3).join("\n") + (errors.length > 3 ? `\n…and ${errors.length - 3} more` : ""));
      if (ok.length) await runUploads(ok.map((p) => ({ name: p.name, get: () => downloadMicrosoftFile(p, kind) })));
    } catch (e) {
      if (e instanceof MicrosoftPickerError) {
        if (e.message === "cancelled") return;
        if (e.retry) toast.info(e.message); else toast.error(e.message);
        return;
      }
      toast.error(errMsg(e, "OneDrive didn't open — please try again."));
    }
  };

  // Upload many files, 3 at a time. Stops early when a plan limit is reached.
  const runUploads = async (sources: { name: string; get: () => Promise<File> }[]) => {
    let files = sources;
    if (summary) {
      const room = Math.min(summary.limits.documents - summary.usage.documents, summary.limits.importsPerMonth - summary.usage.importsThisMonth);
      if (room <= 0) { toast.error("You've reached your plan's limit — archive documents or upgrade on the Billing tab."); return; }
      if (files.length > room) {
        toast.warning(`Only ${room} more document${room === 1 ? "" : "s"} fit your plan — uploading the first ${room}.`);
        files = files.slice(0, room);
      }
    }
    const state = { done: 0, total: files.length, failed: 0 };
    setQueue({ ...state });
    const errors: string[] = [];
    let stop = false;
    let next = 0;
    const worker = async () => {
      while (!stop && next < files.length) {
        const src = files[next++];
        const raw = { name: src.name };
        try {
          const file = await prepareFile(await src.get());
          if (!file) throw new Error(`${raw.name}: not a PDF/photo this browser can open, or over 25 MB`);
          await uploadOne(serviceId, file);
        } catch (e) {
          state.failed++;
          const m = errMsg(e, `${raw.name} couldn't be uploaded`);
          errors.push(m.includes(raw.name) ? m : `${raw.name}: ${m}`);
          if (/limit|plan|trial|payment/i.test(m)) stop = true;
        }
        state.done++;
        setQueue({ ...state });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setQueue(null);
    const ok = state.done - state.failed;
    if (ok) toast.success(`${ok} document${ok === 1 ? "" : "s"} added — reading the dates now.`);
    if (errors.length) toast.error(errors.slice(0, 3).join("\n") + (errors.length > 3 ? `\n…and ${errors.length - 3} more` : ""));
    setState(""); setPage(1);
    refresh();
  };

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast.success(ok); refresh(); } catch (e) { toast.error(errMsg(e, "That didn't work")); }
  };

  const openFile = async (it: Item) => {
    const win = window.open("", "_blank");
    try {
      const res = await api.get(`/document-tracker/${serviceId}/items/${it._id}/file`);
      const url = (res.data?.data || res.data).url;
      if (win) win.location.href = url; else window.location.href = url;
    } catch (e) {
      win?.close();
      toast.error(errMsg(e, "Couldn't open the file"));
    }
  };

  const exportCsv = async () => {
    try {
      const res = await api.get(`/document-tracker/${serviceId}/export.csv`, { responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url; a.download = `documents-${summary?.today || "export"}.csv`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) {
      toast.error(errMsg(e, "Couldn't export"));
    }
  };

  const filters = [
    { key: "", label: "Tracked" },
    { key: "needs_review", label: "Needs review", n: summary?.counts.needsReview },
    { key: "expiring", label: "Expiring ≤30 days", n: summary?.counts.expiring },
    { key: "expired", label: "Expired", n: summary?.counts.expired },
    { key: "archived", label: "Archived", n: summary?.counts.archived },
    { key: "renewed", label: "History" },
  ];

  return (
    <>
      {summary && <UsageBar summary={summary} />}
      {summary && !summary.live && (
        <div className="mb-4 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive">
          This tracker is paused or unpaid — adding documents and reminders are off until it&apos;s active again (see the Billing tab).
        </div>
      )}

      <Card title={`Documents${total ? ` (${total})` : ""}`} right={
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={refresh} className="gap-1.5"><RefreshCw size={13} /> Refresh</Button>
          <Button size="sm" variant="outline" onClick={exportCsv} className="gap-1.5" data-testid="tracker-export"><Download size={13} /> CSV</Button>
          {canEdit && (
            <>
              <Button size="sm" variant="outline" onClick={() => setEdit("new")} disabled={!!queue} className="gap-1.5" data-testid="tracker-add-manual"><Plus size={13} /> Add by hand</Button>
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button size="sm" disabled={!!queue} className="gap-1.5" data-testid="tracker-upload" />}>
                  {queue ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} {queue ? `Uploading ${queue.done}/${queue.total}` : "Upload"}
                  {!queue && <ChevronDown size={13} />}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
                  <DropdownMenuItem onClick={() => filesInput.current?.click()} data-testid="tracker-upload-computer">
                    <Laptop size={14} /> Files or a ZIP from this computer
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => folderInput.current?.click()}>
                    <FolderUp size={14} /> A folder from this computer
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={fromGoogleDrive} data-testid="tracker-upload-gdrive">
                    <SiGoogledrive size={14} style={{ color: "#1FA463" }} /> Google Drive
                    {!pro && <ProChip />}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => fromMicrosoft("work")} data-testid="tracker-upload-ms-work">
                    <Cloud size={14} style={{ color: "#0078D4" }} /> <span className="min-w-0">OneDrive / SharePoint <span className="text-muted-foreground">(work)</span></span>
                    {!pro && <ProChip />}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => fromMicrosoft("personal")} data-testid="tracker-upload-ms-personal">
                    <Cloud size={14} style={{ color: "#0078D4" }} /> <span className="min-w-0">OneDrive <span className="text-muted-foreground">(personal)</span></span>
                    {!pro && <ProChip />}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </div>
      }>
        <input ref={filesInput} type="file" multiple hidden data-testid="tracker-file-input"
          accept=".pdf,.jpg,.jpeg,.png,.webp,.avif,.heic,.heif,.tif,.tiff,.zip,application/pdf,image/*,application/zip"
          onChange={(e) => { const f = Array.from(e.target.files || []); e.target.value = ""; if (f.length) uploadMany(f); }} />
        <input ref={folderInput} type="file" multiple hidden
          // @ts-expect-error — non-standard attribute every current browser supports for picking a folder
          webkitdirectory="" directory=""
          onChange={(e) => { const f = Array.from(e.target.files || []); e.target.value = ""; if (f.length) uploadMany(f); }} />

        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="flex flex-1 flex-wrap gap-1.5">
            {filters.map((f) => (
              <button key={f.key} onClick={() => { setState(f.key); setPage(1); }} data-testid={`tracker-filter-${f.key || "tracked"}`}
                className={cn("rounded-full border px-3 py-1 text-xs font-medium", state === f.key ? "border-primary bg-primary/10 text-primary" : "bg-background text-muted-foreground hover:text-foreground")}>
                {f.label}{f.n ? ` · ${f.n}` : ""}
              </button>
            ))}
          </div>
          <div className="relative sm:w-56">
            <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, holder, number" className="pl-8" maxLength={80} />
          </div>
        </div>

        {loading ? (
          <div className="p-8 text-center"><Loader2 size={20} className="mx-auto animate-spin text-primary" /></div>
        ) : items.length === 0 ? (
          <div className="rounded-lg border border-dashed px-6 py-10 text-center" data-testid="tracker-empty">
            <FileText size={22} className="mx-auto mb-2 text-muted-foreground" />
            <p className="text-sm text-foreground">{state || query ? "Nothing matches." : "No documents yet."}</p>
            {!state && !query && canEdit && (
              <p className="mt-1 text-xs text-muted-foreground">Upload PDFs or photos (one by one, a whole folder or a ZIP), import a spreadsheet, or add one by hand. The dates are read for you — you just check them.</p>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2" data-testid="tracker-list">
            {items.map((it) => (
              <div key={it._id} className="flex items-start gap-3 rounded-lg border bg-background px-3.5 py-3" data-testid="tracker-row">
                <FileText size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="truncate text-[13px] font-semibold text-foreground">{it.title}</p>
                    <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold", STATE_PILL[it.state] || STATE_PILL.no_expiry)} data-testid="tracker-state">{STATE_LABEL[it.state] || it.state}</span>
                    {it.duplicateOfId && <span className="shrink-0 rounded-full bg-[#f59e0b]/10 px-2 py-0.5 text-[10px] font-bold text-[#d97706]">Possible duplicate</span>}
                  </div>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {[CATEGORY_LABEL[it.category], it.holderName, it.documentNumber && `No. ${it.documentNumber}`].filter(Boolean).join(" · ") || "—"}
                  </p>
                  <p className="mt-1 text-xs text-foreground">
                    {it.expiryDate ? <>Expires <b>{fmtDay(it.expiryDate)}</b>{it.daysLeft !== null && it.status === "active" ? <span className="text-muted-foreground"> · {it.daysLeft < 0 ? `${-it.daysLeft} days ago` : it.daysLeft === 0 ? "today" : `in ${it.daysLeft} days`}</span> : null}</> : <span className="text-muted-foreground">No expiry date</span>}
                    {it.cancelByDate && <span className="text-muted-foreground"> · cancel by {fmtDay(it.cancelByDate)}</span>}
                  </p>
                  {it.status === "active" && (it.expiryDate || it.cancelByDate) && (
                    <p className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground" data-testid="tracker-row-reminders">
                      <Bell size={11} /> Reminders: {daysSentence(isPro(tier) && it.reminderOffsets?.length ? it.reminderOffsets : defaultDays)}
                      {isPro(tier) && it.reminderOffsets?.length ? <span className="rounded bg-primary/10 px-1.5 text-[10px] font-semibold text-primary">own</span> : null}
                    </p>
                  )}
                  {it.extractionStatus === "pending" && <p className="mt-1 flex items-center gap-1 text-[11px] text-primary"><Loader2 size={11} className="animate-spin" /> Reading the dates…</p>}
                  {/* Only while the details still need checking: once tracked, the owner has entered/confirmed them. */}
                  {it.extractionStatus === "failed" && it.status === "needs_review" && <p className="mt-1 text-[11px] text-destructive">Couldn&apos;t read it: {it.extractionError || "try again or enter the dates by hand"}</p>}
                  {it.extractionStatus === "no_key" && it.status === "needs_review" && (
                    <p className="mt-1 text-[11px] text-muted-foreground" data-testid="tracker-no-key">{it.extractionError || "Add an OpenAI, Claude or Gemini key under API Keys to read files automatically — or enter the dates by hand."}</p>
                  )}
                  {it.status === "needs_review" && it.ambiguous.length > 0 && (
                    <p className="mt-1 flex items-center gap-1 text-[11px] text-[#d97706]"><AlertTriangle size={11} /> Check: {it.ambiguous.join(", ")}</p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {canEdit && it.status === "needs_review" && (
                    <Button size="sm" onClick={() => setEdit(it)} className="gap-1" data-testid="tracker-review"><Eye size={13} /> Review</Button>
                  )}
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label="Actions" data-testid="tracker-actions" />}>
                      <MoreHorizontal size={15} />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-44">
                      {canEdit && <DropdownMenuItem onClick={() => setEdit(it)}><Pencil size={13} /> {it.status === "needs_review" ? "Review" : "Edit"}</DropdownMenuItem>}
                      {it.hasFile && <DropdownMenuItem onClick={() => openFile(it)}><Eye size={13} /> Open file</DropdownMenuItem>}
                      {canEdit && (it.status === "active" || it.status === "needs_review") && <DropdownMenuItem onClick={() => setRenewing(it)}><RotateCcw size={13} /> Renewed…</DropdownMenuItem>}
                      {canEdit && it.hasFile && it.extractionStatus !== "pending" && (it.status === "needs_review" || it.status === "active") && (
                        <DropdownMenuItem onClick={() => act(() => api.post(`/document-tracker/${serviceId}/items/${it._id}/read`), "Reading it again")}><Sparkles size={13} /> Read again</DropdownMenuItem>
                      )}
                      {canEdit && (it.status === "active" || it.status === "needs_review") && (
                        <DropdownMenuItem onClick={() => act(() => api.post(`/document-tracker/${serviceId}/items/${it._id}/archive`), "Archived — no more reminders")}><Archive size={13} /> Archive</DropdownMenuItem>
                      )}
                      {canEdit && it.status === "archived" && (
                        <DropdownMenuItem onClick={() => act(() => api.post(`/document-tracker/${serviceId}/items/${it._id}/restore`), "Tracking it again")}><RotateCcw size={13} /> Restore</DropdownMenuItem>
                      )}
                      {canEdit && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onClick={() => setDeleting(it)} className="text-destructive"><Trash2 size={13} /> Delete</DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            ))}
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

      {edit && <EditDialog serviceId={serviceId} item={edit === "new" ? null : edit} tier={tier} defaultOffsets={summary?.settings.reminderOffsets || []}
        onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh(); }} />}
      {renewing && <RenewDialog serviceId={serviceId} item={renewing} onClose={() => setRenewing(null)} onSaved={() => { setRenewing(null); refresh(); }} />}

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this document?</AlertDialogTitle>
            <AlertDialogDescription>&quot;{deleting?.title}&quot; and its file are deleted for good, and no more reminders are sent. To just stop reminders, archive it instead.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" data-testid="tracker-delete-confirm"
              onClick={() => { const d = deleting!; setDeleting(null); act(() => api.delete(`/document-tracker/${serviceId}/items/${d._id}`), "Deleted"); }}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function UsageBar({ summary }: { summary: TrackerSummary }) {
  const rows = [
    { label: "Documents tracked", used: summary.usage.documents, max: summary.limits.documents, fmt: (n: number) => n.toLocaleString() },
    { label: "Added this month", used: summary.usage.importsThisMonth, max: summary.limits.importsPerMonth, fmt: (n: number) => n.toLocaleString() },
    { label: "File storage", used: summary.usage.storageBytes, max: summary.limits.storageBytes, fmt: fmtBytes },
  ];
  return (
    <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3" data-testid="tracker-usage">
      {rows.map((r) => {
        const pct = Math.min(100, Math.round((r.used / Math.max(1, r.max)) * 100));
        return (
          <div key={r.label} className="rounded-xl border bg-card px-4 py-3">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-sm font-bold text-foreground">{r.fmt(r.used)} <span className="text-xs font-normal text-muted-foreground">/ {r.fmt(r.max)}</span></p>
              <span className={cn("text-[10px] font-semibold", pct >= 90 ? "text-destructive" : "text-muted-foreground")}>{pct}%</span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
              <div className={cn("h-full rounded-full", pct >= 90 ? "bg-destructive" : "bg-primary")} style={{ width: `${pct}%` }} />
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">{r.label}</p>
          </div>
        );
      })}
    </div>
  );
}

// ── Review / edit / add by hand ─────────────────────────────────────────
function EditDialog({ serviceId, item, tier, defaultOffsets, onClose, onSaved }: {
  serviceId: string; item: Item | null; tier?: string; defaultOffsets: number[]; onClose: () => void; onSaved: () => void;
}) {
  const [f, setF] = useState({
    title: item?.title || "", category: item?.category || "other", holderName: item?.holderName || "", holderEmail: item?.holderEmail || "",
    documentNumber: item?.documentNumber || "", issuer: item?.issuer || "", issueDate: item?.issueDate || "", expiryDate: item?.expiryDate || "",
    renewalDate: item?.renewalDate || "", noticeDays: item?.noticeDays ? String(item.noticeDays) : "", autoRenews: !!item?.autoRenews, notes: item?.notes || "",
  });
  // null = this document uses the tracker's default days (Reminders tab).
  const [ownDays, setOwnDays] = useState<number[] | null>(item?.reminderOffsets?.length ? sortDays(item.reminderOffsets) : null);
  const [saving, setSaving] = useState(false);
  const review = item?.status === "needs_review";
  const pro = isPro(tier);
  const flag = (k: string) => (review && item?.ambiguous.includes(k) ? "border-[#f59e0b] ring-1 ring-[#f59e0b]/40" : "");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));

  const save = async (confirm: boolean) => {
    if (!f.title.trim()) { toast.error("Give the document a name"); return; }
    const body: Record<string, unknown> = {
      title: f.title, category: f.category || "other", holderName: f.holderName, documentNumber: f.documentNumber, issuer: f.issuer,
      issueDate: f.issueDate, expiryDate: f.expiryDate, renewalDate: f.renewalDate, noticeDays: f.noticeDays ? Number(f.noticeDays) : 0,
      autoRenews: f.autoRenews, notes: f.notes,
    };
    if (pro) {
      body.holderEmail = f.holderEmail;
      if (ownDays && !ownDays.length) { toast.error("Pick at least one reminder day, or use the default"); return; }
      if (ownDays) body.reminderOffsets = ownDays;
      else if (item?.reminderOffsets?.length) body.reminderOffsets = null;
    }
    setSaving(true);
    try {
      if (item) await api.patch(`/document-tracker/${serviceId}/items/${item._id}`, { ...body, ...(confirm ? { confirm: true } : {}) });
      else await api.post(`/document-tracker/${serviceId}/items`, body);
      toast.success(confirm ? "Confirmed — reminders are on" : item ? "Saved" : "Added — reminders are on");
      onSaved();
    } catch (e) {
      toast.error(errMsg(e, "Couldn't save"));
    }
    setSaving(false);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{!item ? "Add a document" : review ? "Check the details" : "Edit document"}</DialogTitle>
          <DialogDescription>
            {review ? "These were read from the file. Check the dates against the document, fix anything wrong, then confirm — reminders only start once you confirm."
              : !item ? "Type the details in. Reminders start straight away." : "Changing a date restarts its reminder schedule."}
          </DialogDescription>
        </DialogHeader>
        {review && item?.ambiguous.length ? (
          <p className="flex items-center gap-1.5 rounded-md bg-[#f59e0b]/10 px-3 py-2 text-xs text-[#b45309]"><AlertTriangle size={13} /> Couldn&apos;t be sure about: {item.ambiguous.join(", ")} — please fill these in.</p>
        ) : null}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">{fieldLabel("Name *")}<Input value={f.title} onChange={set("title")} maxLength={200} data-testid="tracker-f-title" /></div>
          <div>{fieldLabel("Type")}<Combobox value={f.category} onChange={(v) => setF((s) => ({ ...s, category: v || "other" }))} options={CATEGORIES} /></div>
          <div>{fieldLabel("Belongs to (person, company, vehicle…)")}<Input value={f.holderName} onChange={set("holderName")} maxLength={200} /></div>
          <div>{fieldLabel("Document / policy number")}<Input value={f.documentNumber} onChange={set("documentNumber")} maxLength={120} /></div>
          <div>{fieldLabel("Issued by")}<Input value={f.issuer} onChange={set("issuer")} maxLength={200} /></div>
          <div>{fieldLabel("Issue date")}<Input type="date" value={f.issueDate} onChange={set("issueDate")} className={flag("issueDate")} /></div>
          <div>{fieldLabel("Expiry date")}<Input type="date" value={f.expiryDate} onChange={set("expiryDate")} className={flag("expiryDate")} data-testid="tracker-f-expiry" /></div>
          <div>{fieldLabel("Renewal / end of term (contracts)")}<Input type="date" value={f.renewalDate} onChange={set("renewalDate")} className={flag("renewalDate")} /></div>
          <div>{fieldLabel("Notice needed to cancel (days)")}<Input type="number" min={0} max={3650} value={f.noticeDays} onChange={set("noticeDays")} /></div>
          <div className="flex items-center gap-2 sm:col-span-2">
            <Switch checked={f.autoRenews} onCheckedChange={(v) => setF((s) => ({ ...s, autoRenews: !!v }))} />
            <span className="text-xs text-muted-foreground">Renews automatically unless cancelled</span>
          </div>
          <div className="rounded-lg border bg-muted/30 p-3 sm:col-span-2" data-testid="tracker-doc-reminders">
            {fieldLabel("Reminders for this document")}
            <ReminderDaysPicker
              values={ownDays ?? defaultOffsets}
              disabled={!pro}
              testId="tracker-doc-offsets"
              onChange={(v) => setOwnDays(sameDays(v, defaultOffsets) ? null : v)}
            />
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              {!pro ? <>Uses your tracker&apos;s days ({daysSentence(defaultOffsets)}). On <b>Pro</b>, pick different days for each document.</>
                : ownDays ? <>Own days for this document — the rest use the Reminders tab.{" "}
                    <button type="button" className="font-semibold text-primary underline-offset-2 hover:underline" onClick={() => setOwnDays(null)} data-testid="tracker-doc-offsets-reset">Use the default again</button></>
                : <>Same as your Reminders tab ({daysSentence(defaultOffsets)}). Change the days here to give this document its own.</>}
            </p>
          </div>
          <div className="sm:col-span-2">
            {fieldLabel("Also remind (email)")}
            <Input type="email" value={f.holderEmail} onChange={set("holderEmail")} disabled={!pro} maxLength={200} placeholder={pro ? "e.g. the driver, the branch manager" : "Pro plan"} />
            {!pro && <p className="mt-1 text-[11px] text-muted-foreground">On Pro, each document&apos;s own person can get its reminders too.</p>}
          </div>
          <div className="sm:col-span-2">{fieldLabel("Notes")}<Textarea rows={2} value={f.notes} onChange={set("notes")} maxLength={1000} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          {review ? (
            <>
              <Button variant="outline" onClick={() => save(false)} disabled={saving}>Save for later</Button>
              <Button onClick={() => save(true)} disabled={saving} className="gap-1.5" data-testid="tracker-confirm">
                {saving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Confirm &amp; track
              </Button>
            </>
          ) : (
            <Button onClick={() => save(false)} disabled={saving} className="gap-1.5" data-testid="tracker-save">
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} {item ? "Save" : "Add"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Renewed ─────────────────────────────────────────────────────────────
function RenewDialog({ serviceId, item, onClose, onSaved }: { serviceId: string; item: Item; onClose: () => void; onSaved: () => void }) {
  const [expiryDate, setExpiry] = useState("");
  const [issueDate, setIssue] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const save = async () => {
    setSaving(true);
    try {
      if (file) {
        const ready = await prepareFile(file);
        if (!ready) throw new Error("Use a PDF or photo under 25 MB");
        await uploadOne(serviceId, ready, item._id);
        toast.success("New version added — reading its dates now");
      } else {
        if (!expiryDate) throw new Error("Upload the new document or enter its new expiry date");
        await api.post(`/document-tracker/${serviceId}/items/${item._id}/renew`, { expiryDate, issueDate });
        toast.success("Renewed — reminders follow the new date");
      }
      onSaved();
    } catch (e) {
      toast.error(errMsg(e, "Couldn't renew"));
    }
    setSaving(false);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Renewed: {item.title}</DialogTitle>
          <DialogDescription>Upload the new document (its dates are read for you), or just enter the new expiry date. The old version is kept in History.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div>
            {fieldLabel("New document (optional)")}
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => input.current?.click()} className="gap-1.5"><Upload size={13} /> {file ? "Change file" : "Choose file"}</Button>
              <span className="truncate text-xs text-muted-foreground">{file?.name || "PDF or photo, up to 25 MB"}</span>
            </div>
            <input ref={input} type="file" hidden accept=".pdf,.jpg,.jpeg,.png,.webp,.avif,.heic,.heif,application/pdf,image/*" onChange={(e) => { setFile(e.target.files?.[0] || null); e.target.value = ""; }} />
          </div>
          {!file && (
            <div className="grid grid-cols-2 gap-3">
              <div>{fieldLabel("New expiry date")}<Input type="date" value={expiryDate} onChange={(e) => setExpiry(e.target.value)} data-testid="tracker-renew-expiry" /></div>
              <div>{fieldLabel("New issue date")}<Input type="date" value={issueDate} onChange={(e) => setIssue(e.target.value)} /></div>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={saving || (!file && !expiryDate)} className="gap-1.5" data-testid="tracker-renew-save">
            {saving ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />} Save renewal
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Import tab (spreadsheet) ────────────────────────────────────────────
const IMPORT_FIELDS: { key: string; label: string; required?: boolean; pro?: boolean; guess: RegExp; date?: boolean }[] = [
  { key: "title", label: "Name", required: true, guess: /^(name|title|document|document name|description)$/i },
  { key: "category", label: "Type", guess: /^(type|category|kind)$/i },
  { key: "holderName", label: "Belongs to", guess: /holder|owner|employee|staff|person|company|vehicle|asset|belongs/i },
  { key: "documentNumber", label: "Number", guess: /number|no\.?$|ref|policy|licen[cs]e no/i },
  { key: "issuer", label: "Issued by", guess: /issuer|issued by|authority|insurer|provider/i },
  { key: "issueDate", label: "Issue date", guess: /issue.*date|issued( on)?$|start/i, date: true },
  { key: "expiryDate", label: "Expiry date", guess: /expir|valid until|end date|due/i, date: true },
  { key: "renewalDate", label: "Renewal date", guess: /renew/i, date: true },
  { key: "noticeDays", label: "Notice days", guess: /notice/i },
  { key: "autoRenews", label: "Auto-renews (yes/no)", guess: /auto/i },
  { key: "holderEmail", label: "Also remind (email)", pro: true, guess: /e-?mail/i },
  { key: "notes", label: "Notes", guess: /note|comment|remark/i },
];
const CATEGORY_WORDS: Record<string, string> = {
  license: "licence", licences: "licence", licenses: "licence", certificate: "certification", certificates: "certification",
  contracts: "contract", leases: "lease", permits: "permit", passport: "id", visa: "id", "id card": "id", car: "vehicle",
  policy: "insurance", warranties: "warranty",
};

export function ImportTab({ serviceId, canEdit, summary, onImported }: {
  serviceId: string; canEdit: boolean; summary: TrackerSummary | null; onImported: () => void;
}) {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [fileName, setFileName] = useState("");
  const [map, setMap] = useState<Record<string, string>>({});
  const [fmt, setFmt] = useState<DateFormat>("dmy");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ row: number; message: string }[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const pro = isPro(summary?.tier);

  const pick = async (file?: File) => {
    if (!file) return;
    setErrors([]);
    try {
      const s = await readSheet(file);
      setSheet(s);
      setFileName(file.name);
      const auto: Record<string, string> = {};
      for (const fdef of IMPORT_FIELDS) {
        if (fdef.pro && !pro) continue;
        const i = s.headers.findIndex((h) => fdef.guess.test(h.trim()) && !Object.values(auto).includes(String(s.headers.indexOf(h))));
        if (i >= 0) auto[fdef.key] = String(i);
      }
      setMap(auto);
    } catch (e) {
      toast.error(errMsg(e, "Couldn't read that file"));
    }
  };

  const columnOptions: ComboboxOption[] = useMemo(() => (sheet ? sheet.headers.map((h, i) => ({ value: String(i), label: h })) : []), [sheet]);

  // Rows as the API expects them; problems the browser can already see.
  const built = useMemo(() => {
    if (!sheet) return { rows: [] as Record<string, unknown>[], problems: [] as { row: number; message: string }[] };
    const rows: Record<string, unknown>[] = [];
    const problems: { row: number; message: string }[] = [];
    sheet.rows.forEach((r, i) => {
      const get = (k: string) => (map[k] !== undefined && map[k] !== "" ? r[Number(map[k])] || "" : "");
      const out: Record<string, unknown> = {};
      for (const fdef of IMPORT_FIELDS) {
        const v = get(fdef.key).trim();
        if (!v) continue;
        if (fdef.date) {
          const iso = toIsoDate(v, fmt);
          if (iso === null) { problems.push({ row: i + 1, message: `${fdef.label} "${v}" isn't a date in the chosen format` }); continue; }
          out[fdef.key] = iso;
        } else if (fdef.key === "category") {
          const c = v.toLowerCase();
          out.category = CATEGORIES.some((x) => x.value === c) ? c : CATEGORY_WORDS[c] || "other";
        } else if (fdef.key === "noticeDays") {
          const n = parseInt(v, 10);
          if (Number.isNaN(n)) problems.push({ row: i + 1, message: `Notice days "${v}" isn't a number` }); else out.noticeDays = n;
        } else if (fdef.key === "autoRenews") {
          out.autoRenews = /^(y|yes|true|1|auto)/i.test(v);
        } else out[fdef.key] = v;
      }
      if (!out.title) problems.push({ row: i + 1, message: "Name is empty" });
      rows.push(out);
    });
    return { rows, problems };
  }, [sheet, map, fmt]);

  const doImport = async () => {
    if (!built.rows.length) return;
    if (built.problems.length) { setErrors(built.problems); toast.error("Fix the rows listed below, then try again"); return; }
    if (built.rows.length > 500) { toast.error("Import up to 500 rows at a time — split the sheet"); return; }
    setBusy(true);
    setErrors([]);
    try {
      const res = await api.post(`/document-tracker/${serviceId}/items/import`, { rows: built.rows });
      const n = (res.data?.data || res.data).imported;
      toast.success(`${n} document${n === 1 ? "" : "s"} imported — reminders are on`);
      setSheet(null); setFileName(""); setMap({});
      onImported();
    } catch (e) {
      const d = (e as ApiErr)?.response?.data;
      if (Array.isArray(d?.errors)) setErrors(d.errors);
      toast.error(errMsg(e, "Import failed"));
    }
    setBusy(false);
  };

  const template = () => {
    const csv = "﻿Name,Type,Belongs to,Number,Issued by,Issue date,Expiry date,Renewal date,Notice days,Auto-renews,Notes\r\n" +
      "Trade licence,licence,Acme Trading LLC,TL-12345,Department of Economy,2026-03-01,2027-02-28,,,,\r\n" +
      "Office lease,lease,Acme Trading LLC,,Harbour Properties,2025-07-01,,2027-06-30,90,yes,Notice by registered mail\r\n";
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = "document-tracker-template.csv"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  if (!canEdit) return <Card title="Import a spreadsheet"><p className="text-sm text-muted-foreground">Only the tracker&apos;s owner can import.</p></Card>;

  return (
    <Card title="Import a spreadsheet" right={<Button size="sm" variant="outline" onClick={template} className="gap-1.5"><Download size={13} /> Template</Button>}>
      <p className="mb-3 text-xs text-muted-foreground">
        Already keep a list in Excel or Google Sheets? Save it as .xlsx or .csv and import it — one row per document, up to 500 rows at a time.
        The file is read in your browser; only the rows are sent. If any row is wrong nothing is imported, and each problem is listed.
      </p>
      <input ref={input} type="file" hidden accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-testid="tracker-import-input"
        onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
      <Button variant="outline" onClick={() => input.current?.click()} className="mb-4 gap-1.5"><FileSpreadsheet size={14} /> {fileName || "Choose .xlsx or .csv"}</Button>

      {sheet && (
        <>
          <p className="mb-2 text-xs font-semibold text-foreground">{sheet.rows.length} row{sheet.rows.length === 1 ? "" : "s"} found. Match your columns:</p>
          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {IMPORT_FIELDS.filter((fdef) => !fdef.pro || pro).map((fdef) => (
              <div key={fdef.key}>
                {fieldLabel(`${fdef.label}${fdef.required ? " *" : ""}`)}
                <Combobox value={map[fdef.key] ?? ""} onChange={(v) => setMap((m) => ({ ...m, [fdef.key]: v }))} options={columnOptions} placeholder="— not in my sheet —" />
              </div>
            ))}
            <div>
              {fieldLabel("Dates in my sheet are written")}
              <Combobox value={fmt} onChange={(v) => setFmt((v as DateFormat) || "dmy")} options={[
                { value: "dmy", label: "Day/Month/Year (31/12/2027)" },
                { value: "mdy", label: "Month/Day/Year (12/31/2027)" },
                { value: "ymd", label: "Year-Month-Day (2027-12-31)" },
              ]} />
            </div>
          </div>

          <div className="mb-4 overflow-x-auto rounded-lg border">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr><th className="px-3 py-2">#</th><th className="px-3 py-2">Name</th><th className="px-3 py-2">Belongs to</th><th className="px-3 py-2">Expiry</th><th className="px-3 py-2">Renewal</th></tr>
              </thead>
              <tbody>
                {built.rows.slice(0, 5).map((r, i) => (
                  <tr key={i} className="border-t">
                    <td className="px-3 py-1.5 text-muted-foreground">{i + 1}</td>
                    <td className="px-3 py-1.5">{String(r.title || "—")}</td>
                    <td className="px-3 py-1.5">{String(r.holderName || "—")}</td>
                    <td className="px-3 py-1.5">{r.expiryDate ? fmtDay(String(r.expiryDate)) : "—"}</td>
                    <td className="px-3 py-1.5">{r.renewalDate ? fmtDay(String(r.renewalDate)) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {built.rows.length > 5 && <p className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">…and {built.rows.length - 5} more</p>}
          </div>

          {(errors.length > 0 || built.problems.length > 0) && (
            <div className="mb-4 max-h-48 overflow-auto rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive" data-testid="tracker-import-errors">
              {(errors.length ? errors : built.problems).slice(0, 50).map((er, i) => <p key={i}>Row {er.row}: {er.message}</p>)}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => { setSheet(null); setFileName(""); setErrors([]); }}>Cancel</Button>
            <Button onClick={doImport} disabled={busy || !map.title} className="gap-1.5" data-testid="tracker-import-go">
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} Import {built.rows.length} row{built.rows.length === 1 ? "" : "s"}
            </Button>
          </div>
        </>
      )}

      <div className="mt-5 rounded-lg border border-dashed px-4 py-3 text-xs text-muted-foreground">
        Documents in Google Drive, OneDrive or SharePoint? On Pro, use Upload on the Documents tab and pick them straight from your folders.
      </div>
    </Card>
  );
}

// ── Reminders tab ───────────────────────────────────────────────────────
export function RemindersTab({ serviceId, canEdit, summary, onSaved }: {
  serviceId: string; canEdit: boolean; summary: TrackerSummary | null; onSaved: (s: TrackerSettings) => void;
}) {
  const [form, setForm] = useState<TrackerSettings | null>(summary?.settings || null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (summary && !form) setForm(summary.settings); }, [summary, form]);

  const zones = useMemo<ComboboxOption[]>(() => {
    let list: string[] = [];
    try { list = (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone"); } catch { /* old browser */ }
    if (!list.includes("UTC")) list = ["UTC", ...list];
    return list.map((z) => ({ value: z, label: z.replace(/_/g, " ") }));
  }, []);
  // Every 15 minutes (the reminder check runs every 15 min).
  const times: ComboboxOption[] = Array.from({ length: 96 }, (_, i) => {
    const h = Math.floor(i / 4), m = (i % 4) * 15;
    return { value: `${h}:${m}`, label: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}` };
  });

  if (!summary || !form) return <div className="p-8 text-center"><Loader2 size={20} className="mx-auto animate-spin text-primary" /></div>;
  const pro = isPro(summary.tier);

  const setDays = (vals: number[]) => setForm((f) => (f ? { ...f, reminderOffsets: vals } : f));

  const save = async () => {
    if (!form.reminderOffsets.length) { toast.error("Pick at least one reminder day"); return; }
    setSaving(true);
    try {
      const body: Record<string, unknown> = {
        timezone: form.timezone, reminderHour: form.reminderHour, reminderMinute: form.reminderMinute || 0, reminderOffsets: form.reminderOffsets, overdueWeekly: form.overdueWeekly,
      };
      if (pro) body.monthlyReport = form.monthlyReport;
      const res = await api.patch(`/document-tracker/${serviceId}/settings`, body);
      const s = res.data?.data || res.data;
      setForm(s);
      onSaved(s);
      toast.success("Reminder settings saved");
    } catch (e) {
      toast.error(errMsg(e, "Couldn't save"));
    }
    setSaving(false);
  };


  return (
    <>
      {/* Save sits in the card header: success toasts appear bottom-right and would cover a button there. */}
      <Card title="When reminders go out" right={canEdit ? (
        <Button size="sm" onClick={save} disabled={saving} className="gap-1.5" data-testid="tracker-settings-save">
          {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save
        </Button>
      ) : null}>
        <p className="mb-4 text-xs text-muted-foreground">
          One email a day at most, listing everything that&apos;s due — sent from noreply@logicmate.io to you{pro ? " and, for documents that have one, the person it belongs to" : ""}.
          Emails carry only each document&apos;s name, holder and date — never the file or its number.
        </p>
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>{fieldLabel("Time zone")}<Combobox value={form.timezone} onChange={(v) => setForm({ ...form, timezone: v || "UTC" })} options={zones} disabled={!canEdit} /></div>
          <div>
            {fieldLabel("Send at (local time)")}
            <Combobox value={`${form.reminderHour}:${form.reminderMinute || 0}`} options={times} disabled={!canEdit} searchPlaceholder="e.g. 08:30"
              onChange={(v) => { const [h, m] = (v || "8:0").split(":").map(Number); setForm({ ...form, reminderHour: h, reminderMinute: m }); }} />
            <p className="mt-1 text-[11px] text-muted-foreground">Arrives within 15 minutes of this time.</p>
          </div>
        </div>
        {fieldLabel("Remind me this many days before each expiry / cancel-by date (up to 8)")}
        <p className="mb-2 text-[11px] text-muted-foreground" data-testid="tracker-offsets-help">
          Each document is reminded when its days left reach one of these — e.g. a document with 105 days left gets its next reminder at {[...form.reminderOffsets].sort((a, b) => b - a).find((d) => d <= 105) ?? 0} days.
          A day already passed when you add a document sends one reminder at the next send time, never a backlog.
        </p>
        <ReminderDaysPicker className="mb-4 max-w-md" testId="tracker-offsets" values={form.reminderOffsets} onChange={setDays} disabled={!canEdit} />
        <div className="flex flex-col gap-3 border-t pt-4">
          <label className="flex items-center gap-2.5 text-sm text-foreground">
            <Switch checked={form.overdueWeekly} onCheckedChange={(v) => setForm({ ...form, overdueWeekly: !!v })} disabled={!canEdit} />
            Keep reminding me weekly about expired documents
          </label>
          <label className={cn("flex items-center gap-2.5 text-sm", pro ? "text-foreground" : "text-muted-foreground")}>
            <Switch checked={pro && form.monthlyReport} onCheckedChange={(v) => setForm({ ...form, monthlyReport: !!v })} disabled={!canEdit || !pro} />
            Monthly summary on the 1st {!pro && <span className="text-[11px]">(Pro)</span>}
          </label>
        </div>
      </Card>

    </>
  );
}

// ── Admin: a Custom customer's own limits (Billing tab) ─────────────────
// Agree the higher limit and price with the customer, raise the monthly fee
// in the pricing editor (next invoice), then set the limits here.
export function TrackerCustomLimitsCard({ serviceId }: { serviceId: string }) {
  const { summary, setSummary } = useTrackerSummary(serviceId);
  const [f, setF] = useState({ documents: "", importsPerMonth: "", storageGB: "" });
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  useEffect(() => {
    if (!summary) return;
    setF({
      documents: String(summary.limits.documents),
      importsPerMonth: String(summary.limits.importsPerMonth),
      storageGB: String(Math.round(summary.limits.storageBytes / 1024 ** 3)),
    });
  }, [summary]);
  if (!summary) return null;
  const isCustom = summary.tier === "custom";

  const save = async (body: Record<string, unknown>) => {
    setSaving(true);
    try {
      const res = await api.patch(`/document-tracker/${serviceId}/limits`, body);
      setSummary(res.data?.data || res.data);
      toast.success(body.reset ? "Back to the standard Custom limits" : "Limits saved");
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Couldn't save the limits");
    } finally { setSaving(false); }
  };
  const rows = [
    { key: "documents" as const, label: "Documents tracked", used: summary.usage.documents.toLocaleString() },
    { key: "importsPerMonth" as const, label: "Added a month", used: `${summary.usage.importsThisMonth.toLocaleString()} this month` },
    { key: "storageGB" as const, label: "Storage (GB)", used: fmtBytes(summary.usage.storageBytes) },
  ];

  return (
    <div className="mb-4 rounded-xl border bg-card p-5" data-testid="tracker-custom-limits">
      <h3 className="text-sm font-semibold text-foreground">Custom plan limits <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground uppercase">Admin</span></h3>
      {!isCustom ? (
        <p className="mt-1 text-xs text-muted-foreground">This tracker is on {summary.tier === "pro" ? "Pro" : "Basic"}. Set its plan to Custom in the pricing editor below, then reload to set this customer&apos;s own limits.</p>
      ) : (
        <>
          <p className="mt-1 mb-4 text-xs text-muted-foreground">
            Standard Custom: 10,000 tracked, 50,000 added a month, 200 GB. Agree a higher limit and price with the customer,
            raise the monthly fee below (it applies from the next invoice), then save the new limits here. The customer gets an email at 80% of any limit.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {rows.map((r) => (
              <div key={r.key}>
                <Label className="mb-1.5 text-xs">{r.label}</Label>
                <Input type="number" min={1} value={f[r.key]} onChange={(e) => setF((s) => ({ ...s, [r.key]: e.target.value }))} data-testid={`limit-${r.key}`} />
                <p className="mt-1 text-[11px] text-muted-foreground">Used: {r.used}</p>
              </div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button size="sm" disabled={saving} data-testid="limits-save"
              onClick={() => save({ documents: Number(f.documents), importsPerMonth: Number(f.importsPerMonth), storageGB: Number(f.storageGB) })}>
              {saving ? "Saving…" : "Save limits"}
            </Button>
            {summary.customLimits && (
              <button type="button" className="text-xs text-muted-foreground underline hover:text-foreground" onClick={() => setConfirmReset(true)} data-testid="limits-reset">
                Back to the standard Custom limits
              </button>
            )}
          </div>
        </>
      )}
      <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Go back to the standard Custom limits?</AlertDialogTitle>
            <AlertDialogDescription>10,000 tracked, 50,000 added a month and 200 GB. Documents already tracked stay; if they're over the limit, new ones can't be added.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setConfirmReset(false); save({ reset: true }); }}>Reset</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
