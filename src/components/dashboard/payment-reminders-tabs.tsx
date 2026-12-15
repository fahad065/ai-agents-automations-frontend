"use client";

// Invoice & Payment Reminders Assistant — the tabs on its service page
// (/dashboard/modules/[id]): Invoices, Customers, Import, Reminders and
// Business details. Invoice files go straight from the browser to the
// private R2 bucket (POST /uploads, purpose invoice-document); the backend
// reads each one with the owner's own AI key and shows it as "Needs review"
// until the owner confirms. Every route is owner-scoped on the server.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle, Ban, CheckCircle2, Copy, Download, Eye, FileSpreadsheet, FileText, Landmark, Loader2, Mail, MessageCircle,
  MoreHorizontal, Pause, Pencil, Play, Plus, RefreshCw, RotateCcw, Save, Search, Send, Sparkles, Trash2, Upload, Users, XCircle,
} from "lucide-react";
import { api } from "@/lib/api";
import { fileContentType } from "@/components/ui/upload-button";
import { readSheet, toIsoDate, type DateFormat, type Sheet } from "@/lib/sheet-parse";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { MultiCombobox } from "@/components/ui/multi-combobox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { Card, errMsg, fieldLabel, fmtBytes, fmtDay } from "./document-tracker-tabs";
import { ProChip, useUploadSources } from "./upload-sources";

// ── Types ───────────────────────────────────────────────────────────────
export interface PaymentSettings {
  timezone: string; reminderOffsets: number[]; overdueWeekly: boolean; reminderHour: number; reminderMinute: number;
  weeklySummary: boolean; monthlyReport: boolean; workingDays: "mon_fri" | "sun_thu" | "all"; customerEmails: boolean;
  customerSchedule: number[]; defaultCurrency: string; defaultLanguage: "en" | "ar";
}
export interface Business { businessName: string; replyToEmail: string; bankDetails: string; paymentLink: string; mpesa: string; address: string; logoUrl: string }
type Side = { open: number; overdue: number; count: number };
export interface PaymentSummary {
  tier: string;
  limits: { openInvoices: number; readsPerMonth: number; emailsPerMonth: number; storageBytes: number };
  customLimits?: { openInvoices: number; readsPerMonth: number; emailsPerMonth: number; storageGB: number } | null;
  usage: { openInvoices: number; storageBytes: number; readsThisMonth: number; emailsThisMonth: number };
  counts: { overdue: number; due_soon: number; claimed: number; disputed: number; promised: number; needsReview: number; customers: number };
  totals: Record<string, { collect: Side; pay: Side; aging: Record<string, number>; collected: number; paid: number }>;
  settings: PaymentSettings; business: Business; businessMissing: string | null; senderConfigured: boolean; customerEmailsOn: boolean;
  timezoneSet: boolean; today: string; live: boolean;
}
interface Invoice {
  _id: string; direction: "collect" | "pay"; partyName: string; customerId: string | null; customerEmail: string; customerPhone: string;
  customerOptedOut: boolean; customerBounced: boolean; invoiceNumber: string; currency: string; amount: number; amountPaid: number; balance: number;
  issueDate: string; dueDate: string; daysLeft: number | null; notes: string; status: "needs_review" | "open" | "paid" | "written_off"; state: string;
  paidAt: string; paidNote: string; hasFile: boolean; fileName: string; reminderOffsets: number[] | null; customerSchedule: number[] | null;
  customerPaused: boolean; customerFinished: boolean; customerAnswer: string; promisedDate: string; customerMessage: string;
  lastCustomerEmailAt: string | null; customerEmailsSent: number; extractionStatus: string; extractionError: string; ambiguous: string[];
  readEmail: string; duplicateOfId: string | null;
}
interface Customer {
  _id: string; name: string; email: string; ccEmail: string; phone: string; language: "en" | "ar"; notes: string; schedule: number[] | null;
  optedOut: boolean; bounced: boolean; bounceReason: string; lastEmailAt: string | null; openInvoices: number; overdueInvoices: number; owed: Record<string, number>;
}

