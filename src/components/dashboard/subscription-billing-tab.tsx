"use client";

// The Billing tab of any subscription — a chatbot or an agent/automation.
// Same manual bank-transfer flow everywhere: the admin sets the price, the
// customer transfers and sends the reference ("I've paid"), the admin
// confirms, an invoice is issued (downloadable here).
//   chatbots:            basePath "/chatbots/<id>",     pricing via PUT
//   agents/automations:  basePath "/userservices/<id>", pricing via PATCH

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Clock, Copy, DollarSign, Download, FileText, Loader2, Mail, Save } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export interface SubscriptionBilling {
  setupFee: number;
  monthlyFee: number;
  currency: string;
  status: string;
  tier: "basic" | "pro" | "custom";
  trialEndsAt?: string;
  setupPaidAt?: string;
  nextBillingDate?: string;
  notes?: string;
}

interface BillingRecord {
  _id: string;
  amount: number;
  currency: string;
  status: string;
  description: string;
  billingDate: string;
  invoiceNumber?: string;
}

type Kind = "setup" | "monthly" | "upgrade";

export const BANK_DETAILS = {
  bankName: "Emirates NBD",
  accountName: "Fahad Abdul Faheem",
  accountNumber: "1015821777301",
  iban: "AE720260001015821777301",
  swiftCode: "EBILAEAD",
};

const STATUS_LABEL: Record<string, string> = {
  trial: "Trial", awaiting_setup_payment: "Awaiting Setup Payment", active: "Active",
  past_due: "Past Due", suspended: "Suspended", cancelled: "Cancelled",
};
const STATUS_COLOR: Record<string, string> = {
  trial: "#f59e0b", awaiting_setup_payment: "#ef4444", active: "#22c55e",
  past_due: "#ef4444", suspended: "#6b7280", cancelled: "#6b7280",
};
const TIER_COLOR: Record<string, string> = { basic: "#6b7280", pro: "#7c3aed", custom: "#f59e0b" };

const fieldLabel = (text: string) => <Label className="mb-1.5 block text-xs font-medium text-muted-foreground">{text}</Label>;

const copyText = async (text: string, label: string) => {
  try { await navigator.clipboard.writeText(text); toast.success(`${label} copied`); } catch { toast.error("Failed to copy"); }
};

