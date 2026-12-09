"use client";

// Dashboard home. Customer: getting-started card (until the first service),
// stat cards, "My services" and "Billing per service" tables. Admin: stat
// cards, customer subscriptions, newest users, invoices & payments.
// Numbers come from GET /dashboard/my/* and GET /dashboard/admin/*.

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuthStore } from "@/store/auth.store";
import { api } from "@/lib/api";
import {
  CalendarClock, CreditCard, Loader2, FileText, Key, LayoutGrid, Package, Receipt, Users, Wallet,
} from "lucide-react";
import { TrialBanner } from "./trial-banner";
import {
  FilterBar, ListCard, Pager, StatCard, StatusPill, TableBody, TableCell, TableHead, TableHeader, TableRow, TableShell,
  TypePill, fmtDate, money, moneyList, openInvoice, usePagedList, Download,
} from "./dashboard-lists";
import { Button } from "@/components/ui/button";

const SERVICE_STATUSES = [
  { value: "trial", label: "Trial" },
  { value: "active", label: "Active" },
  { value: "past_due", label: "Payment due" },
  { value: "suspended", label: "Suspended" },
  { value: "cancelled", label: "Cancelled" },
];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const tierLabel = (t: string) => (t === "pro" ? "Pro" : t === "custom" ? "Custom" : "Basic");

export function DashboardOverview() {
  const { user } = useAuthStore();
  const isAdmin = user?.role === "admin";
  const hour = new Date().getHours();
  const daypart = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const firstName = user?.name?.split(" ")[0] || "there";
  // The signed-in user lives in the browser (localStorage), so the server
  // render can't know who it is: render after mount to avoid a mismatch.
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  if (!mounted) return <div className="p-15 text-center"><Loader2 size={24} className="mx-auto animate-spin text-primary" /></div>;

  return (
    <div>
      <TrialBanner />
      {isAdmin ? <AdminDashboard daypart={daypart} firstName={firstName} /> : <CustomerDashboard daypart={daypart} firstName={firstName} />}
    </div>
  );
}

// ═══ Customer ════════════════════════════════════════════════════════════

interface MySummary {
  services: { total: number; agents: number; automations: number; chatbots: number };
  monthlyFees: { currency: string; amount: number }[];
  paidThisMonth: { currency: string; amount: number }[];
  pendingPayments: number;
  apiKeys: number;
  nextPayment: { name: string; date: string; trial: boolean; amount: number; currency: string; link: string } | null;
}

function CustomerDashboard({ daypart, firstName }: { daypart: string; firstName: string }) {
  const [s, setS] = useState<MySummary | null>(null);
  useEffect(() => { api.get("/dashboard/my/summary").then((r) => setS(r.data)).catch(() => setS(null)); }, []);
  const loading = !s;
  const noServices = !!s && s.services.total === 0;

  return (
    <>
      {noServices && <GettingStarted daypart={daypart} firstName={firstName} />}
      {s && !noServices && (
        <div className="mb-6">
          <h1 className="mb-1 text-xl font-bold text-foreground">{daypart}, {firstName}. Welcome back!</h1>
          <p className="text-sm text-muted-foreground">Here&apos;s your account at a glance.</p>
        </div>
      )}

      <div className="mb-7 grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard testId="stat-services" label="My services" icon={Package} color="#7c3aed" loading={loading} href="/dashboard/modules"
          value={s?.services.total ?? 0}
          sub={s && `${plural(s.services.agents, "agent")} · ${plural(s.services.automations, "automation")} · ${plural(s.services.chatbots, "chatbot")}`} />
        <StatCard testId="stat-fees" label="Monthly billing" icon={Wallet} color="#f59e0b" loading={loading} href="#billing"
          value={s ? `${moneyList(s.monthlyFees)} / mo` : ""}
          sub={s && <>All services together (free trials included at their price after the trial).<br />Paid this month: {moneyList(s.paidThisMonth)}{s.pendingPayments ? ` · ${plural(s.pendingPayments, "payment")} awaiting confirmation` : ""}</>} />
        <StatCard testId="stat-keys" label="API keys" icon={Key} color="#0ea5e9" loading={loading} href="/dashboard/api-keys"
          value={s?.apiKeys ?? 0} sub="Your own AI keys — your services use them, so you pay the AI provider directly." />
        <StatCard testId="stat-next" label="Next payment" icon={CalendarClock} color="#16a34a" loading={loading} href={s?.nextPayment?.link ? `${s.nextPayment.link}?tab=billing` : undefined}
          value={s?.nextPayment ? fmtDate(s.nextPayment.date) : "—"}
          sub={s && (s.nextPayment
            ? <>{s.nextPayment.name}: {money(s.nextPayment.amount, s.nextPayment.currency)}{s.nextPayment.trial ? " when the free trial ends" : ""}</>
            : "Nothing due.")} />
      </div>

      <MyServicesTable />
      <MyBillingTable />
    </>
  );
}