const isPro = (tier?: string) => tier === "pro" || tier === "custom";
// Accepts both {data: payload} (wrapped) and a bare payload; a page {data: [...], total} is a payload, not a wrapper.
const unwrap = <T,>(res: { data?: unknown }): T => {
  const body = res.data as { data?: unknown } | undefined;
  if (body && typeof body === "object" && !Array.isArray(body) && "data" in body && !Array.isArray(body.data)) return body.data as T;
  return body as T;
};
export const money = (n: number, cur: string) => `${(Math.round((n || 0) * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
const CURRENCIES = ["AED", "USD", "EUR", "GBP", "SAR", "QAR", "OMR", "KWD", "BHD", "KES", "UGX", "TZS", "NGN", "ZAR", "EGP", "INR", "PKR", "CAD", "AUD"];
const currencyOptions = (extra?: string): ComboboxOption[] =>
  Array.from(new Set([...(extra ? [extra] : []), ...CURRENCIES])).map((c) => ({ value: c, label: c }));
// A picked or typed currency ("Other currency" lets any 3-letter code in).
const asCurrency = (v: string): string | null => {
  if (!v) return null;
  const c = v.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) { toast.error("Use a 3-letter currency code, e.g. AED"); return null; }
  return c;
};

// ── Shared summary ──────────────────────────────────────────────────────
export function usePaymentSummary(serviceId: string) {
  const [summary, setSummary] = useState<PaymentSummary | null>(null);
  const reload = useCallback(async () => {
    try { setSummary(unwrap<PaymentSummary>(await api.get(`/payment-reminders/${serviceId}/summary`))); } catch { /* tabs show their own errors */ }
  }, [serviceId]);
  useEffect(() => { reload(); }, [reload]);
  return { summary, reload, setSummary };
}

// One file: sign → PUT to R2 → tell the service. Retries when rate-limited.
async function uploadInvoice(serviceId: string, file: File, direction: "collect" | "pay", from: "computer" | "drive") {
  for (let attempt = 0; ; attempt++) {
    try {
      const { data } = await api.post("/uploads", { purpose: "invoice-document", serviceId, contentType: fileContentType(file), size: file.size, name: file.name });
      const put = await fetch(data.uploadUrl, { method: "PUT", headers: data.headers || {}, body: file });
      if (!put.ok) throw new Error(`Upload failed (${put.status})`);
      await api.post(`/payment-reminders/${serviceId}/invoices`, { key: data.key, name: file.name, direction, source: from === "drive" ? "drive" : "upload" });
      return;
    } catch (err) {
      const e = err as { response?: { status?: number } };
      if (e?.response?.status === 429 && attempt < 5) { await new Promise((r) => setTimeout(r, 1500 * 2 ** (attempt + 1) + Math.random() * 500)); continue; }
      throw err;
    }
  }
}

// ── Reminder text the owner sends from their own email / WhatsApp ───────
export function reminderText(inv: Pick<Invoice, "partyName" | "invoiceNumber" | "balance" | "currency" | "dueDate" | "daysLeft">, b: Business, lang: "en" | "ar" = "en") {
  const late = inv.daysLeft !== null && inv.daysLeft < 0 ? -inv.daysLeft : 0;
  const pay = [b.paymentLink && (lang === "ar" ? `الدفع أونلاين: ${b.paymentLink}` : `Pay online: ${b.paymentLink}`),
    b.bankDetails && (lang === "ar" ? `تحويل بنكي:\n${b.bankDetails}` : `Bank transfer:\n${b.bankDetails}`),
    b.mpesa && `M-Pesa: ${b.mpesa}`].filter(Boolean).join("\n\n");
  if (lang === "ar") {
    return [`مرحبا ${inv.partyName}،`, "",
      `نذكركم بالفاتورة ${inv.invoiceNumber || ""} بمبلغ ${money(inv.balance, inv.currency)}، ${late ? `اللي كان موعدها ${inv.dueDate} (متأخرة ${late} يوم)` : `المستحقة بتاريخ ${inv.dueDate}`}.`,
      "إذا دفعتوا، شاكرين لكم وتقدرون تتجاهلون هالرسالة.", pay ? `\n${pay}` : "", "", `مع التحية،\n${b.businessName || ""}`].join("\n").trim();
  }
  return [`Hello ${inv.partyName},`, "",
    `A friendly reminder about invoice ${inv.invoiceNumber || ""} for ${money(inv.balance, inv.currency)}, ${late ? `which was due on ${inv.dueDate} (${late} day${late === 1 ? "" : "s"} ago)` : `due on ${inv.dueDate}`}.`,
    "If you have already paid, thank you — please ignore this message.", pay ? `\n${pay}` : "", "", `Kind regards,\n${b.businessName || ""}`].join("\n").trim();
}

// ── Invoices tab ────────────────────────────────────────────────────────
const STATE_PILL: Record<string, string> = {
  overdue: "bg-destructive/10 text-destructive", due_soon: "bg-[#f59e0b]/10 text-[#d97706]", open: "bg-[#22c55e]/10 text-[#16a34a]",
  needs_review: "bg-primary/10 text-primary", claimed: "bg-[#0ea5e9]/10 text-[#0284c7]", promised: "bg-[#0ea5e9]/10 text-[#0284c7]",
  disputed: "bg-destructive/10 text-destructive", paid: "bg-muted text-muted-foreground", written_off: "bg-muted text-muted-foreground",
};
const STATE_LABEL: Record<string, string> = {
  overdue: "Overdue", due_soon: "Due soon", open: "Open", needs_review: "Needs review", claimed: "Customer says paid",
  promised: "Promised", disputed: "Problem reported", paid: "Paid", written_off: "Written off",
};

export function InvoicesTab({ serviceId, canEdit, summary, reloadSummary }: {
  serviceId: string; canEdit: boolean; summary: PaymentSummary | null; reloadSummary: () => void;
}) {
  const [rows, setRows] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [state, setState] = useState("");
  const [direction, setDirection] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [uploadAs, setUploadAs] = useState<"collect" | "pay">("collect");
  const [edit, setEdit] = useState<Invoice | "new" | null>(null);
  const [paying, setPaying] = useState<Invoice | null>(null);
  const [deleting, setDeleting] = useState<Invoice | null>(null);
  const [writingOff, setWritingOff] = useState<Invoice | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [matching, setMatching] = useState(false);
  const tier = summary?.tier;
  const pro = isPro(tier);

  useEffect(() => { const t = setTimeout(() => { setQuery(search); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);

  const load = useCallback(async () => {
    try {
      const d = unwrap<{ data: Invoice[]; pages: number; total: number }>(await api.get(`/payment-reminders/${serviceId}/invoices`, {
        params: { state: state || undefined, direction: direction || undefined, search: query || undefined, page, limit: 25 },
      }));
      setRows(d.data || []); setPages(d.pages || 1); setTotal(d.total || 0);
    } catch (e) { toast.error(errMsg(e, "Couldn't load invoices")); }
    setLoading(false);
  }, [serviceId, state, direction, query, page]);
  useEffect(() => { load(); }, [load]);

  const reading = rows.some((i) => i.extractionStatus === "pending");
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => { load(); reloadSummary(); }, 8000);
    return () => clearInterval(t);
  }, [reading, load, reloadSummary]);

  const refresh = () => { load(); reloadSummary(); setSelected(new Set()); };
  const { queue, menu: uploadMenu, inputs: uploadInputs } = useUploadSources({
    pro, canEdit, testIdPrefix: "payments", noun: ["invoice", "invoices"],
    addedMessage: (n) => `${n} invoice${n === 1 ? "" : "s"} added — reading them now.`,
    room: () => (summary ? summary.limits.openInvoices - summary.usage.openInvoices : null),
    limitMessage: "You've reached your plan's open-invoice limit — mark paid invoices as paid, or upgrade on the Billing tab.",
    uploadOne: (file, from) => uploadInvoice(serviceId, file, uploadAs, from),
    onFinished: () => { setState(""); setPage(1); refresh(); },
  });

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast.success(ok); refresh(); } catch (e) { toast.error(errMsg(e, "That didn't work")); }
  };
  const openFile = async (inv: Invoice) => {
    const win = window.open("", "_blank");
    try {
      const url = unwrap<{ url: string }>(await api.get(`/payment-reminders/${serviceId}/invoices/${inv._id}/file`)).url;
      if (win) win.location.href = url; else window.location.href = url;
    } catch (e) { win?.close(); toast.error(errMsg(e, "Couldn't open the file")); }
  };
  const exportCsv = async () => {
    try {
      const res = await api.get(`/payment-reminders/${serviceId}/export.csv`, { responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a"); a.href = url; a.download = `invoices-${summary?.today || "export"}.csv`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { toast.error(errMsg(e, "Couldn't export")); }
  };
  const markSelectedPaid = () => act(() => api.post(`/payment-reminders/${serviceId}/invoices/mark-paid`, { ids: [...selected] }), `${selected.size} marked paid`);

  const c = summary?.counts;
  const filters = [
    { key: "", label: "Open & to check" },
    { key: "needs_review", label: "Needs review", n: c?.needsReview },
    { key: "overdue", label: "Overdue", n: c?.overdue },
    { key: "due_soon", label: "Due ≤7 days", n: c?.due_soon },
    { key: "claimed", label: "Customer says paid", n: c?.claimed },
    { key: "promised", label: "Promised", n: c?.promised },
    { key: "disputed", label: "Problem", n: c?.disputed },
    { key: "paid", label: "Paid" },
    { key: "written_off", label: "Written off" },
  ];
  const selectable = rows.filter((r) => r.status === "open");

  return (
    <>
      {summary && <MoneyCards summary={summary} />}
      {summary && <UsageBar summary={summary} />}
      {summary && !summary.live && (
        <div className="mb-4 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive">
          This service is paused or unpaid — adding invoices and reminders are off until it&apos;s active again (see the Billing tab).
        </div>
      )}
      {summary?.businessMissing && canEdit && (
        <div className="mb-4 rounded-xl border border-[#f59e0b]/30 bg-[#f59e0b]/8 px-4 py-3 text-xs text-[#b45309]" data-testid="payments-business-missing">
          {summary.businessMissing} on the Business details tab — it goes into the reminder messages your customers get.
        </div>
      )}

      <Card title={`Invoices${total ? ` (${total})` : ""}`} right={
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={refresh} className="gap-1.5"><RefreshCw size={13} /> Refresh</Button>
          <Button size="sm" variant="outline" onClick={exportCsv} className="gap-1.5" data-testid="payments-export"><Download size={13} /> CSV</Button>
          {canEdit && (
            <>
              <Button size="sm" variant="outline" onClick={() => (pro ? setMatching(true) : toast.info("Bank statement matching is on the Pro plan — upgrade on the Billing tab."))} className="gap-1.5" data-testid="payments-bank-match">
                <Landmark size={13} /> Match bank statement {!pro && <ProChip />}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setEdit("new")} disabled={!!queue} className="gap-1.5" data-testid="payments-add-manual"><Plus size={13} /> Add by hand</Button>
              <div className="inline-flex overflow-hidden rounded-md border" role="radiogroup" aria-label="Upload as" data-testid="payments-upload-direction">
                {(["collect", "pay"] as const).map((d) => (
                  <button key={d} type="button" role="radio" aria-checked={uploadAs === d} onClick={() => setUploadAs(d)}
                    className={cn("px-2.5 text-xs font-medium whitespace-nowrap", uploadAs === d ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground")}>
                    {d === "collect" ? "To collect" : "To pay"}
                  </button>
                ))}
              </div>
              {uploadMenu}
            </>
          )}
        </div>
      }>
        {uploadInputs}
        <p className="mb-3 text-[11px] text-muted-foreground">
          Uploads are added as <b>{uploadAs === "collect" ? "To collect" : "To pay"}</b> — {uploadAs === "collect" ? "invoices your customers owe you" : "bills you owe a supplier"}. Switch it before uploading.
        </p>
        <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="flex flex-1 flex-wrap gap-1.5">
            {filters.map((f) => (
              <button key={f.key} onClick={() => { setState(f.key); setPage(1); }} data-testid={`payments-filter-${f.key || "open"}`}
                className={cn("rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap", state === f.key ? "border-primary bg-primary/10 text-primary" : "bg-background text-muted-foreground hover:text-foreground")}>
                {f.label}{f.n ? ` · ${f.n}` : ""}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <Combobox className="w-36" value={direction} onChange={(v) => { setDirection(v); setPage(1); }} placeholder="Both directions"
              options={[{ value: "collect", label: "To collect" }, { value: "pay", label: "To pay" }]} />
            <div className="relative sm:w-56">
              <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customer, number" className="pl-8" maxLength={80} />
            </div>
          </div>
        </div>

        {canEdit && selected.size > 0 && (
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2 text-xs">
            <span className="font-semibold text-foreground">{selected.size} selected</span>
            <Button size="sm" onClick={markSelectedPaid} className="gap-1.5" data-testid="payments-bulk-paid"><CheckCircle2 size={13} /> Mark paid in full</Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
          </div>
        )}

        {loading ? (
          <div className="p-8 text-center"><Loader2 size={20} className="mx-auto animate-spin text-primary" /></div>
        ) : rows.length === 0 ? (
          <div className="rounded-lg border border-dashed px-6 py-10 text-center" data-testid="payments-empty">
            <FileText size={22} className="mx-auto mb-2 text-muted-foreground" />
            <p className="text-sm text-foreground">{state || query || direction ? "Nothing matches." : "No invoices yet."}</p>
            {!state && !query && canEdit && (
              <p className="mt-1 text-xs text-muted-foreground">Upload invoices (PDFs or photos — one by one, a folder or a ZIP), import a spreadsheet, or add one by hand. The amount and due date are read for you — you just check them.</p>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2" data-testid="payments-list">
            {canEdit && selectable.length > 0 && (
              <label className="flex items-center gap-2 px-1 text-[11px] text-muted-foreground">
                <Checkbox checked={selectable.every((r) => selected.has(r._id))}
                  onCheckedChange={(v) => setSelected(v ? new Set(selectable.map((r) => r._id)) : new Set())} /> Select all open on this page
              </label>
            )}
            {rows.map((inv) => (
              <InvoiceRow key={inv._id} inv={inv} canEdit={canEdit} pro={pro} business={summary?.business} emailsOn={!!summary?.customerEmailsOn}
                selected={selected.has(inv._id)} onSelect={(v) => setSelected((s) => { const n = new Set(s); if (v) n.add(inv._id); else n.delete(inv._id); return n; })}
                onEdit={() => setEdit(inv)} onPay={() => setPaying(inv)} onWriteOff={() => setWritingOff(inv)} onDelete={() => setDeleting(inv)} onOpen={() => openFile(inv)}
                act={act} serviceId={serviceId} />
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

      {edit && <InvoiceDialog serviceId={serviceId} inv={edit === "new" ? null : edit} summary={summary} defaultDirection={uploadAs}
        onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh(); }} />}
      {paying && <PaidDialog serviceId={serviceId} inv={paying} today={summary?.today || ""} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); refresh(); }} />}
      {matching && <BankMatchDialog serviceId={serviceId} onClose={() => setMatching(false)} onDone={() => { setMatching(false); refresh(); }} />}

      <AlertDialog open={!!writingOff} onOpenChange={(o) => !o && setWritingOff(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Write this invoice off?</AlertDialogTitle>
            <AlertDialogDescription>{writingOff?.invoiceNumber || "This invoice"} for {writingOff && money(writingOff.balance, writingOff.currency)} is closed without (full) payment and no more reminders go out. You can reopen it later.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { const i = writingOff!; setWritingOff(null); act(() => api.post(`/payment-reminders/${serviceId}/invoices/${i._id}/write-off`, {}), "Written off"); }}>Write off</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this invoice?</AlertDialogTitle>
            <AlertDialogDescription>It and its file are deleted for good, and no more reminders go out. To keep a record, mark it paid or write it off instead.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" data-testid="payments-delete-confirm"
              onClick={() => { const d = deleting!; setDeleting(null); act(() => api.delete(`/payment-reminders/${serviceId}/invoices/${d._id}`), "Deleted"); }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function InvoiceRow({ inv, canEdit, pro, business, emailsOn, selected, onSelect, onEdit, onPay, onWriteOff, onDelete, onOpen, act, serviceId }: {
  inv: Invoice; canEdit: boolean; pro: boolean; business?: Business; emailsOn: boolean; selected: boolean; onSelect: (v: boolean) => void;
  onEdit: () => void; onPay: () => void; onWriteOff: () => void; onDelete: () => void; onOpen: () => void;
  act: (fn: () => Promise<unknown>, ok: string) => void; serviceId: string;
}) {
  const base = `/payment-reminders/${serviceId}/invoices/${inv._id}`;
  const collect = inv.direction === "collect";
  const open = inv.status === "open";
  const text = business ? reminderText(inv, business) : "";
  const subject = `Payment reminder: invoice ${inv.invoiceNumber || ""}${business?.businessName ? ` from ${business.businessName}` : ""}`.trim();
  const phone = inv.customerPhone.replace(/[^\d]/g, "");
  return (
    <div className="flex items-start gap-3 rounded-lg border bg-background px-3.5 py-3" data-testid="payments-row">
      {canEdit && open ? <Checkbox checked={selected} onCheckedChange={(v) => onSelect(!!v)} className="mt-0.5" aria-label="Select" /> : <span className="w-4 shrink-0" />}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold whitespace-nowrap uppercase", collect ? "bg-[#22c55e]/10 text-[#16a34a]" : "bg-[#f59e0b]/10 text-[#b45309]")}>{collect ? "To collect" : "To pay"}</span>
          <p className="min-w-0 truncate text-[13px] font-semibold text-foreground">{inv.partyName || inv.fileName || "—"}</p>
          <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold whitespace-nowrap", STATE_PILL[inv.state] || STATE_PILL.open)} data-testid="payments-state">{STATE_LABEL[inv.state] || inv.state}</span>
          {inv.duplicateOfId && <span className="shrink-0 rounded-full bg-[#f59e0b]/10 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-[#d97706]">Possible duplicate</span>}
        </div>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {[inv.invoiceNumber && `No. ${inv.invoiceNumber}`, inv.issueDate && `Issued ${fmtDay(inv.issueDate)}`, collect && inv.customerEmail].filter(Boolean).join(" · ") || "—"}
        </p>
        <p className="mt-1 text-xs text-foreground">
          <b>{money(inv.balance, inv.currency)}</b>{inv.amountPaid > 0 && inv.status === "open" ? <span className="text-muted-foreground"> left of {money(inv.amount, inv.currency)}</span> : null}
          {inv.dueDate ? <> · due <b>{fmtDay(inv.dueDate)}</b>{inv.daysLeft !== null && open ? <span className={cn(inv.daysLeft < 0 ? "text-destructive" : "text-muted-foreground")}> · {inv.daysLeft < 0 ? `${-inv.daysLeft} days overdue` : inv.daysLeft === 0 ? "today" : `in ${inv.daysLeft} days`}</span> : null}</> : <span className="text-muted-foreground"> · no due date</span>}
          {inv.status === "paid" && inv.paidAt && <span className="text-muted-foreground"> · paid {fmtDay(inv.paidAt)}</span>}
        </p>
        {collect && open && pro && emailsOn && (
          <p className="mt-1 text-[11px] text-muted-foreground" data-testid="payments-row-auto">
            {inv.customerPaused ? "Automatic reminders paused" : inv.customerFinished ? "Automatic reminders finished" : !inv.customerEmail ? "No email for this customer — add one to send reminders"
              : inv.customerOptedOut ? "Customer unsubscribed from reminders" : inv.customerBounced ? "Customer's email bounced — fix it in Customers"
              : `Automatic reminders on${inv.customerEmailsSent ? ` · ${inv.customerEmailsSent} sent` : ""}`}
          </p>
        )}
        {inv.customerAnswer !== "none" && inv.customerMessage && open && (
          <p className="mt-1 rounded bg-muted px-2 py-1 text-[11px] text-foreground">&ldquo;{inv.customerMessage}&rdquo;</p>
        )}
        {inv.extractionStatus === "pending" && <p className="mt-1 flex items-center gap-1 text-[11px] text-primary"><Loader2 size={11} className="animate-spin" /> Reading the invoice…</p>}
        {inv.extractionStatus === "failed" && inv.status === "needs_review" && <p className="mt-1 text-[11px] text-destructive">Couldn&apos;t read it: {inv.extractionError || "try again or enter the details by hand"}</p>}
        {inv.extractionStatus === "no_key" && inv.status === "needs_review" && <p className="mt-1 text-[11px] text-muted-foreground" data-testid="payments-no-key">{inv.extractionError}</p>}
        {inv.status === "needs_review" && inv.ambiguous.length > 0 && <p className="mt-1 flex items-center gap-1 text-[11px] text-[#d97706]"><AlertTriangle size={11} /> Check: {inv.ambiguous.join(", ")}</p>}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5 sm:flex-row sm:items-center">
        {canEdit && inv.status === "needs_review" && <Button size="sm" onClick={onEdit} className="gap-1" data-testid="payments-review"><Eye size={13} /> Review</Button>}
        {canEdit && open && inv.customerAnswer === "claimed_paid" && (
          <Button size="sm" onClick={() => act(() => api.post(`${base}/answer`, { accept: true }), "Marked paid")} className="gap-1" data-testid="payments-confirm-claim"><CheckCircle2 size={13} /> Confirm paid</Button>
        )}
        {canEdit && open && collect && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button size="sm" variant="outline" className="gap-1" data-testid="payments-remind" />}><Send size={12} /> Remind</DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuItem onClick={() => { window.location.href = `mailto:${encodeURIComponent(inv.customerEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`; }} data-testid="payments-remind-email">
                <Mail size={13} /> From my email app
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, "_blank", "noopener")} data-testid="payments-remind-whatsapp">
                <MessageCircle size={13} style={{ color: "#25D366" }} /> On WhatsApp{phone ? "" : " (choose the chat)"}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={async () => { try { await navigator.clipboard.writeText(text); toast.success("Copied"); } catch { toast.error("Couldn't copy"); } }}>
                <Copy size={13} /> Copy the message
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label="Actions" data-testid="payments-actions" />}><MoreHorizontal size={15} /></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            {canEdit && (inv.status === "open" || inv.status === "needs_review") && <DropdownMenuItem onClick={onEdit}><Pencil size={13} /> {inv.status === "needs_review" ? "Review" : "Edit"}</DropdownMenuItem>}
            {canEdit && open && <DropdownMenuItem onClick={onPay} data-testid="payments-mark-paid"><CheckCircle2 size={13} /> Record a payment…</DropdownMenuItem>}
            {canEdit && open && inv.customerAnswer !== "none" && (
              <DropdownMenuItem onClick={() => act(() => api.post(`${base}/answer`, {}), "Answer cleared — reminders carry on")}><XCircle size={13} /> {inv.customerAnswer === "claimed_paid" ? "Not paid — restart reminders" : "Clear the customer's answer"}</DropdownMenuItem>
            )}
            {canEdit && open && collect && pro && (inv.customerPaused
              ? <DropdownMenuItem onClick={() => act(() => api.post(`${base}/resume`), "Automatic reminders on")}><Play size={13} /> Resume automatic reminders</DropdownMenuItem>
              : <DropdownMenuItem onClick={() => act(() => api.post(`${base}/pause`), "Automatic reminders paused")}><Pause size={13} /> Pause automatic reminders</DropdownMenuItem>)}
            {inv.hasFile && <DropdownMenuItem onClick={onOpen}><Eye size={13} /> Open file</DropdownMenuItem>}
            {canEdit && inv.hasFile && inv.extractionStatus !== "pending" && (inv.status === "needs_review" || open) && (
              <DropdownMenuItem onClick={() => act(() => api.post(`${base}/read`), "Reading it again")}><Sparkles size={13} /> Read again</DropdownMenuItem>
            )}
            {canEdit && open && <DropdownMenuItem onClick={onWriteOff}><Ban size={13} /> Write off…</DropdownMenuItem>}
            {canEdit && (inv.status === "paid" || inv.status === "written_off") && <DropdownMenuItem onClick={() => act(() => api.post(`${base}/reopen`), "Reopened")}><RotateCcw size={13} /> Reopen</DropdownMenuItem>}
            {canEdit && <><DropdownMenuSeparator /><DropdownMenuItem onClick={onDelete} className="text-destructive"><Trash2 size={13} /> Delete</DropdownMenuItem></>}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

function MoneyCards({ summary }: { summary: PaymentSummary }) {
  const cur = Object.keys(summary.totals);
  if (!cur.length) return null;
  const aging = [["not_due", "Not due"], ["d1_30", "1–30"], ["d31_60", "31–60"], ["d61_90", "61–90"], ["d90_plus", "90+"]] as const;
  return (
    <div className="mb-4 grid grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))] gap-3" data-testid="payments-totals">
      {cur.map((c) => {
        const t = summary.totals[c];
        const sum = Object.values(t.aging).reduce((a, b) => a + b, 0) || 1;
        return (
          <div key={c} className="rounded-xl border bg-card px-4 py-3">
            <p className="text-[11px] font-semibold text-muted-foreground">{c}</p>
            <div className="mt-1 grid grid-cols-2 gap-2 text-xs">
              <div><p className="text-muted-foreground">To collect</p><p className="text-sm font-bold text-foreground">{money(t.collect.open, c)}</p>
                {t.collect.overdue > 0 && <p className="text-[11px] text-destructive">{money(t.collect.overdue, c)} overdue</p>}</div>
              <div><p className="text-muted-foreground">To pay</p><p className="text-sm font-bold text-foreground">{money(t.pay.open, c)}</p>
                {t.pay.overdue > 0 && <p className="text-[11px] text-destructive">{money(t.pay.overdue, c)} overdue</p>}</div>
            </div>
            {t.collect.open > 0 && (
              <>
                <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-muted" title="To collect by days overdue">
                  {aging.map(([k], i) => <div key={k} style={{ width: `${(t.aging[k] / sum) * 100}%`, background: ["#22c55e", "#f59e0b", "#f97316", "#ef4444", "#991b1b"][i] }} />)}
                </div>
                <p className="mt-1 text-[10px] text-muted-foreground">{aging.filter(([k]) => t.aging[k] > 0).map(([k, l]) => `${l}${k === "not_due" ? "" : " days"}: ${money(t.aging[k], c)}`).join(" · ")}</p>
              </>
            )}
            {t.collected > 0 && <p className="mt-1 text-[11px] text-[#16a34a]">Collected this month: {money(t.collected, c)}</p>}
          </div>
        );
      })}
    </div>
  );
}

function UsageBar({ summary }: { summary: PaymentSummary }) {
  const rows = [
    { label: "Open invoices", used: summary.usage.openInvoices, max: summary.limits.openInvoices, fmt: (n: number) => n.toLocaleString() },
    { label: "Read this month", used: summary.usage.readsThisMonth, max: summary.limits.readsPerMonth, fmt: (n: number) => n.toLocaleString() },
    ...(summary.limits.emailsPerMonth ? [{ label: "Customer emails this month", used: summary.usage.emailsThisMonth, max: summary.limits.emailsPerMonth, fmt: (n: number) => n.toLocaleString() }] : []),
    { label: "File storage", used: summary.usage.storageBytes, max: summary.limits.storageBytes, fmt: fmtBytes },
  ];
  return (
    <div className="mb-4 grid grid-cols-[repeat(auto-fill,minmax(min(100%,180px),1fr))] gap-3" data-testid="payments-usage">
      {rows.map((r) => {
        const pct = Math.min(100, Math.round((r.used / Math.max(1, r.max)) * 100));
        return (
          <div key={r.label} className="rounded-xl border bg-card px-4 py-3">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-sm font-bold text-foreground">{r.fmt(r.used)} <span className="text-xs font-normal text-muted-foreground">/ {r.fmt(r.max)}</span></p>
              <span className={cn("text-[10px] font-semibold", pct >= 90 ? "text-destructive" : "text-muted-foreground")}>{pct}%</span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"><div className={cn("h-full rounded-full", pct >= 90 ? "bg-destructive" : "bg-primary")} style={{ width: `${pct}%` }} /></div>
            <p className="mt-1 text-[11px] text-muted-foreground">{r.label}</p>
          </div>
        );
      })}
    </div>
  );
}

// ── Review / edit / add ─────────────────────────────────────────────────
const SCHEDULE_PRESETS = [-14, -7, -3, -1, 0, 1, 3, 7, 10, 14, 21, 30, 45, 60, 90];
export const scheduleLabel = (d: number) => (d === 0 ? "On the due date" : d < 0 ? `${-d} day${d === -1 ? "" : "s"} before` : `${d} day${d === 1 ? "" : "s"} after`);
const OWNER_PRESETS = [30, 14, 7, 5, 3, 2, 1, 0];
const ownerLabel = (d: number) => (d === 0 ? "On the due date" : `${d} day${d === 1 ? "" : "s"} before`);

export function DaysPicker({ values, onChange, presets, label, min, max, disabled, testId, desc }: {
  values: number[]; onChange: (v: number[]) => void; presets: number[]; label: (d: number) => string; min: number; max: number;
  disabled?: boolean; testId?: string; desc?: boolean;
}) {
  const sort = (v: number[]) => [...v].sort((a, b) => (desc ? b - a : a - b));
  const options: ComboboxOption[] = sort(Array.from(new Set([...presets, ...values]))).map((d) => ({ value: String(d), label: label(d) }));
  return (
    <MultiCombobox data-testid={testId} values={values.map(String)} onChange={(v) => onChange(sort(v.map(Number)))} options={options} max={8} disabled={disabled}
      placeholder="Pick days" searchPlaceholder="Search" createRowLabel="Custom days" createTitle="Custom number of days"
      createInputPlaceholder={min < 0 ? "e.g. -5 (before) or 20 (after)" : "e.g. 10"}
      onCreate={(t) => { const n = Number(t); if (!Number.isInteger(n) || n < min || n > max) { toast.error(`Enter a whole number from ${min} to ${max}`); return null; } return String(n); }} />
  );
}

function InvoiceDialog({ serviceId, inv, summary, defaultDirection, onClose, onSaved }: {
  serviceId: string; inv: Invoice | null; summary: PaymentSummary | null; defaultDirection: "collect" | "pay"; onClose: () => void; onSaved: () => void;
}) {
  const pro = isPro(summary?.tier);
  const [f, setF] = useState({
    direction: inv?.direction || defaultDirection, partyName: inv?.partyName || "", customerEmail: inv?.customerEmail || inv?.readEmail || "",
    invoiceNumber: inv?.invoiceNumber || "", currency: inv?.currency || summary?.settings.defaultCurrency || "USD",
    amount: inv?.amount ? String(inv.amount) : "", issueDate: inv?.issueDate || "", dueDate: inv?.dueDate || "", notes: inv?.notes || "",
  });
  const [ownDays, setOwnDays] = useState<number[] | null>(inv?.reminderOffsets?.length ? inv.reminderOffsets : null);
  const [ownSchedule, setOwnSchedule] = useState<number[] | null>(inv?.customerSchedule?.length ? inv.customerSchedule : null);
  const [saving, setSaving] = useState(false);
  const review = inv?.status === "needs_review";
  const flag = (k: string) => (review && inv?.ambiguous.includes(k) ? "border-[#f59e0b] ring-1 ring-[#f59e0b]/40" : "");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));

  const save = async (confirm: boolean) => {
    if (!f.partyName.trim()) { toast.error(f.direction === "collect" ? "Add the customer" : "Add the supplier"); return; }
    if (confirm && (!Number(f.amount) || !f.dueDate)) { toast.error("Add the amount and the due date"); return; }
    const body: Record<string, unknown> = { ...f, amount: f.amount === "" ? undefined : f.amount };
    if (f.direction !== "collect") delete body.customerEmail;
    if (pro) {
      if (ownDays) body.reminderOffsets = ownDays; else if (inv?.reminderOffsets?.length) body.reminderOffsets = null;
      if (f.direction === "collect") { if (ownSchedule) body.customerSchedule = ownSchedule; else if (inv?.customerSchedule?.length) body.customerSchedule = null; }
    }
    setSaving(true);
    try {
      if (inv) await api.patch(`/payment-reminders/${serviceId}/invoices/${inv._id}`, { ...body, ...(confirm ? { confirm: true } : {}) });
      else await api.post(`/payment-reminders/${serviceId}/invoices`, body);
      toast.success(confirm ? "Confirmed — reminders are on" : inv ? "Saved" : "Added — reminders are on");
      onSaved();
    } catch (e) { toast.error(errMsg(e, "Couldn't save")); }
    setSaving(false);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{!inv ? "Add an invoice" : review ? "Check the invoice" : "Edit invoice"}</DialogTitle>
          <DialogDescription>
            {review ? "These were read from the file. Check them against the invoice, fix anything wrong, then confirm — nothing is reminded until you do."
              : !inv ? "Type the details in. Reminders start straight away." : "Changing the due date restarts its reminders."}
          </DialogDescription>
        </DialogHeader>
        {review && inv?.ambiguous.length ? <p className="flex items-center gap-1.5 rounded-md bg-[#f59e0b]/10 px-3 py-2 text-xs text-[#b45309]"><AlertTriangle size={13} /> Couldn&apos;t be sure about: {inv.ambiguous.join(", ")}.</p> : null}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            {fieldLabel("This invoice is")}
            <div className="inline-flex overflow-hidden rounded-md border" role="radiogroup">
              {(["collect", "pay"] as const).map((d) => (
                <button key={d} type="button" role="radio" aria-checked={f.direction === d} onClick={() => setF((s) => ({ ...s, direction: d }))} data-testid={`payments-f-dir-${d}`}
                  className={cn("px-3 py-1.5 text-xs font-medium", f.direction === d ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground")}>
                  {d === "collect" ? "To collect — a customer owes us" : "To pay — we owe a supplier"}
                </button>
              ))}
            </div>
          </div>
          <div>{fieldLabel(f.direction === "collect" ? "Customer *" : "Supplier *")}<Input value={f.partyName} onChange={set("partyName")} maxLength={200} className={flag("partyName")} data-testid="payments-f-party" /></div>
          {f.direction === "collect" ? (
            <div>{fieldLabel("Customer email")}<Input type="email" value={f.customerEmail} onChange={set("customerEmail")} maxLength={254} placeholder="for reminders" data-testid="payments-f-email" />
              {inv?.readEmail && !inv.customerEmail && <p className="mt-1 text-[11px] text-muted-foreground">Read from the invoice — saved for this customer when you confirm.</p>}</div>
          ) : <div />}
          <div>{fieldLabel("Invoice number")}<Input value={f.invoiceNumber} onChange={set("invoiceNumber")} maxLength={80} className={flag("invoiceNumber")} data-testid="payments-f-number" /></div>
          <div className="grid grid-cols-[1fr_7rem] gap-2">
            <div>{fieldLabel("Amount *")}<Input inputMode="decimal" value={f.amount} onChange={set("amount")} className={flag("amount")} data-testid="payments-f-amount" /></div>
            <div>{fieldLabel("Currency")}<Combobox value={f.currency} onChange={(v) => { const c = asCurrency(v); if (c) setF((s) => ({ ...s, currency: c })); }} options={currencyOptions(f.currency)} creatable createRowLabel="Other currency" /></div>
          </div>
          <div>{fieldLabel("Issue date")}<Input type="date" value={f.issueDate} onChange={set("issueDate")} className={flag("issueDate")} /></div>
          <div>{fieldLabel("Due date *")}<Input type="date" value={f.dueDate} onChange={set("dueDate")} className={flag("dueDate")} data-testid="payments-f-due" /></div>
          <div className="sm:col-span-2">{fieldLabel("Notes (only you see these)")}<Textarea value={f.notes} onChange={set("notes")} maxLength={2000} rows={2} /></div>
        </div>
        <div className="mt-1 rounded-lg border px-3 py-3">
          <p className="mb-2 text-xs font-semibold text-foreground">Reminders for this invoice {!pro && <span className="ml-1 text-[11px] font-normal text-muted-foreground">(own days: Pro)</span>}</p>
          {pro ? (
            <>
              <label className="mb-2 flex items-center gap-2 text-xs text-foreground">
                <Switch checked={!!ownDays} onCheckedChange={(v) => setOwnDays(v ? summary?.settings.reminderOffsets || [7, 3, 0] : null)} /> My own reminder days for me
              </label>
              {ownDays && <DaysPicker values={ownDays} onChange={setOwnDays} presets={OWNER_PRESETS} label={ownerLabel} min={0} max={365} desc testId="payments-f-owndays" />}
              {f.direction === "collect" && (
                <>
                  <label className="mt-3 mb-2 flex items-center gap-2 text-xs text-foreground">
                    <Switch checked={!!ownSchedule} onCheckedChange={(v) => setOwnSchedule(v ? summary?.settings.customerSchedule || [-3, 0, 3, 7, 14, 30] : null)} /> Its own schedule for emails to the customer
                  </label>
                  {ownSchedule && <DaysPicker values={ownSchedule} onChange={setOwnSchedule} presets={SCHEDULE_PRESETS} label={scheduleLabel} min={-30} max={120} />}
                </>
              )}
            </>
          ) : (
            <p className="text-[11px] text-muted-foreground">Uses the days on the Reminders tab.</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          {review ? (
            <>
              <Button variant="outline" onClick={() => save(false)} disabled={saving}>Save for later</Button>
              <Button onClick={() => save(true)} disabled={saving} className="gap-1.5" data-testid="payments-confirm">{saving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Confirm &amp; remind</Button>
            </>
          ) : (
            <Button onClick={() => save(false)} disabled={saving} className="gap-1.5" data-testid="payments-save">{saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} {inv ? "Save" : "Add invoice"}</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PaidDialog({ serviceId, inv, today, onClose, onSaved }: { serviceId: string; inv: Invoice; today: string; onClose: () => void; onSaved: () => void }) {
  const [amount, setAmount] = useState(String(inv.balance));
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await api.post(`/payment-reminders/${serviceId}/invoices/${inv._id}/paid`, { amount, date, note });
      toast.success(Number(amount) >= inv.balance - 0.009 ? "Marked paid" : "Part payment recorded");
      onSaved();
    } catch (e) { toast.error(errMsg(e, "Couldn't save")); }
    setSaving(false);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record a payment</DialogTitle>
          <DialogDescription>{inv.partyName} · {inv.invoiceNumber || "invoice"} · balance {money(inv.balance, inv.currency)}. Less than the balance is saved as a part payment.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div>{fieldLabel(`Amount (${inv.currency})`)}<Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="payments-paid-amount" /></div>
          <div>{fieldLabel("Paid on")}<Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div className="col-span-2">{fieldLabel("Note (optional, e.g. bank reference)")}<Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={saving} className="gap-1.5" data-testid="payments-paid-save">{saving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Bank statement matching (Pro) — read in the browser, never uploaded ─
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function parseAmount(v: string): number | null {
  const s = String(v || "").replace(/[^\d.,-]/g, "");
  if (!s) return null;
  const n = Number(/,\d{2}$/.test(s) && !/\.\d/.test(s) ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, ""));
  return Number.isFinite(n) ? Math.abs(n) : null;
}

function BankMatchDialog({ serviceId, onClose, onDone }: { serviceId: string; onClose: () => void; onDone: () => void }) {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [cols, setCols] = useState({ date: "", desc: "", amount: "" });
  const [fmt, setFmt] = useState<DateFormat>("dmy");
  const [open, setOpen] = useState<Invoice[] | null>(null);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    (async () => {
      const all: Invoice[] = [];
      try {
        for (let page = 1; page <= 40; page++) {
          const d = unwrap<{ data: Invoice[]; pages: number }>(await api.get(`/payment-reminders/${serviceId}/invoices`, { params: { state: "open", direction: "collect", page, limit: 100 } }));
          all.push(...(d.data || []));
          if (page >= (d.pages || 1)) break;
        }
      } catch (e) { toast.error(errMsg(e, "Couldn't load your open invoices")); }
      setOpen(all);
    })();
  }, [serviceId]);

  const pick = async (file?: File) => {
    if (!file) return;
    try {
      const s = await readSheet(file);
      setSheet(s);
      const find = (rx: RegExp) => { const i = s.headers.findIndex((h) => rx.test(h)); return i >= 0 ? String(i) : ""; };
      setCols({ date: find(/date|posted|value/i), desc: find(/desc|detail|narr|particular|reference|memo|payee/i), amount: find(/credit|deposit|amount|money in|paid in/i) });
    } catch (e) { toast.error(errMsg(e, "Couldn't read that file")); }
  };

  // Each bank line → the best open invoice: same balance AND its number in the text (sure),
  // same balance AND the customer's name (likely), or the only invoice with that balance (check).
  const matches = useMemo(() => {
    if (!sheet || !open || cols.amount === "") return [];
    const used = new Set<string>();
    const out: { key: string; line: string; date: string; amount: number; inv: Invoice; how: "number" | "name" | "amount" }[] = [];
    sheet.rows.forEach((r, i) => {
      const amount = parseAmount(r[Number(cols.amount)]);
      if (!amount) return;
      const desc = cols.desc !== "" ? r[Number(cols.desc)] || "" : "";
      const d = norm(desc);
      const same = open.filter((inv) => !used.has(inv._id) && Math.abs(inv.balance - amount) < 0.01);
      if (!same.length) return;
      const byNumber = same.find((inv) => inv.invoiceNumber && d.includes(norm(inv.invoiceNumber)));
      const byName = same.find((inv) => inv.partyName && norm(inv.partyName).split(" ").filter((w) => w.length > 2).some((w) => d.includes(w)));
      const inv = byNumber || byName || (same.length === 1 ? same[0] : null);
      if (!inv) return;
      used.add(inv._id);
      const date = cols.date !== "" ? toIsoDate(r[Number(cols.date)] || "", fmt) || "" : "";
      out.push({ key: `${i}`, line: desc || `Row ${i + 1}`, date, amount, inv, how: byNumber ? "number" : byName ? "name" : "amount" });
    });
    return out;
  }, [sheet, open, cols, fmt]);

  useEffect(() => { setPicked(Object.fromEntries(matches.map((m) => [m.key, m.how !== "amount"]))); }, [matches]);

  const apply = async () => {
    const chosen = matches.filter((m) => picked[m.key]);
    if (!chosen.length) return;
    setBusy(true);
    try {
      const byDate = new Map<string, string[]>();
      for (const m of chosen) { const k = m.date || ""; byDate.set(k, [...(byDate.get(k) || []), m.inv._id]); }
      for (const [date, ids] of byDate) await api.post(`/payment-reminders/${serviceId}/invoices/mark-paid`, { ids, ...(date ? { date } : {}), note: "Matched from bank statement" });
      toast.success(`${chosen.length} invoice${chosen.length === 1 ? "" : "s"} marked paid`);
      onDone();
    } catch (e) { toast.error(errMsg(e, "Couldn't mark them paid")); }
    setBusy(false);
  };
  const colOpts: ComboboxOption[] = sheet ? sheet.headers.map((h, i) => ({ value: String(i), label: h || `Column ${i + 1}` })) : [];

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Match a bank statement</DialogTitle>
          <DialogDescription>Export your statement from online banking as CSV or Excel. It&apos;s read here in your browser and never uploaded — only the invoices you tick are marked paid.</DialogDescription>
        </DialogHeader>
        <input ref={input} type="file" hidden accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-testid="payments-bank-input"
          onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
        <Button variant="outline" onClick={() => input.current?.click()} className="w-fit gap-1.5"><FileSpreadsheet size={14} /> {sheet ? `${sheet.rows.length} lines read — choose another` : "Choose the statement"}</Button>
        {sheet && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div>{fieldLabel("Money-in amount")}<Combobox value={cols.amount} onChange={(v) => setCols((c) => ({ ...c, amount: v }))} options={colOpts} /></div>
            <div>{fieldLabel("Description / reference")}<Combobox value={cols.desc} onChange={(v) => setCols((c) => ({ ...c, desc: v }))} options={colOpts} /></div>
            <div>{fieldLabel("Date")}<Combobox value={cols.date} onChange={(v) => setCols((c) => ({ ...c, date: v }))} options={colOpts} /></div>
            <div>{fieldLabel("Dates are written")}<Combobox value={fmt} onChange={(v) => setFmt((v as DateFormat) || "dmy")} options={[{ value: "dmy", label: "Day/Month/Year" }, { value: "mdy", label: "Month/Day/Year" }, { value: "ymd", label: "Year-Month-Day" }]} /></div>
          </div>
        )}
        {sheet && (open === null ? <Loader2 size={18} className="mx-auto animate-spin text-primary" /> : matches.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-xs text-muted-foreground">No lines match an open invoice&apos;s balance. Check the amount column.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border" data-testid="payments-bank-matches">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/50 text-muted-foreground"><tr><th className="px-3 py-2" /><th className="px-3 py-2">Bank line</th><th className="px-3 py-2">Amount</th><th className="px-3 py-2">Invoice</th><th className="px-3 py-2">Match</th></tr></thead>
              <tbody>
                {matches.map((m) => (
                  <tr key={m.key} className="border-t">
                    <td className="px-3 py-2"><Checkbox checked={!!picked[m.key]} onCheckedChange={(v) => setPicked((p) => ({ ...p, [m.key]: !!v }))} /></td>
                    <td className="max-w-56 px-3 py-2 break-words">{m.line}{m.date && <span className="block text-muted-foreground">{fmtDay(m.date)}</span>}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{money(m.amount, m.inv.currency)}</td>
                    <td className="px-3 py-2">{m.inv.partyName}<span className="block text-muted-foreground">{m.inv.invoiceNumber || "—"}</span></td>
                    <td className="px-3 py-2 whitespace-nowrap">{m.how === "number" ? <span className="text-[#16a34a]">Invoice number</span> : m.how === "name" ? <span className="text-[#0284c7]">Customer name</span> : <span className="text-[#d97706]">Amount only — check</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={apply} disabled={busy || !Object.values(picked).some(Boolean)} className="gap-1.5" data-testid="payments-bank-apply">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Mark {Object.values(picked).filter(Boolean).length} paid
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Customers tab ───────────────────────────────────────────────────────
export function CustomersTab({ serviceId, canEdit, summary }: { serviceId: string; canEdit: boolean; summary: PaymentSummary | null }) {
  const [rows, setRows] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [edit, setEdit] = useState<Customer | "new" | null>(null);
  const [deleting, setDeleting] = useState<Customer | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const pro = isPro(summary?.tier);
  useEffect(() => { const t = setTimeout(() => { setQuery(search); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);
  const load = useCallback(async () => {
    try {
      const d = unwrap<{ data: Customer[]; pages: number }>(await api.get(`/payment-reminders/${serviceId}/customers`, { params: { search: query || undefined, page, limit: 25 } }));
      setRows(d.data || []); setPages(d.pages || 1);
    } catch (e) { toast.error(errMsg(e, "Couldn't load customers")); }
    setLoading(false);
  }, [serviceId, query, page]);
  useEffect(() => { load(); }, [load]);

  const sendNow = async (c: Customer) => {
    setSending(c._id);
    try {
      const r = unwrap<{ invoices: number }>(await api.post(`/payment-reminders/${serviceId}/customers/${c._id}/send-now`));
      toast.success(`Reminder sent to ${c.email} (${r.invoices} invoice${r.invoices === 1 ? "" : "s"})`);
      load();
    } catch (e) { toast.error(errMsg(e, "Couldn't send")); }
    setSending(null);
  };

  return (
    <>
      <Card title="Customers" right={canEdit ? <Button size="sm" onClick={() => setEdit("new")} className="gap-1.5" data-testid="payments-add-customer"><Plus size={13} /> Add customer</Button> : null}>
        <p className="mb-3 text-xs text-muted-foreground">
          The people who owe you. Each one&apos;s email and phone are saved once and used for every invoice from them — for your one-click reminders
          {pro ? ", and for automatic reminder emails" : ""}. Customers are added for you when you confirm an invoice.
        </p>
        <div className="relative mb-3 sm:w-64">
          <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or email" className="pl-8" maxLength={80} />
        </div>
        {loading ? <Loader2 size={20} className="mx-auto animate-spin text-primary" /> : rows.length === 0 ? (
          <div className="rounded-lg border border-dashed px-6 py-10 text-center"><Users size={22} className="mx-auto mb-2 text-muted-foreground" /><p className="text-sm text-foreground">No customers yet.</p></div>
        ) : (
          <div className="flex flex-col gap-2" data-testid="payments-customers">
            {rows.map((c) => (
              <div key={c._id} className="flex flex-wrap items-start gap-3 rounded-lg border bg-background px-3.5 py-3" data-testid="payments-customer-row">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="min-w-0 truncate text-[13px] font-semibold text-foreground">{c.name}</p>
                    {c.language === "ar" && <span className="rounded bg-muted px-1.5 text-[10px] font-semibold whitespace-nowrap text-muted-foreground">العربية</span>}
                    {c.optedOut && <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-muted-foreground">Unsubscribed</span>}
                    {c.bounced && <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-destructive" title={c.bounceReason}>Email bounced</span>}
                  </div>
                  <p className="mt-0.5 text-[11px] break-words text-muted-foreground">{[c.email || "no email", c.phone].filter(Boolean).join(" · ")}</p>
                  <p className="mt-1 text-xs text-foreground">
                    {c.openInvoices ? <>{c.openInvoices} open{c.overdueInvoices ? <span className="text-destructive"> ({c.overdueInvoices} overdue)</span> : null} · {Object.entries(c.owed).map(([cur, n]) => money(n, cur)).join(" + ")}</> : <span className="text-muted-foreground">Nothing open</span>}
                    {c.lastEmailAt && <span className="text-muted-foreground"> · last reminder {fmtDay(c.lastEmailAt.slice(0, 10))}</span>}
                  </p>
                </div>
                {canEdit && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    {pro && c.email && !c.optedOut && !c.bounced && c.openInvoices > 0 && (
                      <Button size="sm" variant="outline" disabled={sending === c._id || !summary?.customerEmailsOn && !!summary?.businessMissing} onClick={() => sendNow(c)} className="gap-1" data-testid="payments-send-now">
                        {sending === c._id ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} Send now
                      </Button>
                    )}
                    <Button size="icon-sm" variant="ghost" onClick={() => setEdit(c)} aria-label="Edit"><Pencil size={14} /></Button>
                    <Button size="icon-sm" variant="ghost" onClick={() => setDeleting(c)} aria-label="Delete"><Trash2 size={14} /></Button>
                  </div>
                )}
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
      {edit && <CustomerDialog serviceId={serviceId} c={edit === "new" ? null : edit} pro={pro} defaults={summary?.settings} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.name}?</AlertDialogTitle>
            <AlertDialogDescription>Their contact details are deleted. Their invoices stay, but no reminders can be emailed until a customer is linked again.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={async () => {
              const c = deleting!; setDeleting(null);
              try { await api.delete(`/payment-reminders/${serviceId}/customers/${c._id}`); toast.success("Deleted"); load(); } catch (e) { toast.error(errMsg(e, "Couldn't delete")); }
            }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function CustomerDialog({ serviceId, c, pro, defaults, onClose, onSaved }: {
  serviceId: string; c: Customer | null; pro: boolean; defaults?: PaymentSettings; onClose: () => void; onSaved: () => void;
}) {
  const [f, setF] = useState({ name: c?.name || "", email: c?.email || "", ccEmail: c?.ccEmail || "", phone: c?.phone || "", language: c?.language || defaults?.defaultLanguage || "en", notes: c?.notes || "" });
  const [schedule, setSchedule] = useState<number[] | null>(c?.schedule?.length ? c.schedule : null);
  const [resub, setResub] = useState(false);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const save = async () => {
    if (!f.name.trim()) { toast.error("Give the customer a name"); return; }
    const body: Record<string, unknown> = { ...f };
    if (pro) body.schedule = schedule;
    if (resub) body.resubscribe = true;
    setSaving(true);
    try {
      if (c) await api.patch(`/payment-reminders/${serviceId}/customers/${c._id}`, body); else await api.post(`/payment-reminders/${serviceId}/customers`, body);
      toast.success("Saved"); onSaved();
    } catch (e) { toast.error(errMsg(e, "Couldn't save")); }
    setSaving(false);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{c ? "Edit customer" : "Add a customer"}</DialogTitle><DialogDescription>Used for every invoice from this customer.</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">{fieldLabel("Name *")}<Input value={f.name} onChange={set("name")} maxLength={200} data-testid="payments-c-name" /></div>
          <div>{fieldLabel("Email")}<Input type="email" value={f.email} onChange={set("email")} maxLength={254} data-testid="payments-c-email" /></div>
          <div>{fieldLabel("CC (e.g. their accounts team)")}<Input type="email" value={f.ccEmail} onChange={set("ccEmail")} maxLength={254} /></div>
          <div>{fieldLabel("WhatsApp / phone (with country code)")}<Input value={f.phone} onChange={set("phone")} placeholder="+971 50 123 4567" maxLength={30} /></div>
          <div>{fieldLabel("Reminder language")}<Combobox value={f.language} onChange={(v) => setF((s) => ({ ...s, language: (v as "en" | "ar") || "en" }))} options={[{ value: "en", label: "English" }, { value: "ar", label: "العربية (Arabic)" }]} /></div>
          <div className="sm:col-span-2">{fieldLabel("Notes")}<Textarea value={f.notes} onChange={set("notes")} rows={2} maxLength={1000} /></div>
        </div>
        {pro && (
          <div className="rounded-lg border px-3 py-3">
            <label className="mb-2 flex items-center gap-2 text-xs text-foreground"><Switch checked={!!schedule} onCheckedChange={(v) => setSchedule(v ? defaults?.customerSchedule || [-3, 0, 3, 7, 14, 30] : null)} /> Own schedule for this customer&apos;s reminder emails</label>
            {schedule && <DaysPicker values={schedule} onChange={setSchedule} presets={SCHEDULE_PRESETS} label={scheduleLabel} min={-30} max={120} />}
          </div>
        )}
        {c?.optedOut && (
          <label className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-xs text-foreground">
            <Checkbox checked={resub} onCheckedChange={(v) => setResub(!!v)} className="mt-0.5" />
            {c.name} unsubscribed. Tick only if they asked you to send reminders again.
          </label>
        )}
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={saving} data-testid="payments-c-save">{saving ? <Loader2 size={14} className="animate-spin" /> : null} Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Import tab ──────────────────────────────────────────────────────────
const IMPORT_FIELDS: { key: string; label: string; required?: boolean; guess: RegExp; date?: boolean }[] = [
  { key: "partyName", label: "Customer / supplier", required: true, guess: /customer|client|supplier|vendor|party|name|bill to|company/i },
  { key: "direction", label: "To collect / to pay", guess: /^(type|direction|kind)$/i },
  { key: "invoiceNumber", label: "Invoice number", guess: /invoice|number|no\.?$|ref/i },
  { key: "amount", label: "Amount", required: true, guess: /amount|total|balance|due amount|value/i },
  { key: "currency", label: "Currency", guess: /curr/i },
  { key: "issueDate", label: "Issue date", guess: /issue|invoice date|^date$/i, date: true },
  { key: "dueDate", label: "Due date", required: true, guess: /due/i, date: true },
  { key: "customerEmail", label: "Customer email", guess: /e-?mail/i },
  { key: "notes", label: "Notes", guess: /note|comment|remark/i },
];

export function PaymentImportTab({ serviceId, canEdit, summary, onImported }: { serviceId: string; canEdit: boolean; summary: PaymentSummary | null; onImported: () => void }) {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [fileName, setFileName] = useState("");
  const [map, setMap] = useState<Record<string, string>>({});
  const [fmt, setFmt] = useState<DateFormat>("dmy");
  const [defaultDir, setDefaultDir] = useState<"collect" | "pay">("collect");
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
      for (const fdef of IMPORT_FIELDS) {
        const i = s.headers.findIndex((h, idx) => !taken.has(idx) && fdef.guess.test(h.trim()));
        if (i >= 0) { auto[fdef.key] = String(i); taken.add(i); }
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
      const out: Record<string, unknown> = { direction: defaultDir };
      for (const fdef of IMPORT_FIELDS) {
        const v = get(fdef.key);
        if (!v) continue;
        if (fdef.date) {
          const iso = toIsoDate(v, fmt);
          if (iso === null) { problems.push({ row: i + 1, message: `${fdef.label} "${v}" isn't a date in the chosen format` }); continue; }
          out[fdef.key] = iso;
        } else if (fdef.key === "direction") {
          out.direction = /pay|bill|supplier|vendor|owe|payable/i.test(v) ? "pay" : "collect";
        } else if (fdef.key === "amount") {
          const n = parseAmount(v);
          if (n === null) problems.push({ row: i + 1, message: `Amount "${v}" isn't a number` }); else out.amount = n;
        } else out[fdef.key] = v;
      }
      if (!out.partyName) problems.push({ row: i + 1, message: "Customer / supplier is empty" });
      if (!out.dueDate) problems.push({ row: i + 1, message: "Due date is empty" });
      rows.push(out);
    });
    return { rows, problems };
  }, [sheet, map, fmt, defaultDir]);

  const doImport = async () => {
    if (!built.rows.length) return;
    if (built.problems.length) { setErrors(built.problems); toast.error("Fix the rows listed below, then try again"); return; }
    if (built.rows.length > 500) { toast.error("Import up to 500 rows at a time — split the sheet"); return; }
    setBusy(true); setErrors([]);
    try {
      const n = unwrap<{ imported: number }>(await api.post(`/payment-reminders/${serviceId}/invoices/import`, { rows: built.rows })).imported;
      toast.success(`${n} invoice${n === 1 ? "" : "s"} imported — reminders are on`);
      setSheet(null); setFileName(""); setMap({});
      onImported();
    } catch (e) {
      const d = (e as { response?: { data?: { errors?: { row: number; message: string }[] } } })?.response?.data;
      if (Array.isArray(d?.errors)) setErrors(d.errors);
      toast.error(errMsg(e, "Import failed"));
    }
    setBusy(false);
  };
  const template = () => {
    const csv = "﻿Type,Customer / supplier,Customer email,Invoice number,Amount,Currency,Issue date,Due date,Notes\r\n" +
      "To collect,Blue Dunes Trading,accounts@bluedunes.example,INV-1042,12500.00,AED,2026-12-01,2026-12-31,\r\n" +
      "To pay,Office Supplies Co,,B-77,850.00,AED,2026-12-05,2027-01-04,Stationery\r\n";
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = "invoice-reminders-template.csv"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  if (!canEdit) return <Card title="Import a spreadsheet"><p className="text-sm text-muted-foreground">Only the owner can import.</p></Card>;
  return (
    <Card title="Import a spreadsheet" right={<Button size="sm" variant="outline" onClick={template} className="gap-1.5"><Download size={13} /> Template</Button>}>
      <p className="mb-3 text-xs text-muted-foreground">
        Your accounting system can usually export unpaid invoices (aged receivables / payables) as Excel or CSV. Import it here — one row per invoice,
        up to 500 rows at a time. The file is read in your browser; only the rows are sent. If any row is wrong nothing is imported, and each problem is listed.
      </p>
      <input ref={input} type="file" hidden accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-testid="payments-import-input"
        onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
      <Button variant="outline" onClick={() => input.current?.click()} className="mb-4 gap-1.5"><FileSpreadsheet size={14} /> {fileName || "Choose .xlsx or .csv"}</Button>
      {sheet && (
        <>
          <p className="mb-2 text-xs font-semibold text-foreground">{sheet.rows.length} row{sheet.rows.length === 1 ? "" : "s"} found. Match your columns:</p>
          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {IMPORT_FIELDS.map((fdef) => (
              <div key={fdef.key}>{fieldLabel(`${fdef.label}${fdef.required ? " *" : ""}`)}
                <Combobox value={map[fdef.key] ?? ""} onChange={(v) => setMap((m) => ({ ...m, [fdef.key]: v }))} options={columnOptions} placeholder="— not in my sheet —" /></div>
            ))}
            <div>{fieldLabel("Rows without a type are")}<Combobox value={defaultDir} onChange={(v) => setDefaultDir((v as "collect" | "pay") || "collect")} options={[{ value: "collect", label: "To collect (customers owe us)" }, { value: "pay", label: "To pay (we owe suppliers)" }]} /></div>
            <div>{fieldLabel("Dates in my sheet are written")}<Combobox value={fmt} onChange={(v) => setFmt((v as DateFormat) || "dmy")} options={[
              { value: "dmy", label: "Day/Month/Year (31/12/2027)" }, { value: "mdy", label: "Month/Day/Year (12/31/2027)" }, { value: "ymd", label: "Year-Month-Day (2027-12-31)" }]} /></div>
          </div>
          <div className="mb-4 overflow-x-auto rounded-lg border">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/50 text-muted-foreground"><tr><th className="px-3 py-2">#</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Customer / supplier</th><th className="px-3 py-2">Amount</th><th className="px-3 py-2">Due</th></tr></thead>
              <tbody>
                {built.rows.slice(0, 5).map((r, i) => (
                  <tr key={i} className="border-t">
                    <td className="px-3 py-1.5 text-muted-foreground">{i + 1}</td>
                    <td className="px-3 py-1.5">{r.direction === "pay" ? "To pay" : "To collect"}</td>
                    <td className="px-3 py-1.5">{String(r.partyName || "—")}</td>
                    <td className="px-3 py-1.5 whitespace-nowrap">{r.amount !== undefined ? money(Number(r.amount), String(r.currency || summary?.settings.defaultCurrency || "")) : "—"}</td>
                    <td className="px-3 py-1.5">{r.dueDate ? fmtDay(String(r.dueDate)) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {built.rows.length > 5 && <p className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">…and {built.rows.length - 5} more</p>}
          </div>
          {(errors.length > 0 || built.problems.length > 0) && (
            <div className="mb-4 max-h-48 overflow-auto rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive" data-testid="payments-import-errors">
              {(errors.length ? errors : built.problems).slice(0, 50).map((er, i) => <p key={i}>Row {er.row}: {er.message}</p>)}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => { setSheet(null); setFileName(""); setErrors([]); }}>Cancel</Button>
            <Button onClick={doImport} disabled={busy || !map.partyName || !map.amount || !map.dueDate} className="gap-1.5" data-testid="payments-import-go">
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} Import {built.rows.length} row{built.rows.length === 1 ? "" : "s"}
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}

// ── Reminders tab (owner list, customer emails, wording) ────────────────
const TONES: { key: string; label: string }[] = [
  { key: "before", label: "Before the due date" }, { key: "due", label: "On the due date" }, { key: "reminder", label: "A few days late" },
  { key: "firm", label: "Later (firmer)" }, { key: "final", label: "Final reminder" },
];
type Wording = Record<"en" | "ar", Record<string, { subject: string; body: string }>>;

export function PaymentRemindersTab({ serviceId, canEdit, summary, onSaved }: { serviceId: string; canEdit: boolean; summary: PaymentSummary | null; onSaved: () => void }) {
  const [form, setForm] = useState<PaymentSettings | null>(summary?.settings || null);
  // Which card's Save is running — each card shows its own spinner.
  const [saving, setSaving] = useState<"" | "list" | "customers">("");
  useEffect(() => { if (summary && !form) setForm(summary.settings); }, [summary, form]);
  const zones = useMemo<ComboboxOption[]>(() => {
    let list: string[] = [];
    try { list = (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone"); } catch { /* old browser */ }
    if (!list.includes("UTC")) list = ["UTC", ...list];
    return list.map((z) => ({ value: z, label: z.replace(/_/g, " ") }));
  }, []);
  const times: ComboboxOption[] = Array.from({ length: 96 }, (_, i) => {
    const h = Math.floor(i / 4), m = (i % 4) * 15;
    return { value: `${h}:${m}`, label: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}` };
  });
  if (!summary || !form) return <div className="p-8 text-center"><Loader2 size={20} className="mx-auto animate-spin text-primary" /></div>;
  const pro = isPro(summary.tier);

  const save = async (patch?: Partial<PaymentSettings>, which: "list" | "customers" = "list") => {
    const next = { ...form, ...patch };
    if (!next.reminderOffsets.length) { toast.error("Pick at least one reminder day"); return; }
    setSaving(which);
    try {
      const body: Record<string, unknown> = {
        timezone: next.timezone, reminderHour: next.reminderHour, reminderMinute: next.reminderMinute || 0, reminderOffsets: next.reminderOffsets,
        overdueWeekly: next.overdueWeekly, weeklySummary: next.weeklySummary, workingDays: next.workingDays, defaultCurrency: next.defaultCurrency, defaultLanguage: next.defaultLanguage,
      };
      if (pro) Object.assign(body, { monthlyReport: next.monthlyReport, customerEmails: next.customerEmails, customerSchedule: next.customerSchedule });
      const s = unwrap<PaymentSettings>(await api.patch(`/payment-reminders/${serviceId}/settings`, body));
      setForm(s); onSaved();
      toast.success("Reminder settings saved");
    } catch (e) { toast.error(errMsg(e, "Couldn't save")); }
    setSaving("");
  };
  const saveBtn = (which: "list" | "customers", testId: string) => canEdit
    ? <Button size="sm" onClick={() => save(undefined, which)} disabled={!!saving} className="gap-1.5" data-testid={testId}>{saving === which ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save</Button>
    : null;

  return (
    <>
      <Card title="Your reminder list" right={saveBtn("list", "payments-settings-save")}>
        <p className="mb-4 text-xs text-muted-foreground">
          One email to you a day at most (from noreply@logicmate.io), listing invoices coming due and overdue — both money to collect and bills to pay.
          Press <b>Remind</b> on an invoice to send your customer a ready-made message from your own email or WhatsApp.
        </p>
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>{fieldLabel("Time zone")}<Combobox value={form.timezone} onChange={(v) => setForm({ ...form, timezone: v || "UTC" })} options={zones} disabled={!canEdit} /></div>
          <div>{fieldLabel("Send at (local time)")}
            <Combobox value={`${form.reminderHour}:${form.reminderMinute || 0}`} options={times} disabled={!canEdit} searchPlaceholder="e.g. 08:30"
              onChange={(v) => { const [h, m] = (v || "9:0").split(":").map(Number); setForm({ ...form, reminderHour: h, reminderMinute: m }); }} />
            <p className="mt-1 text-[11px] text-muted-foreground">Arrives within 15 minutes of this time.</p></div>
          <div>{fieldLabel("Usual currency")}<Combobox value={form.defaultCurrency} onChange={(v) => { const c = asCurrency(v); if (c) setForm({ ...form, defaultCurrency: c }); }} options={currencyOptions(form.defaultCurrency)} creatable createRowLabel="Other currency" disabled={!canEdit} /></div>
          <div>{fieldLabel("Working week")}<Combobox value={form.workingDays} onChange={(v) => setForm({ ...form, workingDays: (v as PaymentSettings["workingDays"]) || "mon_fri" })} disabled={!canEdit}
            options={[{ value: "mon_fri", label: "Monday – Friday" }, { value: "sun_thu", label: "Sunday – Thursday" }, { value: "all", label: "Every day" }]} /></div>
        </div>
        {fieldLabel("Remind me this many days before each due date (up to 8)")}
        <DaysPicker values={form.reminderOffsets} onChange={(v) => setForm({ ...form, reminderOffsets: v })} presets={OWNER_PRESETS} label={ownerLabel} min={0} max={365} desc disabled={!canEdit} testId="payments-owner-days" />
        <div className="mt-4 flex flex-col gap-3 border-t pt-4">
          <label className="flex items-center gap-2.5 text-sm text-foreground"><Switch checked={form.overdueWeekly} onCheckedChange={(v) => setForm({ ...form, overdueWeekly: !!v })} disabled={!canEdit} /> Keep reminding me weekly about overdue invoices</label>
          <label className="flex items-center gap-2.5 text-sm text-foreground"><Switch checked={form.weeklySummary} onCheckedChange={(v) => setForm({ ...form, weeklySummary: !!v })} disabled={!canEdit} /> Weekly summary on the first working day</label>
          <label className={cn("flex items-center gap-2.5 text-sm", pro ? "text-foreground" : "text-muted-foreground")}><Switch checked={pro && form.monthlyReport} onCheckedChange={(v) => setForm({ ...form, monthlyReport: !!v })} disabled={!canEdit || !pro} /> Monthly report on the 1st {!pro && <span className="text-[11px]">(Pro)</span>}</label>
        </div>
      </Card>

      <Card title="Automatic reminders to your customers" right={pro ? saveBtn("customers", "payments-customer-settings-save") : <ProChip />}>
        {!pro ? (
          <p className="text-xs text-muted-foreground">On Pro, polite reminder emails go to your customers automatically — before and after each due date, with your business name and how to pay — and they can answer &ldquo;I&apos;ve paid&rdquo; in one click. Upgrade on the Billing tab.</p>
        ) : (
          <>
            <p className="mb-3 text-xs text-muted-foreground">
              Sent from <b>reminders@notify.logicmate.io</b> as &ldquo;{summary.business.businessName || "your business"} via LogicMate&rdquo;; replies go to {summary.business.replyToEmail || "your reply-to email"}.
              One email per customer per day at most, covering all their due invoices, on working days only. Every email has an unsubscribe link.
            </p>
            {!summary.senderConfigured && <p className="mb-3 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">Customer emails aren&apos;t switched on for this site yet — please try again later.</p>}
            {summary.businessMissing && <p className="mb-3 rounded-md bg-[#f59e0b]/10 px-3 py-2 text-xs text-[#b45309]">{summary.businessMissing} on the Business details tab first.</p>}
            <label className="mb-4 flex items-center gap-2.5 text-sm text-foreground">
              <Switch checked={form.customerEmails} disabled={!canEdit || !!summary.businessMissing || !summary.senderConfigured} data-testid="payments-customer-emails"
                onCheckedChange={(v) => { setForm({ ...form, customerEmails: !!v }); save({ customerEmails: !!v }, "customers"); }} />
              Send automatic reminders to my customers
            </label>
            {fieldLabel("When (days before / after the due date)")}
            <DaysPicker values={form.customerSchedule} onChange={(v) => setForm({ ...form, customerSchedule: v })} presets={SCHEDULE_PRESETS} label={scheduleLabel} min={-30} max={120} disabled={!canEdit} testId="payments-customer-schedule" />
            <p className="mt-1 text-[11px] text-muted-foreground">After the last one, automatic emails stop for that invoice and you&apos;re told. A customer or invoice can have its own days.</p>
            <div className="mt-3 max-w-xs">{fieldLabel("Default language for new customers")}
              <Combobox value={form.defaultLanguage} onChange={(v) => setForm({ ...form, defaultLanguage: (v as "en" | "ar") || "en" })} options={[{ value: "en", label: "English" }, { value: "ar", label: "العربية (Arabic)" }]} disabled={!canEdit} /></div>
          </>
        )}
      </Card>

      {pro && <WordingCard serviceId={serviceId} canEdit={canEdit} businessName={summary.business.businessName} />}
    </>
  );
}

function WordingCard({ serviceId, canEdit, businessName }: { serviceId: string; canEdit: boolean; businessName: string }) {
  const [w, setW] = useState<Wording | null>(null);
  const [lang, setLang] = useState<"en" | "ar">("en");
  const [tone, setTone] = useState("reminder");
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  useEffect(() => { api.get(`/payment-reminders/${serviceId}/wording`).then((r) => setW(unwrap<Wording>(r))).catch(() => undefined); }, [serviceId]);
  if (!w) return null;
  const cur = w[lang][tone];
  const set = (k: "subject" | "body", v: string) => setW({ ...w, [lang]: { ...w[lang], [tone]: { ...cur, [k]: v } } });
  const save = async (body: unknown, msg: string) => {
    setSaving(true);
    try { setW(unwrap<Wording>(await api.patch(`/payment-reminders/${serviceId}/wording`, body))); toast.success(msg); } catch (e) { toast.error(errMsg(e, "Couldn't save")); }
    setSaving(false);
  };
  const fill = (t: string) => t.replace(/\{customer\}/g, "Blue Dunes Trading").replace(/\{business\}/g, businessName || "Your business").replace(/\{count\}/g, "2").replace(/\{total\}/g, "12,500.00 AED");
  return (
    <Card title="Email wording" right={canEdit ? <Button size="sm" onClick={() => save({ [lang]: { [tone]: cur } }, "Wording saved")} disabled={saving} className="gap-1.5" data-testid="payments-wording-save"><Save size={13} /> Save</Button> : null}>
      <p className="mb-3 text-xs text-muted-foreground">Each email shows your message, then the invoices, totals and how to pay, plus &ldquo;I&apos;ve paid&rdquo; and unsubscribe links. Plain text; use {"{customer}"}, {"{business}"}, {"{count}"} and {"{total}"}.</p>
      <div className="mb-3 flex flex-wrap gap-2">
        <Combobox className="w-40" value={lang} onChange={(v) => setLang((v as "en" | "ar") || "en")} options={[{ value: "en", label: "English" }, { value: "ar", label: "العربية" }]} />
        <Combobox className="w-56" value={tone} onChange={(v) => setTone(v || "reminder")} options={TONES.map((t) => ({ value: t.key, label: t.label }))} />
      </div>
      <div dir={lang === "ar" ? "rtl" : undefined}>
        {fieldLabel("Subject")}<Input value={cur.subject} onChange={(e) => set("subject", e.target.value)} maxLength={150} disabled={!canEdit} className="mb-3" data-testid="payments-wording-subject" />
        {fieldLabel("Message")}<Textarea value={cur.body} onChange={(e) => set("body", e.target.value)} rows={6} maxLength={1500} disabled={!canEdit} />
      </div>
      <div className="mt-3 rounded-lg border bg-muted/40 px-3 py-2 text-xs whitespace-pre-line text-foreground" dir={lang === "ar" ? "rtl" : undefined}>
        <p className="mb-1 font-semibold">{fill(cur.subject)}</p>{fill(cur.body)}
      </div>
      {canEdit && <button type="button" className="mt-2 text-xs text-muted-foreground underline" onClick={() => setConfirmReset(true)}>Back to our standard wording (all emails)</button>}
      <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Use the standard wording again?</AlertDialogTitle><AlertDialogDescription>Your changes to every email, in both languages, are replaced.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => { setConfirmReset(false); save({ reset: true }, "Standard wording restored"); }}>Reset</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

// ── Business details ────────────────────────────────────────────────────
export function BusinessTab({ serviceId, canEdit, summary, onSaved }: { serviceId: string; canEdit: boolean; summary: PaymentSummary | null; onSaved: () => void }) {
  const [f, setF] = useState<Business | null>(summary?.business || null);
  const [saving, setSaving] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);
  const logoInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (summary && !f) setF(summary.business); }, [summary, f]);
  if (!f) return <div className="p-8 text-center"><Loader2 size={20} className="mx-auto animate-spin text-primary" /></div>;
  const set = (k: keyof Business) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setSaving(true);
    try {
      const { logoUrl: _l, ...body } = f; void _l;
      setF(unwrap<Business>(await api.patch(`/payment-reminders/${serviceId}/business`, body)));
      onSaved(); toast.success("Business details saved");
    } catch (e) { toast.error(errMsg(e, "Couldn't save")); }
    setSaving(false);
  };
  const uploadLogo = async (file?: File) => {
    if (!file) return;
    setLogoBusy(true);
    try {
      const { data } = await api.post("/uploads", { purpose: "business-logo", serviceId, contentType: fileContentType(file), size: file.size, name: file.name });
      const put = await fetch(data.uploadUrl, { method: "PUT", headers: data.headers || {}, body: file });
      if (!put.ok) throw new Error("Upload failed");
      setF(unwrap<Business>(await api.post(`/payment-reminders/${serviceId}/business/logo`, { key: data.key })));
      toast.success("Logo saved");
    } catch (e) { toast.error(errMsg(e, "Couldn't upload the logo")); }
    setLogoBusy(false);
  };
  const removeLogo = async () => {
    try { setF(unwrap<Business>(await api.post(`/payment-reminders/${serviceId}/business/logo`, { remove: true }))); toast.success("Logo removed"); } catch (e) { toast.error(errMsg(e, "Couldn't remove it")); }
  };
  return (
    <Card title="Business details" right={canEdit ? <Button size="sm" onClick={save} disabled={saving} className="gap-1.5" data-testid="payments-business-save">{saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save</Button> : null}>
      <p className="mb-4 text-xs text-muted-foreground">Shown to your customers in reminder messages and on their payment page. LogicMate never handles the money — customers pay you directly.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>{fieldLabel("Business name *")}<Input value={f.businessName} onChange={set("businessName")} maxLength={120} disabled={!canEdit} data-testid="payments-b-name" /></div>
        <div>{fieldLabel("Reply-to email * (customers' replies go here)")}<Input type="email" value={f.replyToEmail} onChange={set("replyToEmail")} maxLength={254} disabled={!canEdit} data-testid="payments-b-reply" /></div>
        <div className="sm:col-span-2">{fieldLabel("Address (shown in the email footer)")}<Input value={f.address} onChange={set("address")} maxLength={300} disabled={!canEdit} /></div>
        <div className="sm:col-span-2">{fieldLabel("Bank transfer details")}<Textarea value={f.bankDetails} onChange={set("bankDetails")} rows={4} maxLength={1000} disabled={!canEdit} placeholder={"Bank: …\nAccount name: …\nIBAN: …\nSWIFT: …"} data-testid="payments-b-bank" /></div>
        <div>{fieldLabel("Payment link (https://…)")}<Input value={f.paymentLink} onChange={set("paymentLink")} maxLength={500} disabled={!canEdit} placeholder="Stripe, PayTabs, Telr, PayPal…" /></div>
        <div>{fieldLabel("M-Pesa (Paybill / Till and account)")}<Input value={f.mpesa} onChange={set("mpesa")} maxLength={120} disabled={!canEdit} placeholder="Paybill 123456, account: invoice number" /></div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3 border-t pt-4">
        {f.logoUrl ? <img src={f.logoUrl} alt="Logo" className="h-12 max-w-48 rounded border bg-white object-contain p-1" /> : <span className="text-xs text-muted-foreground">No logo yet.</span>}
        {canEdit && (
          <>
            <input ref={logoInput} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={(e) => { uploadLogo(e.target.files?.[0]); e.target.value = ""; }} />
            <Button size="sm" variant="outline" onClick={() => logoInput.current?.click()} disabled={logoBusy} className="gap-1.5">{logoBusy ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} {f.logoUrl ? "Replace logo" : "Upload logo"}</Button>
            {f.logoUrl && <Button size="sm" variant="ghost" onClick={removeLogo}>Remove</Button>}
            <span className="text-[11px] text-muted-foreground">PNG, JPG or WebP, up to 2 MB.</span>
          </>
        )}
      </div>
    </Card>
  );
}

// ── Admin: a Custom customer's own limits (Billing tab) ─────────────────
export function PaymentsCustomLimitsCard({ serviceId }: { serviceId: string }) {
  const { summary, setSummary } = usePaymentSummary(serviceId);
  const [f, setF] = useState({ openInvoices: "", readsPerMonth: "", emailsPerMonth: "", storageGB: "" });
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!summary) return;
    setF({ openInvoices: String(summary.limits.openInvoices), readsPerMonth: String(summary.limits.readsPerMonth), emailsPerMonth: String(summary.limits.emailsPerMonth), storageGB: String(Math.round(summary.limits.storageBytes / 1024 ** 3)) });
  }, [summary]);
  if (!summary) return null;
  const save = async (body: Record<string, unknown>) => {
    setSaving(true);
    try { setSummary(unwrap<PaymentSummary>(await api.patch(`/payment-reminders/${serviceId}/limits`, body))); toast.success(body.reset ? "Back to the standard Custom limits" : "Limits saved"); }
    catch (e) { toast.error(errMsg(e, "Couldn't save the limits")); }
    setSaving(false);
  };
  const rows = [
    { key: "openInvoices" as const, label: "Open invoices" }, { key: "readsPerMonth" as const, label: "Read a month" },
    { key: "emailsPerMonth" as const, label: "Customer emails a month" }, { key: "storageGB" as const, label: "Storage (GB)" },
  ];
  return (
    <div className="mb-4 rounded-xl border bg-card p-5" data-testid="payments-custom-limits">
      <h3 className="text-sm font-semibold text-foreground">Custom plan limits <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground uppercase">Admin</span></h3>
      {summary.tier !== "custom" ? <p className="mt-1 text-xs text-muted-foreground">This service is on {summary.tier === "pro" ? "Pro" : "Basic"}. Set its plan to Custom in the pricing editor below, then reload.</p> : (
        <>
          <p className="mt-1 mb-4 text-xs text-muted-foreground">Standard Custom: 20,000 open invoices, 30,000 read and 50,000 customer emails a month, 200 GB. Agree a higher limit and price, raise the fee below, then save here.</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            {rows.map((r) => <div key={r.key}>{fieldLabel(r.label)}<Input type="number" min={1} value={f[r.key]} onChange={(e) => setF((s) => ({ ...s, [r.key]: e.target.value }))} /></div>)}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button size="sm" disabled={saving} onClick={() => save({ openInvoices: Number(f.openInvoices), readsPerMonth: Number(f.readsPerMonth), emailsPerMonth: Number(f.emailsPerMonth), storageGB: Number(f.storageGB) })}>{saving ? "Saving…" : "Save limits"}</Button>
            {summary.customLimits && <button type="button" className="text-xs text-muted-foreground underline" onClick={() => save({ reset: true })}>Back to the standard Custom limits</button>}
          </div>
        </>
      )}
    </div>
  );
}