// Invoices need the auth header, so not a plain link.
async function downloadInvoice(record: BillingRecord) {
  try {
    const res = await api.get(`/billing/${record._id}/invoice`, { responseType: "blob" });
    const url = URL.createObjectURL(res.data);
    const a = document.createElement("a");
    a.href = url;
    a.download = `LogicMate-Invoice-${record.invoiceNumber}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  } catch {
    toast.error("Couldn't download the invoice");
  }
}

function Section({ title, icon: Icon, children }: { title: string; icon: any; children: React.ReactNode }) {
  return (
    <div className="mb-4 overflow-hidden rounded-xl border bg-card">
      <div className="flex items-center gap-2.5 border-b px-5 py-4">
        <Icon size={15} color="#a78bfa" />
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      </div>
      <div className="p-5">{children}</div>
    </div>
  );
}

function BankDetails() {
  return (
    <div className="mb-1 flex flex-col gap-2">
      {Object.entries(BANK_DETAILS).map(([key, value]) => (
        <div key={key} className="flex items-center justify-between rounded-md border bg-background px-3 py-2.25">
          <div>
            <p className="text-[10px] text-muted-foreground capitalize">{key.replace(/([A-Z])/g, " $1").trim()}</p>
            <p className="font-mono text-[13px] font-semibold text-foreground">{value}</p>
          </div>
          <button onClick={() => copyText(value, key)} className="flex size-7 items-center justify-center rounded-md border text-muted-foreground" aria-label={`Copy ${key}`}>
            <Copy size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function SubscriptionBillingTab({ basePath, pricingMethod, isAdmin, upgradeBlurb, onBillingChange }: {
  basePath: string;
  pricingMethod: "put" | "patch";
  isAdmin: boolean;
  // What Pro adds for this service, shown on the customer's upgrade card.
  upgradeBlurb: string;
  onBillingChange?: (b: SubscriptionBilling) => void;
}) {
  const [billing, setBilling] = useState<SubscriptionBilling | null>(null);
  const [history, setHistory] = useState<BillingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [pricingForm, setPricingForm] = useState({ setupFee: "0", monthlyFee: "0", currency: "USD", trialEndsAt: "", notes: "", tier: "basic" as SubscriptionBilling["tier"] });
  const [pricingSaving, setPricingSaving] = useState(false);
  const [confirming, setConfirming] = useState<Kind | null>(null);
  const [payKind, setPayKind] = useState<"setup" | "monthly">("monthly");
  const [ref, setRef] = useState("");
  const [notes, setNotes] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgradeRef, setUpgradeRef] = useState("");
  const [upgradeNotes, setUpgradeNotes] = useState("");
  const [upgradeSending, setUpgradeSending] = useState(false);
  const [upgradeSent, setUpgradeSent] = useState(false);

  const apply = (b?: SubscriptionBilling) => {
    if (!b) return;
    setBilling(b);
    onBillingChange?.(b);
    setPricingForm({
      setupFee: String(b.setupFee ?? 0), monthlyFee: String(b.monthlyFee ?? 0), currency: b.currency || "USD",
      trialEndsAt: b.trialEndsAt ? b.trialEndsAt.slice(0, 10) : "", notes: b.notes || "", tier: b.tier || "basic",
    });
  };

  const load = async () => {
    try {
      const res = await api.get(`${basePath}/billing`);
      const data = res.data?.data || res.data;
      apply(data.billing);
      setHistory(data.history || []);
    } catch {
      toast.error("Failed to load billing info");
    }
    setLoading(false);
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [basePath]);

  const savePricing = async () => {
    setPricingSaving(true);
    try {
      const body = {
        setupFee: Number(pricingForm.setupFee) || 0, monthlyFee: Number(pricingForm.monthlyFee) || 0,
        currency: pricingForm.currency, trialEndsAt: pricingForm.trialEndsAt || undefined,
        notes: pricingForm.notes, tier: pricingForm.tier,
      };
      const res = pricingMethod === "put" ? await api.put(`${basePath}/pricing`, body) : await api.patch(`${basePath}/pricing`, body);
      apply(res.data?.data?.billing || res.data?.billing);
      toast.success("Pricing saved");
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Failed to save pricing");
    }
    setPricingSaving(false);
  };

  const confirmPayment = async (kind: Kind) => {
    setConfirming(kind);
    try {
      const res = await api.post(`${basePath}/confirm-payment`, { kind });
      apply(res.data?.data?.billing || res.data?.billing);
      toast.success(kind === "setup" ? "Setup payment confirmed" : kind === "upgrade" ? "Upgraded to Pro" : "Monthly payment confirmed");
      load();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Failed to confirm payment");
    }
    setConfirming(null);
  };

  const notify = async (kind: Kind, transactionRef: string, note: string, done: () => void, setBusy: (v: boolean) => void) => {
    if (!transactionRef.trim()) { toast.error("Enter your transaction reference"); return; }
    setBusy(true);
    try {
      await api.post(`${basePath}/notify-payment`, { kind, transactionRef: transactionRef.trim(), notes: note });
      done();
      toast.success(kind === "upgrade"
        ? "Upgrade request sent — we'll confirm and switch you to Pro within 24 hours"
        : "Payment notification sent — we'll verify and activate within 24 hours");
      load();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Failed to send. Email billing@logicmate.io directly.");
    }
    setBusy(false);
  };

  if (loading) return <div className="p-15 text-center"><Loader2 size={22} className="mx-auto animate-spin text-primary" /></div>;
  if (!billing) return <p className="p-6 text-center text-sm text-muted-foreground">Billing information isn&apos;t available right now.</p>;

  const statusColor = STATUS_COLOR[billing.status] || "#6b7280";
  const setupOwed = (billing.setupFee || 0) > 0 && !billing.setupPaidAt && billing.status !== "active";
  const monthlyActive = (billing.monthlyFee || 0) > 0;
  const kindOptions = [setupOwed && "setup", monthlyActive && "monthly"].filter(Boolean) as ("setup" | "monthly")[];
  const activeKind = kindOptions.includes(payKind) ? payKind : kindOptions[0];

  return (
    <div data-testid="subscription-billing">
      {/* Status */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-5 py-4.5">
        <div className="flex items-center gap-2.5">
          <DollarSign size={16} color="#a78bfa" />
          <div>
            <p className="text-sm font-semibold text-foreground">Billing Status</p>
            <p className="text-[11px] text-muted-foreground">
              {billing.currency} {billing.monthlyFee}/mo{billing.setupFee ? ` · ${billing.currency} ${billing.setupFee} setup` : ""}
              {billing.status === "trial" && billing.trialEndsAt ? ` · trial ends ${new Date(billing.trialEndsAt).toLocaleDateString()}` : ""}
              {billing.status === "active" && billing.nextBillingDate ? ` · next payment ${new Date(billing.nextBillingDate).toLocaleDateString()}` : ""}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full border px-2.5 py-1.5 text-xs font-bold capitalize"
            style={{ background: `${TIER_COLOR[billing.tier]}18`, color: TIER_COLOR[billing.tier], borderColor: `${TIER_COLOR[billing.tier]}30` }}>
            {billing.tier === "custom" ? "Custom" : billing.tier === "pro" ? "Pro" : "Basic"} plan
          </span>
          <span className="rounded-full border px-3 py-1.5 text-xs font-bold"
            style={{ background: `${statusColor}18`, color: statusColor, borderColor: `${statusColor}30` }}>
            {STATUS_LABEL[billing.status] || billing.status}
          </span>
        </div>
      </div>

      {/* Customer: request Pro */}
      {!isAdmin && billing.tier === "basic" && (
        <Section title="Upgrade to Pro" icon={DollarSign}>
          {upgradeSent ? (
            <div className="rounded-lg border border-[#22c55e]/20 bg-[#22c55e]/[0.08] p-6 text-center">
              <CheckCircle2 size={28} className="mx-auto mb-2.5 text-[#22c55e]" />
              <p className="mb-1 text-sm font-semibold text-[#22c55e]">Upgrade request sent</p>
              <p className="text-xs text-muted-foreground">We&apos;ll verify and switch you to Pro within 24 hours.</p>
            </div>
          ) : !upgradeOpen ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">{upgradeBlurb} Pay by bank transfer, tell us the reference, and we switch your plan.</p>
              <Button size="sm" onClick={() => setUpgradeOpen(true)} className="shrink-0">Request upgrade</Button>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              <BankDetails />
              <div>{fieldLabel("Transaction Reference *")}<Input value={upgradeRef} onChange={(e) => setUpgradeRef(e.target.value)} placeholder="e.g. TXN123456789" maxLength={120} /></div>
              <div>{fieldLabel("Notes (optional)")}<Textarea rows={2} value={upgradeNotes} onChange={(e) => setUpgradeNotes(e.target.value)} maxLength={1000} /></div>
              <Button onClick={() => notify("upgrade", upgradeRef, upgradeNotes, () => setUpgradeSent(true), setUpgradeSending)} disabled={upgradeSending} className="gap-2">
                <Mail size={14} /> {upgradeSending ? "Sending..." : "Notify us — I've paid for the upgrade"}
              </Button>
            </div>
          )}
        </Section>
      )}

      {/* Admin: price + confirm */}
      {isAdmin && (
        <Section title="Set Pricing (admin only)" icon={DollarSign}>
          <p className="mb-4 text-xs text-muted-foreground">Priced per deal — the customer sees these amounts once saved.</p>
          <div className="mb-3.5">
            {fieldLabel("Plan")}
            <div className="flex gap-2">
              {(["basic", "pro", "custom"] as const).map((t) => (
                <button key={t} onClick={() => setPricingForm((f) => ({ ...f, tier: t }))}
                  className={cn("flex-1 rounded-lg border-[1.5px] py-2 text-[13px] font-semibold capitalize",
                    pricingForm.tier === t ? "border-primary bg-primary/10 text-[#a78bfa]" : "bg-background text-foreground")}>
                  {t}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            <div>{fieldLabel("Setup Fee (one-time)")}<Input type="number" min="0" value={pricingForm.setupFee} onChange={(e) => setPricingForm((f) => ({ ...f, setupFee: e.target.value }))} /></div>
            <div>{fieldLabel("Monthly Fee")}<Input type="number" min="0" value={pricingForm.monthlyFee} onChange={(e) => setPricingForm((f) => ({ ...f, monthlyFee: e.target.value }))} /></div>
            <div>{fieldLabel("Currency")}<Input value={pricingForm.currency} onChange={(e) => setPricingForm((f) => ({ ...f, currency: e.target.value }))} placeholder="e.g. USD" /></div>
          </div>
          <div className="mt-3.5">{fieldLabel("Trial Ends")}<Input type="date" value={pricingForm.trialEndsAt} onChange={(e) => setPricingForm((f) => ({ ...f, trialEndsAt: e.target.value }))} className="max-w-[220px]" /></div>
          <div className="mt-3.5">{fieldLabel("Internal Notes (deal terms, not shown to customer)")}<Textarea rows={2} value={pricingForm.notes} onChange={(e) => setPricingForm((f) => ({ ...f, notes: e.target.value }))} /></div>
          <div className="mt-2 flex justify-end">
            <Button onClick={savePricing} disabled={pricingSaving} className="gap-2">
              {pricingSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} {pricingSaving ? "Saving..." : "Save Pricing"}
            </Button>
          </div>
          <div className="mt-4.5 flex flex-col gap-2.5 border-t pt-4.5 sm:flex-row">
            {([["setup", "Confirm Setup Payment Received", !setupOwed], ["monthly", "Confirm Monthly Payment Received", !monthlyActive]] as const).map(([k, label, disabled]) => (
              <Button key={k} variant="outline" onClick={() => confirmPayment(k)} disabled={confirming === k || disabled}
                className="flex-1 gap-1.5 whitespace-normal border-[#22c55e]/30 bg-[#22c55e]/[0.08] text-[#22c55e] hover:bg-[#22c55e]/[0.15] hover:text-[#22c55e]">
                {confirming === k ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />} {label}
              </Button>
            ))}
            {billing.tier === "basic" && (
              <Button variant="outline" onClick={() => confirmPayment("upgrade")} disabled={confirming === "upgrade"}
                className="flex-1 gap-1.5 whitespace-normal border-primary/30 bg-primary/[0.08] text-[#a78bfa] hover:bg-primary/[0.15] hover:text-[#a78bfa]">
                {confirming === "upgrade" ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />} Confirm Pro Upgrade
              </Button>
            )}
          </div>
        </Section>
      )}

      {/* Customer: pay */}
      {!isAdmin && activeKind && (
        <Section title="Payment" icon={Clock}>
          {sent ? (
            <div className="rounded-lg border border-[#22c55e]/20 bg-[#22c55e]/[0.08] p-6 text-center">
              <CheckCircle2 size={28} className="mx-auto mb-2.5 text-[#22c55e]" />
              <p className="mb-1 text-sm font-semibold text-[#22c55e]">Payment notification sent</p>
              <p className="text-xs text-muted-foreground">We&apos;ll verify and activate within 24 hours.</p>
            </div>
          ) : (
            <>
              <div className="mb-4 flex gap-2">
                {kindOptions.map((k) => (
                  <button key={k} onClick={() => setPayKind(k)}
                    className={cn("flex-1 rounded-lg border-2 px-3 py-2 text-[12.5px] font-semibold",
                      activeKind === k ? "border-primary bg-primary/[0.08] text-[#a78bfa]" : "border-border bg-transparent text-foreground")}>
                    {k === "setup" ? `Setup Fee — ${billing.currency} ${billing.setupFee}` : `Monthly — ${billing.currency} ${billing.monthlyFee}`}
                  </button>
                ))}
              </div>
              <div className="mb-4"><BankDetails /></div>
              <div className="flex flex-col gap-2.5">
                <div>{fieldLabel("Transaction Reference *")}<Input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="e.g. TXN123456789" maxLength={120} /></div>
                <div>{fieldLabel("Notes (optional)")}<Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} /></div>
                <Button onClick={() => notify(activeKind, ref, notes, () => setSent(true), setSending)} disabled={sending} className="gap-2">
                  <Mail size={14} /> {sending ? "Sending..." : "Notify us — I've paid"}
                </Button>
              </div>
            </>
          )}
        </Section>
      )}

      {/* History + invoices */}
      <Section title="Billing History" icon={FileText}>
        {history.length === 0 ? (
          <p className="p-5 text-center text-[13px] text-muted-foreground">No billing records yet.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {history.map((h) => (
              <div key={h._id} className="flex items-center justify-between gap-2.5 rounded-lg border bg-background px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="overflow-hidden text-ellipsis whitespace-nowrap text-[13px] text-foreground">{h.description}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {new Date(h.billingDate).toLocaleDateString()}{h.invoiceNumber && <> · Invoice {h.invoiceNumber}</>}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                  {h.invoiceNumber && (
                    <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-[11px]" onClick={() => downloadInvoice(h)}>
                      <Download size={12} /> Invoice
                    </Button>
                  )}
                  <span className="text-[13px] font-bold text-foreground">{h.currency} {h.amount}</span>
                  <span className="rounded-full px-2 py-0.5 text-[10px] font-bold"
                    style={{ background: h.status === "paid" ? "rgba(34,197,94,0.12)" : "rgba(245,158,11,0.12)", color: h.status === "paid" ? "#22c55e" : "#f59e0b" }}>
                    {h.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </Section>
    </div>
  );
}
