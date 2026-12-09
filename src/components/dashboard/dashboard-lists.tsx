"use client";

// Tables on the Dashboard page (customer and admin). Each table has a search
// box (searches when you press Enter), a type dropdown, optional status and
// date filters, and pages of 10. Data comes from GET /dashboard/my/* and
// GET /dashboard/admin/*.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Download, Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

// ── Formatting ───────────────────────────────────────────────────────────
export const money = (amount: number, currency = "USD") =>
  `${currency} ${amount.toLocaleString("en-US", { minimumFractionDigits: amount % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const moneyList = (rows: { currency: string; amount: number }[] | undefined) =>
  rows && rows.length ? rows.map((r) => money(r.amount, r.currency)).join(" + ") : "USD 0";
export const fmtDate = (d?: string | null) =>
  d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—";

const TYPE_LABEL: Record<string, string> = { agent: "Agent", automation: "Automation", chatbot: "Chatbot" };
const TYPE_COLOR: Record<string, string> = { agent: "#7c3aed", automation: "#16a34a", chatbot: "#db2777" };
const STATUS_STYLE: Record<string, string> = {
  active: "bg-green-500/10 text-green-600",
  paid: "bg-green-500/10 text-green-600",
  trial: "bg-amber-500/10 text-amber-600",
  pending: "bg-amber-500/10 text-amber-600",
  past_due: "bg-red-500/10 text-red-600",
  suspended: "bg-red-500/10 text-red-600",
  inactive: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground",
};
const STATUS_LABEL: Record<string, string> = { past_due: "Payment due", pending: "Awaiting confirmation" };

export function TypePill({ type }: { type: string }) {
  const c = TYPE_COLOR[type] || "#64748b";
  return <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: `${c}15`, color: c }}>{TYPE_LABEL[type] || type}</span>;
}
export function StatusPill({ status }: { status: string }) {
  return (
    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize", STATUS_STYLE[status] || "bg-muted text-muted-foreground")}>
      {STATUS_LABEL[status] || status.replace(/_/g, " ")}
    </span>
  );
}

// ── Stat card ────────────────────────────────────────────────────────────
export function StatCard({ label, value, sub, icon: Icon, color, href, loading, testId }: {
  label: string; value: React.ReactNode; sub?: React.ReactNode; icon: React.ElementType; color: string;
  href?: string; loading?: boolean; testId?: string;
}) {
  const body = (
    <div className={cn("h-full rounded-xl border bg-card p-5 transition-colors", href && "hover:border-primary/40")} data-testid={testId}>
      <div className="mb-3 flex items-center justify-between">
        <p className="text-[13px] font-medium text-muted-foreground">{label}</p>
        <div className="flex size-9 items-center justify-center rounded-lg" style={{ background: `${color}15`, border: `1px solid ${color}25` }}>
          <Icon size={17} color={color} />
        </div>
      </div>
      {loading
        ? <div className="mb-1.5 h-7 w-1/2 animate-pulse rounded bg-muted" />
        : <p className="mb-1.5 text-2xl leading-tight font-bold text-foreground">{value}</p>}
      {sub && <div className="text-xs leading-relaxed text-muted-foreground">{sub}</div>}
      {href && <p className="mt-2 text-[11px] font-medium text-primary">View →</p>}
    </div>
  );
  return href ? <Link href={href} className="block no-underline">{body}</Link> : body;
}

// ── List state + filters ─────────────────────────────────────────────────
export interface ListFilters { search: string; type: string; status: string; from: string; to: string }
const EMPTY: ListFilters = { search: "", type: "", status: "", from: "", to: "" };

export function usePagedList<T>(endpoint: string, limit = 10, initial: Partial<ListFilters> = {}) {
  const [filters, setFilters] = useState<ListFilters>({ ...EMPTY, ...initial });
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ page: String(page), limit: String(limit) });
      (Object.keys(filters) as (keyof ListFilters)[]).forEach((k) => { if (filters[k]) p.set(k, filters[k]); });
      const { data } = await api.get(`${endpoint}?${p}`);
      setRows(data.data || []);
      setTotal(data.total || 0);
      setPages(Math.max(1, data.pages || 1));
      setRange({ from: data.from, to: data.to });
    } catch {
      toast.error("Couldn't load this list");
    } finally { setLoading(false); }
  }, [endpoint, filters, page, limit]);
  useEffect(() => { load(); }, [load]);

  const apply = (patch: Partial<ListFilters>) => { setPage(1); setFilters((f) => ({ ...f, ...patch })); };
  return { rows, total, page, pages, setPage, loading, filters, apply, range };
}

export function FilterBar({ list, placeholder, statuses, dates, types = true, testId }: {
  list: { filters: ListFilters; apply: (p: Partial<ListFilters>) => void; total: number; range: { from?: string; to?: string } };
  placeholder: string;
  statuses?: { value: string; label: string }[];
  dates?: boolean;
  types?: boolean;
  testId?: string;
}) {
  const [text, setText] = useState(list.filters.search);
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2.5" data-testid={testId}>
      <div className="relative min-w-[200px] flex-1">
        <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={text}
          onChange={(e) => { setText(e.target.value); if (!e.target.value) list.apply({ search: "" }); }}
          onKeyDown={(e) => { if (e.key === "Enter") list.apply({ search: text.trim() }); }}
          placeholder={`${placeholder} — press Enter`}
          className="h-8 w-full pl-7.5 text-[13px]"
          data-testid={testId ? `${testId}-search` : undefined}
        />
      </div>
      {types && (
        <Combobox
          value={list.filters.type || "all"}
          onChange={(v) => list.apply({ type: v && v !== "all" ? v : "" })}
          options={[
            { value: "all", label: "All types" },
            { value: "agent", label: "Agents" },
            { value: "automation", label: "Automations" },
            { value: "chatbot", label: "Chatbots" },
          ]}
          className="w-auto min-w-[150px]"
        />
      )}
      {statuses && (
        <Combobox
          value={list.filters.status || "all"}
          onChange={(v) => list.apply({ status: v && v !== "all" ? v : "" })}
          options={[{ value: "all", label: "All status" }, ...statuses]}
          className="w-auto min-w-[150px]"
        />
      )}
      {dates && (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Input type="date" value={list.filters.from || list.range.from || ""} onChange={(e) => list.apply({ from: e.target.value })}
            className="h-8 w-[140px] text-[13px]" aria-label="From date" data-testid={testId ? `${testId}-from` : undefined} />
          to
          <Input type="date" value={list.filters.to || list.range.to || ""} onChange={(e) => list.apply({ to: e.target.value })}
            className="h-8 w-[140px] text-[13px]" aria-label="To date" data-testid={testId ? `${testId}-to` : undefined} />
        </div>
      )}
      <span className="ml-auto text-xs text-muted-foreground">{list.total} result{list.total === 1 ? "" : "s"}</span>
    </div>
  );
}

export function Pager({ page, pages, setPage }: { page: number; pages: number; setPage: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-end gap-2 border-t px-4 py-2.5 text-xs text-muted-foreground">
      Page {page} of {pages}
      <Button variant="outline" size="icon-sm" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page"><ChevronLeft size={14} /></Button>
      <Button variant="outline" size="icon-sm" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Next page"><ChevronRight size={14} /></Button>
    </div>
  );
}

export function ListCard({ id, title, subtitle, action, children }: {
  id?: string; title: string; subtitle?: string; action?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <section id={id} className="mb-6 scroll-mt-20" data-testid={id}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function TableShell({ loading, empty, colSpan, children, footer }: {
  loading: boolean; empty: React.ReactNode | null; colSpan: number; children: React.ReactNode; footer?: React.ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="overflow-x-auto">
        <Table>
          {children}
          {(loading || empty) && (
            <TableBody>
              <TableRow>
                <TableCell colSpan={colSpan} className="py-10 text-center text-sm text-muted-foreground">
                  {loading ? <Loader2 size={18} className="mx-auto animate-spin" /> : empty}
                </TableCell>
              </TableRow>
            </TableBody>
          )}
        </Table>
      </div>
      {footer}
    </div>
  );
}
export { Table, TableBody, TableCell, TableHead, TableHeader, TableRow };

// Opens an issued invoice PDF (owner or admin).
export async function openInvoice(id: string) {
  try {
    const res = await api.get(`/billing/${id}/invoice`, { responseType: "blob" });
    const url = URL.createObjectURL(res.data);
    window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    toast.error("Couldn't open the invoice");
  }
}
export { Download };