function GettingStarted({ daypart, firstName }: { daypart: string; firstName: string }) {
  const steps = [
    { step: 1, title: "Add your AI key", desc: "Add an OpenAI, Claude or Gemini key. Your services use your own key, so you pay the AI provider directly — we never charge for AI use.", href: "/dashboard/api-keys", cta: "Add a key", color: "#f59e0b" },
    { step: 2, title: "Pick a service", desc: "Browse chatbots, agents and automations, choose Basic or Pro and start a 30-day free trial — no card needed.", href: "/dashboard/services", cta: "Browse services", color: "#7c3aed" },
    { step: 3, title: "Set it up in My Services", desc: "Open the service in My Services: add your details, knowledge or documents, then switch it on. Each service has its own setup guide.", href: "/dashboard/modules", cta: "Go to My Services", color: "#16a34a" },
  ];
  return (
    <div className="mb-6 overflow-hidden rounded-2xl border border-primary/20 bg-gradient-to-br from-primary/[0.07] via-primary/[0.03] to-transparent" data-testid="getting-started">
      <div className="p-6 sm:p-8">
        <div className="mb-6 flex items-center gap-3.5">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-2xl">🚀</div>
          <div>
            <h2 className="text-lg font-bold text-foreground">{daypart}, {firstName}. Welcome to LogicMate!</h2>
            <p className="text-sm text-muted-foreground">Get your first service running in three steps.</p>
          </div>
        </div>
        <div className="mb-6 grid grid-cols-1 gap-3.5 sm:grid-cols-3">
          {steps.map((item) => (
            <div key={item.step} className="flex flex-col rounded-xl border bg-card p-4">
              <div className="mb-3 flex size-7 items-center justify-center rounded-full text-xs font-bold"
                style={{ background: `${item.color}15`, border: `1px solid ${item.color}30`, color: item.color }}>
                {item.step}
              </div>
              <p className="mb-1 text-sm font-semibold text-foreground">{item.title}</p>
              <p className="mb-4 flex-1 text-xs leading-relaxed text-muted-foreground">{item.desc}</p>
              <Link href={item.href} className="text-xs font-semibold no-underline" style={{ color: item.color }}>{item.cta} →</Link>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {[
            { emoji: "💬", text: "Ready-made chatbots" },
            { emoji: "🤖", text: "AI agents & automations" },
            { emoji: "🔑", text: "Your own AI keys" },
            { emoji: "📧", text: "Email alerts & reminders" },
            { emoji: "🆓", text: "30-day free trial" },
          ].map((item) => (
            <span key={item.text} className="inline-flex items-center gap-1.5 rounded-full border bg-background px-3 py-1.5 text-xs text-muted-foreground">
              <span>{item.emoji}</span>{item.text}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

interface MyServiceRow { _id: string; name: string; type: string; status: string; tier: string; isFreeForever: boolean; live: boolean; nextPayment: string | null; createdAt: string; link: string }

function MyServicesTable() {
  const router = useRouter();
  const list = usePagedList<MyServiceRow>("/dashboard/my/services");
  return (
    <ListCard id="my-services" title="My services" subtitle="Click a service to open it."
      action={<Button size="sm" variant="outline" nativeButton={false} render={<Link href="/dashboard/services" />}>+ Add a service</Button>}>
      <FilterBar list={list} placeholder="Search by name" statuses={SERVICE_STATUSES} testId="my-services-filter" />
      <TableShell loading={list.loading} colSpan={6}
        empty={!list.loading && !list.rows.length ? (list.filters.search || list.filters.type || list.filters.status ? "No services match." : <>No services yet — <Link href="/dashboard/services" className="text-primary">browse services</Link> to start a free trial.</>) : null}
        footer={<Pager page={list.page} pages={list.pages} setPage={list.setPage} />}>
        <TableHeader>
          <TableRow>
            <TableHead>Service</TableHead><TableHead>Type</TableHead><TableHead>Plan</TableHead><TableHead>Status</TableHead>
            <TableHead>Next payment</TableHead><TableHead>Added</TableHead>
          </TableRow>
        </TableHeader>
        {!list.loading && !!list.rows.length && (
          <TableBody>
            {list.rows.map((r) => (
              <TableRow key={r._id} className="cursor-pointer" onClick={() => router.push(r.link)} data-testid="my-service-row">
                <TableCell className="font-medium"><Link href={r.link} className="text-foreground no-underline hover:text-primary" onClick={(e) => e.stopPropagation()}>{r.name}</Link></TableCell>
                <TableCell><TypePill type={r.type} /></TableCell>
                <TableCell>{r.isFreeForever ? "Free" : tierLabel(r.tier)}</TableCell>
                <TableCell><StatusPill status={r.status} /></TableCell>
                <TableCell>{fmtDate(r.nextPayment)}</TableCell>
                <TableCell className="text-muted-foreground">{fmtDate(r.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        )}
      </TableShell>
    </ListCard>
  );
}

interface MyBillingRow { _id: string; name: string; type: string; status: string; tier: string; isFreeForever: boolean; monthlyFee: number; currency: string; paidInRange: number; paidTotal: number; pending: number; lastPaidAt: string | null; nextPayment: string | null; link: string }

function MyBillingTable() {
  const router = useRouter();
  const list = usePagedList<MyBillingRow>("/dashboard/my/billing");
  return (
    <ListCard id="billing" title="Billing per service" subtitle="What each service costs a month and what you paid in the dates you pick (this month by default)."
      action={<Link href="/dashboard/billing" className="text-xs font-medium text-primary no-underline">All payments & invoices →</Link>}>
      <FilterBar list={list} placeholder="Search by name" dates testId="my-billing-filter" />
      <TableShell loading={list.loading} colSpan={7}
        empty={!list.loading && !list.rows.length ? "No services match." : null}
        footer={<Pager page={list.page} pages={list.pages} setPage={list.setPage} />}>
        <TableHeader>
          <TableRow>
            <TableHead>Service</TableHead><TableHead>Plan</TableHead><TableHead>Monthly price</TableHead>
            <TableHead>Paid {list.range.from ? `${fmtDate(list.range.from)} – ${fmtDate(list.range.to)}` : "in period"}</TableHead>
            <TableHead>Awaiting confirmation</TableHead><TableHead>Next payment</TableHead><TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        {!list.loading && !!list.rows.length && (
          <TableBody>
            {list.rows.map((r) => (
              <TableRow key={r._id} className="cursor-pointer" onClick={() => router.push(r.link)} data-testid="my-billing-row">
                <TableCell className="font-medium">
                  <Link href={r.link} className="text-foreground no-underline hover:text-primary" onClick={(e) => e.stopPropagation()}>{r.name}</Link>
                  <div className="mt-0.5"><TypePill type={r.type} /></div>
                </TableCell>
                <TableCell>{r.isFreeForever ? "Free" : tierLabel(r.tier)}</TableCell>
                <TableCell>{r.isFreeForever ? "Free" : `${money(r.monthlyFee, r.currency)} / mo`}</TableCell>
                <TableCell>{money(r.paidInRange, r.currency)}</TableCell>
                <TableCell>{r.pending ? money(r.pending, r.currency) : "—"}</TableCell>
                <TableCell>{fmtDate(r.nextPayment)}</TableCell>
                <TableCell><StatusPill status={r.status} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        )}
      </TableShell>
    </ListCard>
  );
}

// ═══ Admin ═══════════════════════════════════════════════════════════════

interface AdminSummary {
  users: { total: number; active: number; inactive: number; trial: number };
  services: { total: number; agents: number; automations: number; chatbots: number };
  billing: { expectedThisMonth: { currency: string; amount: number }[]; receivedThisMonth: { currency: string; amount: number }[]; awaitingConfirmation: { currency: string; amount: number }[]; awaitingCount: number };
  documents: { tracked: number; files: number };
  invoices: { total: number; awaiting: number };
}

function AdminDashboard({ daypart, firstName }: { daypart: string; firstName: string }) {
  const [s, setS] = useState<AdminSummary | null>(null);
  useEffect(() => { api.get("/dashboard/admin/summary").then((r) => setS(r.data)).catch(() => setS(null)); }, []);
  const loading = !s;
  return (
    <>
      {/* After load only: the name and time of day come from the browser, not the server render. */}
      <div className="mb-6 min-h-[52px]">
        {s && <>
          <h1 className="mb-1 text-xl font-bold text-foreground">{daypart}, {firstName} 👋</h1>
          <p className="text-sm text-muted-foreground">Platform overview — customers, services, billing and invoices.</p>
        </>}
      </div>

      <div className="mb-7 grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard testId="stat-users" label="Customers" icon={Users} color="#3b82f6" loading={loading} href="/dashboard/users"
          value={s?.users.total ?? 0}
          sub={s && `${s.users.active} active · ${s.users.inactive} inactive · ${s.users.trial} on trial`} />
        <StatCard testId="stat-catalog" label="Services in the catalog" icon={LayoutGrid} color="#7c3aed" loading={loading} href="/dashboard/cms-modules"
          value={s?.services.total ?? 0}
          sub={s && `${plural(s.services.agents, "agent")} · ${plural(s.services.automations, "automation")} · ${plural(s.services.chatbots, "chatbot")}`} />
        <StatCard testId="stat-billing" label="Billing this month" icon={Wallet} color="#f59e0b" loading={loading} href="#invoices"
          value={s ? moneyList(s.billing.expectedThisMonth) : ""}
          sub={s && <>Expected from paying customers and trials ending this month.<br />Received: {moneyList(s.billing.receivedThisMonth)}{s.billing.awaitingCount ? ` · ${plural(s.billing.awaitingCount, "payment")} to confirm` : ""}</>} />
        <StatCard testId="stat-documents" label="Documents" icon={FileText} color="#0ea5e9" loading={loading}
          value={s?.documents.tracked ?? 0}
          sub={s && `tracked in Document Trackers · ${plural(s.documents.files, "file")} in customers' documents`} />
        <StatCard testId="stat-invoices" label="Invoices" icon={Receipt} color="#16a34a" loading={loading} href="#invoices"
          value={s?.invoices.total ?? 0}
          sub={s && (s.invoices.awaiting ? `${plural(s.invoices.awaiting, "payment")} awaiting your confirmation` : "Nothing to confirm")} />
      </div>

      <AdminSubscriptionsTable />
      <AdminUsersTable />
      <AdminInvoicesTable />
    </>
  );
}

interface SubRow { _id: string; name: string; type: string; status: string; tier: string; monthlyFee: number; currency: string; isFreeForever: boolean; user: { name: string; email: string } | null; nextPayment: string | null; createdAt: string; link: string }

function AdminSubscriptionsTable() {
  const router = useRouter();
  const list = usePagedList<SubRow>("/dashboard/admin/subscriptions");
  return (
    <ListCard id="subscriptions" title="Customer subscriptions" subtitle="Who subscribed to what, its status and monthly price. Click a row to open the service."
      action={<Link href="/dashboard/customer-services" className="text-xs font-medium text-primary no-underline">Customer Services →</Link>}>
      <FilterBar list={list} placeholder="Search service, customer or email" statuses={SERVICE_STATUSES} testId="admin-subs-filter" />
      <TableShell loading={list.loading} colSpan={7}
        empty={!list.loading && !list.rows.length ? "No subscriptions match." : null}
        footer={<Pager page={list.page} pages={list.pages} setPage={list.setPage} />}>
        <TableHeader>
          <TableRow>
            <TableHead>Customer</TableHead><TableHead>Service</TableHead><TableHead>Plan</TableHead><TableHead>Monthly price</TableHead>
            <TableHead>Status</TableHead><TableHead>Next payment</TableHead><TableHead>Since</TableHead>
          </TableRow>
        </TableHeader>
        {!list.loading && !!list.rows.length && (
          <TableBody>
            {list.rows.map((r) => (
              <TableRow key={r._id} className="cursor-pointer" onClick={() => router.push(r.link)} data-testid="admin-sub-row">
                <TableCell>
                  <div className="font-medium text-foreground">{r.user?.name || "—"}</div>
                  <div className="text-xs text-muted-foreground">{r.user?.email}</div>
                </TableCell>
                <TableCell>
                  <Link href={r.link} className="font-medium text-foreground no-underline hover:text-primary" onClick={(e) => e.stopPropagation()}>{r.name}</Link>
                  <div className="mt-0.5"><TypePill type={r.type} /></div>
                </TableCell>
                <TableCell>{r.isFreeForever ? "Free forever" : tierLabel(r.tier)}</TableCell>
                <TableCell>{r.isFreeForever ? "—" : `${money(r.monthlyFee, r.currency)} / mo`}</TableCell>
                <TableCell><StatusPill status={r.status} /></TableCell>
                <TableCell>{fmtDate(r.nextPayment)}</TableCell>
                <TableCell className="text-muted-foreground">{fmtDate(r.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        )}
      </TableShell>
    </ListCard>
  );
}

interface UserRow { _id: string; name: string; email: string; status: string; plan: string; trialEndDate: string | null; verified: boolean; country: string; services: number; createdAt: string }

function AdminUsersTable() {
  const list = usePagedList<UserRow>("/dashboard/admin/users");
  return (
    <ListCard id="new-users" title="Newest customers" subtitle="Most recent sign-ups first."
      action={<Link href="/dashboard/users" className="text-xs font-medium text-primary no-underline">Manage users →</Link>}>
      <FilterBar list={list} placeholder="Search name or email" types={false} testId="admin-users-filter"
        statuses={[{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }, { value: "trial", label: "On trial" }]} />
      <TableShell loading={list.loading} colSpan={7}
        empty={!list.loading && !list.rows.length ? "No customers match." : null}
        footer={<Pager page={list.page} pages={list.pages} setPage={list.setPage} />}>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead><TableHead>Email</TableHead><TableHead>Email verified</TableHead><TableHead>Account</TableHead>
            <TableHead>Plan</TableHead><TableHead>Services</TableHead><TableHead>Joined</TableHead>
          </TableRow>
        </TableHeader>
        {!list.loading && !!list.rows.length && (
          <TableBody>
            {list.rows.map((r) => (
              <TableRow key={r._id} data-testid="admin-user-row">
                <TableCell className="font-medium">{r.name}{r.country ? <span className="ml-1 text-xs text-muted-foreground">· {r.country}</span> : null}</TableCell>
                <TableCell><a href={`mailto:${r.email}`} className="text-foreground no-underline hover:text-primary">{r.email}</a></TableCell>
                <TableCell>{r.verified ? "Yes" : <span className="text-amber-600">Not yet</span>}</TableCell>
                <TableCell><StatusPill status={r.status} /></TableCell>
                <TableCell className="capitalize">{r.plan.replace(/_/g, " ")}{r.plan === "trial" && r.trialEndDate ? <span className="text-xs text-muted-foreground"> · ends {fmtDate(r.trialEndDate)}</span> : null}</TableCell>
                <TableCell>{r.services}</TableCell>
                <TableCell className="text-muted-foreground">{fmtDate(r.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        )}
      </TableShell>
    </ListCard>
  );
}

interface InvoiceRow { _id: string; invoiceNumber: string | null; status: string; kind: string; amount: number; currency: string; date: string; serviceName: string; type: string; transactionRef: string; user: { name: string; email: string } | null; link: string | null }

function AdminInvoicesTable() {
  const list = usePagedList<InvoiceRow>("/dashboard/admin/invoices");
  return (
    <ListCard id="invoices" title="Invoices & payments" subtitle="Issued invoices and payments customers marked as sent, waiting for you to confirm (this month by default)."
      action={<Link href="/dashboard/payments" className="text-xs font-medium text-primary no-underline">Payments →</Link>}>
      <FilterBar list={list} placeholder="Search invoice no., customer, service or reference" dates testId="admin-invoices-filter"
        statuses={[{ value: "paid", label: "Paid (invoiced)" }, { value: "pending", label: "Awaiting confirmation" }]} />
      <TableShell loading={list.loading} colSpan={8}
        empty={!list.loading && !list.rows.length ? "Nothing in these dates." : null}
        footer={<Pager page={list.page} pages={list.pages} setPage={list.setPage} />}>
        <TableHeader>
          <TableRow>
            <TableHead>Invoice</TableHead><TableHead>Customer</TableHead><TableHead>Service</TableHead><TableHead>For</TableHead>
            <TableHead>Amount</TableHead><TableHead>Status</TableHead><TableHead>Date</TableHead><TableHead />
          </TableRow>
        </TableHeader>
        {!list.loading && !!list.rows.length && (
          <TableBody>
            {list.rows.map((r) => (
              <TableRow key={r._id} data-testid="admin-invoice-row">
                <TableCell className="font-medium">{r.invoiceNumber || <span className="text-muted-foreground">Ref {r.transactionRef || "—"}</span>}</TableCell>
                <TableCell>
                  <div className="text-foreground">{r.user?.name || "—"}</div>
                  <div className="text-xs text-muted-foreground">{r.user?.email}</div>
                </TableCell>
                <TableCell>
                  {r.link ? <Link href={r.link} className="text-foreground no-underline hover:text-primary">{r.serviceName}</Link> : r.serviceName}
                  <div className="mt-0.5"><TypePill type={r.type} /></div>
                </TableCell>
                <TableCell className="capitalize">{r.kind === "upgrade" ? "Upgrade to Pro" : r.kind}</TableCell>
                <TableCell>{money(r.amount, r.currency)}</TableCell>
                <TableCell><StatusPill status={r.status} /></TableCell>
                <TableCell className="text-muted-foreground">{fmtDate(r.date)}</TableCell>
                <TableCell className="text-right">
                  {r.invoiceNumber
                    ? <Button size="sm" variant="ghost" onClick={() => openInvoice(r._id)} aria-label="Open invoice PDF"><Download size={14} /> PDF</Button>
                    : r.link ? <Button size="sm" variant="outline" nativeButton={false} render={<Link href={r.link} />}><CreditCard size={14} /> Confirm</Button> : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        )}
      </TableShell>
    </ListCard>
  );
}
