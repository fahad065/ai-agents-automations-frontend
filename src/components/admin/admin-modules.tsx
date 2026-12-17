"use client";

import { useState, useEffect } from "react";
import { api } from "@/lib/api";
import {
  Plus, Pencil, Trash2, Loader2,
  CheckCircle2, XCircle, Boxes, Search,
  Info, Workflow, FileText, DollarSign, Languages,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Combobox } from "@/components/ui/combobox";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { toServiceViews, toServicePayload, serviceStatusLabel } from "@/lib/service-view";
import { UploadButton, type UploadedFile } from "@/components/ui/upload-button";
import { MediaPreview } from "@/components/ui/media-preview";
import { webPhoto } from "@/lib/web-photo";

interface HeroStat { label: string; value: string; label_ar?: string; value_ar?: string; }
interface Feature { title: string; description: string; icon: string; title_ar?: string; description_ar?: string; }
interface HowItWorksStep { step: string; title: string; description: string; title_ar?: string; description_ar?: string; }
interface FaqItem { question: string; answer: string; question_ar?: string; answer_ar?: string; }

// Arabic for list sections is edited as one textarea per section, line N
// matching English line N. Blank lines are kept (they mean "no Arabic for
// that item") so the two lists never drift out of alignment.
const arLines = (raw: string) => raw.replace(/\s+$/, "").split("\n").map(l => l.trim());
const arPair = (line?: string): [string, string] => {
  const [a, ...rest] = (line || "").split("|");
  return [a?.trim() || "", rest.join("|").trim()];
};
const toArText = (items: any[] | undefined, a: string, b: string) =>
  items?.some(i => i[a] || i[b])
    ? items.map(i => (i[a] || i[b] ? `${i[a] || ""}|${i[b] || ""}` : "")).join("\n")
    : "";
const withAr = <T,>(items: T[], raw: string, a: string, b: string): T[] => {
  const lines = arLines(raw);
  return items.map((item, i) => {
    const [x, y] = arPair(lines[i]);
    return { ...item, [a]: x || undefined, [b]: y || undefined };
  });
};
interface Testimonial { name: string; role: string; avatar: string; text: string; rating: number; }
interface PricingData { monthly: number; annual: number; features: string[]; }
interface PricingTier { key: "basic" | "pro"; monthly: number; annual: number; features: string[]; features_ar?: string[]; }

interface Module {
  _id: string;
  name: string;
  slug: string;
  description: string;
  tagline: string;
  type: string;
  pipelineType: string;
  pipelineCategory: string;
  nicheSlug: string;
  components: string[];
  icon: string;
  color: string;
  capabilities: string[];
  status: "active" | "inactive" | "coming_soon";
  sortOrder: number;
  platforms: string[];
  requiredApiKeys: string[];
  heroStats: HeroStat[];
  featureCards: Feature[];
  howItWorks: HowItWorksStep[];
  faq: FaqItem[];
  testimonials: Testimonial[];
  pricing: PricingData;
  pricingTiers?: PricingTier[];
  demoVideoUrl: string;
  brochureUrl?: string;
  thumbnailUrl?: string;
  createdAt: string;
}

// Pipeline Type = the job_type the Python job service runs for this service
// (logicmate-python-services/jobs/). Add a type here when its job is built.
const PIPELINE_TYPES = ["document_tracker", "payment_reminders", "appointment_reminders", "selftest"];


// Exact API Keys provider ids — the backend sends the customer's own key for
// each one ticked here with every run (bring-your-own-key).
const API_KEY_OPTIONS = ["openai", "anthropic", "gemini", "atlas_seedance", "elevenlabs"];


const NICHE_OPTIONS = [
  { slug: "content_social",   name: "Content & Social Media" },
  { slug: "real_estate",      name: "Real Estate" },
  { slug: "healthcare",       name: "Healthcare & Clinics" },
  { slug: "hr_recruitment",   name: "HR & Recruitment" },
  { slug: "ecommerce_retail", name: "E-commerce & Retail" },
  { slug: "marketing",        name: "Marketing & Agencies" },
  { slug: "hospitality",      name: "Hospitality & Tourism" },
  { slug: "education",        name: "Education & Schools" },
  { slug: "logistics",        name: "Logistics & Delivery" },
  { slug: "agriculture",      name: "Agriculture" },
  { slug: "finance",          name: "Finance & Microfinance" },
  { slug: "internal_copilot", name: "Internal Copilot" },
  { slug: "home_services",    name: "Home & Property Services" },
  { slug: "automotive",       name: "Automotive & Mobility" },
  { slug: "pet_care",         name: "Pet Care & Veterinary" },
  { slug: "business_operations", name: "Business Operations & Admin" },
];

// The three files on a service. Each has its own upload purpose: the backend
// puts it in services/<slug>/videos/, images/ or files/ and accepts every
// format of that kind.
type MediaFieldKey = "demoVideoUrl" | "thumbnailUrl" | "brochureUrl";
const MEDIA_FIELDS: Record<MediaFieldKey, {
  label: string; hint: string; noun: string; testId: string; purpose: string; accept: string; limits: string;
  prepare?: (file: File) => Promise<File | null>;
}> = {
  demoVideoUrl: {
    label: "How-it-works video", hint: "plays in a pop-up when visitors click Watch demo", noun: "Video",
    testId: "service-video-input", purpose: "service-video",
    accept: "video/*,.mp4,.mov,.m4v,.webm,.ogv,.mkv,.avi,.3gp,.mpg,.mpeg,.wmv,.flv",
    limits: "Any video format, up to 2 GB. MP4 plays in every browser.",
  },
  thumbnailUrl: {
    label: "Thumbnail", hint: "the picture for this service", noun: "Thumbnail",
    testId: "service-thumbnail-input", purpose: "service-thumbnail",
    accept: "image/*,.heic,.heif,.tif,.tiff",
    limits: "Any photo format (JPG, PNG, WebP, AVIF, GIF, BMP, iPhone HEIC, TIFF…), up to 25 MB.",
    prepare: webPhoto,
  },
  brochureUrl: {
    label: "Brochure", hint: "shows a Download brochure button next to Watch demo", noun: "Brochure",
    testId: "service-brochure-input", purpose: "service-brochure",
    accept: "application/pdf,image/*,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.odt,.odp,.ods,.rtf,.csv,.txt,.zip",
    limits: "PDF, Word, PowerPoint, Excel, OpenDocument, RTF, CSV, TXT or ZIP up to 200 MB, or an image.",
  },
};

const formatLabel = (val: string) =>
  val.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase());

const emptyForm = {
  name: "", slug: "", description: "", tagline: "",
  type: "agent",
  pipelineType: "",
  pipelineCategory: "standalone", nicheSlug: "",
  components: "",
  icon: "", color: "#7c3aed",
  capabilities: "", requiredApiKeys: [] as string[],
  status: "coming_soon", sortOrder: 1,
  platforms: "",
  demoVideoUrl: "", brochureUrl: "", thumbnailUrl: "",
  heroStats: "", featureCards: "", howItWorks: "",
  faq: "", testimonials: "",
  pricingMonthly: "", pricingAnnual: "", pricingFeatures: "",
  // Chatbot-only tiered pricing (Basic/Pro) — see backend CLAUDE.md "Tiered chatbot pricing"
  tierBasicMonthly: "", tierBasicAnnual: "", tierBasicFeatures: "",
  tierProMonthly: "", tierProAnnual: "", tierProFeatures: "",
  // Agents/automations choose one plan or Basic/Pro (chatbots always Basic/Pro).
  planMode: "single",
  // Optional third card "Custom — contact us", any type.
  hasCustomPlan: false, customLabel: "", customLabel_ar: "",
  // Arabic fields
  name_ar: "", tagline_ar: "", description_ar: "",
  capabilities_ar: "", pricingFeatures_ar: "",
  tierBasicFeatures_ar: "", tierProFeatures_ar: "",
  heroStats_ar: "", featureCards_ar: "", howItWorks_ar: "", faq_ar: "",
};

type FormState = typeof emptyForm;

// Example text shown in empty fields, written for the service type being
// edited. Always "e.g." so an example can't be mistaken for a saved value.
type ServiceKind = "chatbot" | "agent" | "automation";
const PLACEHOLDERS: Record<ServiceKind, Record<string, string>> = {
  chatbot: {
    name: "e.g. Restaurant Chatbot", slug: "e.g. restaurant-chatbot", tagline: "e.g. Never miss a booking or a guest question again", icon: "e.g. 🍽️",
    description: "What the chatbot answers, who it's for, which channels it works on — and what it never does",
    capabilities: "e.g. Menu & price questions, Booking link or requests, Lead capture, Replies in any language",
    platforms: "e.g. website, whatsapp, instagram",
    heroStats: "e.g.\nReplies|Instant\nAlways on|24/7\nLanguages|Any\nTo go live on your site|1 day",
    featureCards: "e.g.\n📋|Menu & price questions|Guests ask about dishes and prices and get an instant answer...\n📅|Booking requests|The bot shares your booking link or takes the request...",
    howItWorks: "e.g.\n1|Add your details|Paste your menu, prices and hours into your dashboard...\n2|Add your AI key|The bot runs on your own OpenAI, Claude or Gemini account...",
    faq: "e.g.\nDo I need any technical skills?|No. You add your details in a simple dashboard...\nCan it take payments?|Not on Basic or Pro...",
    pricingFeatures: "e.g.\nWebsite chat widget\nKnowledge base\nLead capture",
    name_ar: "مثال: شات بوت المطاعم", tagline_ar: "مثال: لا تفوّت أي حجز أو سؤال من ضيوفك", capabilities_ar: "مثال: أسئلة المنيو والأسعار, طلبات الحجز, حفظ بيانات الضيوف",
    pricingFeatures_ar: "مثال:\nودجت محادثة على موقعك\nقاعدة المعرفة",
  },
  agent: {
    name: "e.g. Real Estate Lead Agent", slug: "e.g. real-estate-lead-agent", tagline: "e.g. Every new lead qualified and routed before your coffee", icon: "e.g. 🏡",
    description: "What the agent produces, how often, and what the customer needs to connect",
    capabilities: "e.g. Lead qualification, Hot/warm/cold scoring, Daily lead summary",
    platforms: "e.g. email, whatsapp",
    heroStats: "e.g.\nLeads scored|Every one\nSummary|Daily\nSet-up|15 minutes",
    featureCards: "e.g.\n🎯|Qualifies every lead|Budget, area, timeline...\n🔥|Hot, warm or cold|Each lead is scored...",
    howItWorks: "e.g.\n1|Connect your lead sources|Website form, chatbot...\n2|Agent qualifies each lead|It reads what they said...",
    faq: "e.g.\nWhich AI does it use?|Your own OpenAI, Claude or Gemini key...\nWhere do leads go?|Your dashboard and your inbox...",
    pricingFeatures: "e.g.\nUnlimited leads\nDaily summary email\nCSV export",
    name_ar: "مثال: وكيل عملاء العقارات", tagline_ar: "مثال: كل عميل جديد مصنّف وموزّع قبل قهوتك", capabilities_ar: "مثال: تأهيل العملاء, تصنيف ساخن/دافئ/بارد, ملخص يومي",
    pricingFeatures_ar: "مثال:\nعملاء بدون حد\nملخص يومي على الإيميل",
  },
  automation: {
    name: "e.g. Appointment Reminders", slug: "e.g. appointment-reminders", tagline: "e.g. Fewer no-shows, without lifting a finger", icon: "e.g. ⏰",
    description: "What the automation does, what starts it, which accounts it connects to — and what it never does",
    capabilities: "e.g. WhatsApp & email reminders, Confirm or reschedule links, No-show follow-up",
    platforms: "e.g. whatsapp, email, google-calendar",
    heroStats: "e.g.\nNo-shows|Fewer\nSet-up|15 minutes\nRuns|24/7\nChannels|WhatsApp + email",
    featureCards: "e.g.\n⏰|Reminders on time|24 hours and 2 hours before every appointment...\n🔁|Confirm or reschedule|Customers reply to confirm or pick a new time...",
    howItWorks: "e.g.\n1|Connect your calendar|Link Google Calendar or Outlook...\n2|Choose your messages|Pick when reminders go out...",
    faq: "e.g.\nWhich calendars does it work with?|Google Calendar and Outlook...\nWho pays for WhatsApp messages?|Your own Meta account...",
    pricingFeatures: "e.g.\nUnlimited reminders\nWhatsApp + email\nRun history",
    name_ar: "مثال: تذكير بالمواعيد", tagline_ar: "مثال: مواعيد فايتة أقل بدون أي مجهود", capabilities_ar: "مثال: تذكير بالواتساب والإيميل, تأكيد أو تغيير الموعد",
    pricingFeatures_ar: "مثال:\nتذكيرات غير محدودة\nواتساب وإيميل",
  },
};

const monoTextareaClass = "font-mono text-xs";

const fieldLabel = (text: string, hint?: string) => (
  <Label className="mb-1.25 block text-xs text-muted-foreground">
    {text} {hint && <span className="text-muted-foreground/70">({hint})</span>}
  </Label>
);

const TAB_CONFIG = [
  { key: "basic", label: "Basic", icon: Info },
  { key: "pipeline", label: "Pipeline", icon: Workflow },
  { key: "content", label: "Content", icon: FileText },
  { key: "pricing", label: "Pricing", icon: DollarSign },
  // Testimonials tab hidden: services have no testimonials field, so it
  // never saved anything (and the backend now rejects unknown fields).
  { key: "arabic", label: "Arabic", icon: Languages },
] as const;
const TABS = TAB_CONFIG.map((t) => t.key);

export function AdminModules() {
  const [modules, setModules] = useState<Module[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Module | null>(null);
  const [removeField, setRemoveField] = useState<MediaFieldKey | null>(null);
  const [activeTab, setActiveTab] = useState<typeof TABS[number]>("basic");
  const [search, setSearch] = useState("");
  const [filterType, setFilterType] = useState("");
  const [filterNiche, setFilterNiche] = useState("");

  useEffect(() => { fetchModules(); }, []);

  const fetchModules = async () => {
    setLoading(true);
    try {
      const res = await api.get("/services/admin/all?limit=200");
      setModules(toServiceViews<Module>(res.data?.data));
    } catch {
      toast.error("Failed to load services");
    }
    setLoading(false);
  };

  // Next free sort order for a type: the highest existing number + 1
  // (7 chatbots numbered 1–7 → a new chatbot gets 8).
  const nextSortOrder = (type: string) =>
    modules.filter((m) => m.type === type).reduce((max, m) => Math.max(max, m.sortOrder || 0), 0) + 1;

  const ph = PLACEHOLDERS[(form.type as ServiceKind)] ?? PLACEHOLDERS.agent;

  const openCreate = () => {
    setForm({ ...emptyForm, sortOrder: nextSortOrder(emptyForm.type) });
    setEditingId(null);
    setActiveTab("basic");
    setShowForm(true);
  };

  const openEdit = (m: Module) => {
    setForm({
      name: m.name || "",
      slug: m.slug || "",
      description: m.description || "",
      tagline: m.tagline || "",
      type: m.type || "agent",
      pipelineType: m.pipelineType || "",
      icon: m.icon || "",
      color: m.color || "#7c3aed",
      capabilities: (m.capabilities || []).join(", "),
      requiredApiKeys: m.requiredApiKeys || [],
      status: m.status || "active",
      sortOrder: m.sortOrder || 1,
      platforms: (m.platforms || []).join(", "),
      pipelineCategory: m.pipelineCategory || "standalone",
      nicheSlug: m.nicheSlug || "",
      components: (m.components || []).join("\n"),
      demoVideoUrl: m.demoVideoUrl || "",
      brochureUrl: m.brochureUrl || "",
      thumbnailUrl: m.thumbnailUrl || "",
      heroStats: m.heroStats?.length
        ? m.heroStats.map(s => `${s.label}|${s.value}`).join("\n") : "",
      featureCards: m.featureCards?.length
        ? m.featureCards.map(f => `${f.icon}|${f.title}|${f.description}`).join("\n") : "",
      howItWorks: m.howItWorks?.length
        ? m.howItWorks.map(s => `${s.step}|${s.title}|${s.description}`).join("\n") : "",
      faq: m.faq?.length
        ? m.faq.map(f => `${f.question}|${f.answer}`).join("\n") : "",
      testimonials: m.testimonials?.length
        ? m.testimonials.map(t => `${t.name}|${t.role}|${t.avatar}|${t.rating}|${t.text}`).join("\n") : "",
      pricingMonthly: String(m.pricing?.monthly || "49"),
      pricingAnnual: String(m.pricing?.annual || "39"),
      pricingFeatures: (m.pricing?.features || []).join("\n"),
      tierBasicMonthly: String(m.pricingTiers?.find(t => t.key === "basic")?.monthly ?? m.pricing?.monthly ?? "39"),
      tierBasicAnnual: String(m.pricingTiers?.find(t => t.key === "basic")?.annual ?? m.pricing?.annual ?? "31"),
      tierBasicFeatures: (m.pricingTiers?.find(t => t.key === "basic")?.features ?? m.pricing?.features ?? []).join("\n"),
      tierProMonthly: String(m.pricingTiers?.find(t => t.key === "pro")?.monthly ?? "79"),
      tierProAnnual: String(m.pricingTiers?.find(t => t.key === "pro")?.annual ?? "63"),
      tierProFeatures: (m.pricingTiers?.find(t => t.key === "pro")?.features ?? []).join("\n"),
      planMode: m.type === "chatbot" || (m.pricingTiers?.length ?? 0) > 0 ? "tiers" : "single",
      hasCustomPlan: !!(m as any).pricing?.hasCustomPlan,
      customLabel: (m as any).pricing?.customLabel || "",
      customLabel_ar: (m as any).pricing?.customLabel_ar || "",
      name_ar: (m as any).name_ar || "",
      tagline_ar: (m as any).tagline_ar || "",
      description_ar: (m as any).description_ar || "",
      capabilities_ar: ((m as any).capabilities_ar || []).join(", "),
      pricingFeatures_ar: ((m as any).pricing?.features_ar || []).join("\n"),
      tierBasicFeatures_ar: (m.pricingTiers?.find(t => t.key === "basic")?.features_ar ?? []).join("\n"),
      tierProFeatures_ar: (m.pricingTiers?.find(t => t.key === "pro")?.features_ar ?? []).join("\n"),
      heroStats_ar: toArText(m.heroStats, "label_ar", "value_ar"),
      featureCards_ar: toArText(m.featureCards, "title_ar", "description_ar"),
      howItWorks_ar: toArText(m.howItWorks, "title_ar", "description_ar"),
      faq_ar: toArText(m.faq, "question_ar", "answer_ar"),
    });
    setEditingId(m._id);
    setActiveTab("basic");
    setShowForm(true);
  };

  const parseHeroStats = (raw: string) =>
    raw.split("\n").map(l => l.trim()).filter(Boolean).map(l => {
      const [label, value] = l.split("|");
      return { label: label?.trim() || "", value: value?.trim() || "" };
    });

  const parseFeatures = (raw: string) =>
    raw.split("\n").map(l => l.trim()).filter(Boolean).map(l => {
      const [icon, title, ...rest] = l.split("|");
      return { icon: icon?.trim() || "⚡", title: title?.trim() || "", description: rest.join("|").trim() };
    });

  const parseHowItWorks = (raw: string) =>
    raw.split("\n").map(l => l.trim()).filter(Boolean).map((l, i) => {
      const [step, title, ...rest] = l.split("|");
      return { step: step?.trim() || String(i + 1), title: title?.trim() || "", description: rest.join("|").trim() };
    });

  const parseFaq = (raw: string) =>
    raw.split("\n").map(l => l.trim()).filter(Boolean).map(l => {
      const [question, ...rest] = l.split("|");
      return { question: question?.trim() || "", answer: rest.join("|").trim() };
    });

  const parseTestimonials = (raw: string) =>
    raw.split("\n").map(l => l.trim()).filter(Boolean).map(l => {
      const [name, role, avatar, rating, ...rest] = l.split("|");
      return {
        name: name?.trim() || "",
        role: role?.trim() || "",
        avatar: avatar?.trim() || "👤",
        rating: Number(rating?.trim()) || 5,
        text: rest.join("|").trim(),
      };
    });

  // An uploaded how-it-works video / thumbnail / brochure: fill the field and,
  // when editing an existing service, save that one field straight away (the
  // backend deletes the file it replaces). A new service saves it with
  // "Create service". Each field has its own upload purpose, which decides the
  // folder (videos/, images/, files/) and the formats accepted.
  const onMediaUploaded = async (field: MediaFieldKey, f: UploadedFile) => {
    if (!f.url) return;
    setForm(prev => ({ ...prev, [field]: f.url! }));
    if (!editingId) return;
    try {
      await api.patch(`/services/${editingId}`, { [`content.${field}`]: f.url });
      toast.success(`${MEDIA_FIELDS[field].noun} saved on the service`);
      fetchModules();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      toast.error(e?.response?.data?.message || "Uploaded, but saving failed — click Update service");
    }
  };

  // Removing the file: clear the field and, on an existing service, save at
  // once (the backend deletes the old file from storage if it's ours).
  const onMediaRemoved = async (field: MediaFieldKey) => {
    setForm(prev => ({ ...prev, [field]: "" }));
    if (!editingId) return;
    try {
      await api.patch(`/services/${editingId}`, { [`content.${field}`]: "" });
      toast.success(`${MEDIA_FIELDS[field].noun} removed`);
      fetchModules();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      toast.error(e?.response?.data?.message || "Couldn't remove it — try again");
    }
  };

  const mediaField = (field: MediaFieldKey) => {
    const { label, hint, testId, purpose, accept, limits, prepare } = MEDIA_FIELDS[field];
    const url = form[field] || "";
    const noSlug = !form.slug.trim();
    return (
      <div className="col-span-full mb-3.5" data-testid={`${testId}-field`}>
        {fieldLabel(label, hint)}
        {url ? (
          <div className="rounded-md border p-3">
            <MediaPreview url={url} />
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <UploadButton
                purpose={purpose}
                details={{ serviceId: form.slug.trim() || undefined }}
                accept={accept}
                prepare={prepare}
                label="Replace"
                disabled={noSlug}
                onUploaded={(f) => onMediaUploaded(field, f)}
                testId={testId}
              />
              <button
                type="button"
                onClick={() => setRemoveField(field)}
                className="inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/5"
                data-testid={`${testId}-remove`}
              >
                <Trash2 size={13} /> Remove
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3 rounded-md border border-dashed p-3">
            <UploadButton
              purpose={purpose}
              details={{ serviceId: form.slug.trim() || undefined }}
              accept={accept}
              prepare={prepare}
              label="Upload"
              disabled={noSlug}
              onUploaded={(f) => onMediaUploaded(field, f)}
              testId={testId}
            />
            <span className="text-[11px] text-muted-foreground">
              {noSlug ? "Fill in the slug first — it names the folder." : limits}
            </span>
          </div>
        )}
      </div>
    );
  };

  const handleSave = async () => {
    if (!form.name.trim() || !form.slug.trim()) {
      toast.error("Name and slug are required");
      return;
    }
    setSaving(true);
    try {
      const tiered = form.type === "chatbot" || form.planMode === "tiers";
      const custom = {
        hasCustomPlan: form.hasCustomPlan,
        customLabel: form.customLabel.trim() || "Contact us for custom pricing",
        customLabel_ar: form.customLabel_ar.trim() || undefined,
      };
      const payload: any = {
        name: form.name.trim(),
        slug: form.slug.trim(),
        description: form.description.trim(),
        tagline: form.tagline.trim(),
        type: form.type,
        // Pipeline fields only mean something for agents/automations.
        pipelineType: form.type === "chatbot" ? undefined : form.pipelineType || undefined,
        icon: form.icon.trim(),
        color: form.color.trim(),
        pipelineCategory: form.type === "chatbot" ? "standalone" : form.pipelineCategory,
        nicheSlug: form.nicheSlug || undefined,
        components: form.type === "chatbot" ? [] : form.components.split("\n").map(c => c.trim()).filter(Boolean),
        status: form.status,
        sortOrder: Number(form.sortOrder),
        demoVideoUrl: form.demoVideoUrl.trim(),
        brochureUrl: form.brochureUrl.trim(),
        thumbnailUrl: form.thumbnailUrl.trim(),
        capabilities: form.capabilities.split(",").map(c => c.trim()).filter(Boolean),
        platforms: form.platforms.split(",").map(p => p.trim()).filter(Boolean),
        requiredApiKeys: form.type === "chatbot" ? [] : form.requiredApiKeys,
        heroStats: withAr(form.heroStats.trim() ? parseHeroStats(form.heroStats) : [], form.heroStats_ar, "label_ar", "value_ar"),
        featureCards: withAr(form.featureCards.trim() ? parseFeatures(form.featureCards) : [], form.featureCards_ar, "title_ar", "description_ar"),
        howItWorks: withAr(form.howItWorks.trim() ? parseHowItWorks(form.howItWorks) : [], form.howItWorks_ar, "title_ar", "description_ar"),
        faq: withAr(form.faq.trim() ? parseFaq(form.faq) : [], form.faq_ar, "question_ar", "answer_ar"),
        pricing: tiered
          ? {
              ...custom,
              monthly: Number(form.tierBasicMonthly),
              annual: Number(form.tierBasicAnnual),
              features: form.tierBasicFeatures.split("\n").map(f => f.trim()).filter(Boolean),
              features_ar: form.tierBasicFeatures_ar.split("\n").map(f => f.trim()).filter(Boolean),
            }
          : {
              ...custom,
              monthly: Number(form.pricingMonthly),
              annual: Number(form.pricingAnnual),
              features: form.pricingFeatures.split("\n").map(f => f.trim()).filter(Boolean),
              features_ar: form.pricingFeatures_ar.split("\n").map(f => f.trim()).filter(Boolean),
            },
        name_ar: form.name_ar.trim() || undefined,
        tagline_ar: form.tagline_ar.trim() || undefined,
        description_ar: form.description_ar.trim() || undefined,
        capabilities_ar: form.capabilities_ar.split(",").map(c => c.trim()).filter(Boolean),
      };

      if (!tiered) payload.pricingTiers = [];
      if (tiered) {
        payload.pricingTiers = [
          {
            key: "basic",
            monthly: Number(form.tierBasicMonthly),
            annual: Number(form.tierBasicAnnual),
            features: form.tierBasicFeatures.split("\n").map(f => f.trim()).filter(Boolean),
            features_ar: form.tierBasicFeatures_ar.split("\n").map(f => f.trim()).filter(Boolean),
          },
          {
            key: "pro",
            monthly: Number(form.tierProMonthly),
            annual: Number(form.tierProAnnual),
            features: form.tierProFeatures.split("\n").map(f => f.trim()).filter(Boolean),
            features_ar: form.tierProFeatures_ar.split("\n").map(f => f.trim()).filter(Boolean),
          },
        ];
      }

      if (editingId) {
        await api.patch(`/services/${editingId}`, toServicePayload(payload));
        toast.success("Service updated");
      } else {
        await api.post("/services", toServicePayload(payload));
        toast.success("Service created");
      }
      setShowForm(false);
      fetchModules();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Failed to save");
    }
    setSaving(false);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteLoading(deleteTarget._id);
    try {
      await api.delete(`/services/${deleteTarget._id}`);
      toast.success("Deleted");
      fetchModules();
    } catch {
      toast.error("Failed to delete service");
    }
    setDeleteLoading(null);
    setDeleteTarget(null);
  };


  const toggleApiKey = (key: string) => {
    setForm(f => ({
      ...f,
      requiredApiKeys: f.requiredApiKeys.includes(key)
        ? f.requiredApiKeys.filter(k => k !== key)
        : [...f.requiredApiKeys, key],
    }));
  };

  const filteredModules = modules.filter(m => {
    const q = search.toLowerCase();
    const matchSearch = !search ||
      m.name.toLowerCase().includes(q) ||
      m.slug.toLowerCase().includes(q) ||
      (m.description || "").toLowerCase().includes(q);
    const matchType = !filterType || m.type === filterType;
    const matchCat = !filterNiche || m.nicheSlug === filterNiche;
    return matchSearch && matchType && matchCat;
  });

  return (
    <div>
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="mb-1 text-xl font-bold text-foreground">Service Catalog</h1>
          <p className="text-sm text-muted-foreground">
            {filteredModules.length} of {modules.length} modules
          </p>
        </div>
        <Button onClick={openCreate} className="gap-2">
          <Plus size={15} /> New module
        </Button>
      </div>

      {/* Filters */}
      <div className="mb-5 flex flex-wrap gap-2.5">
        <div className="relative min-w-[200px] flex-1">
          <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search by name, slug or description..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="pl-7.5"
          />
        </div>
        <Combobox
          value={filterType}
          onChange={setFilterType}
          options={[
            { value: "agent", label: "Agent" },
            { value: "automation", label: "Automation" },
            { value: "chatbot", label: "Chatbot" },
          ]}
          placeholder="All types"
          searchPlaceholder="Search types..."
          className="w-auto min-w-[150px]"
        />
        <Combobox
          value={filterNiche}
          onChange={setFilterNiche}
          options={NICHE_OPTIONS.map((n) => ({ value: n.slug, label: n.name }))}
          placeholder="All niches"
          searchPlaceholder="Search niches..."
          className="w-auto min-w-[170px]"
        />
        {(search || filterType || filterNiche) && (
          <Button variant="outline" onClick={() => { setSearch(""); setFilterType(""); setFilterNiche(""); }}>
            Clear
          </Button>
        )}
      </div>

      {/* Modal */}
      <Dialog open={showForm} onOpenChange={setShowForm}>
        <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-4xl">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <div
                className="flex size-9 shrink-0 items-center justify-center rounded-lg border text-lg"
                style={{ background: `${form.color}15`, borderColor: `${form.color}30` }}
              >
                {form.icon || "🤖"}
              </div>
              <div>
                <DialogTitle>{editingId ? `Edit: ${form.name || "service"}` : "Create service"}</DialogTitle>
                <p className="text-xs text-muted-foreground">{form.slug || "no slug yet"}</p>
              </div>
            </div>
          </DialogHeader>

          {/* Nav + Form Body */}
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 md:grid-cols-[190px_1fr]">
            <nav className="flex flex-row gap-1 overflow-x-auto rounded-xl border bg-card p-2 md:flex-col md:overflow-visible">
              {/* Chatbots run inside the backend, not the Python pipeline
                  service — none of the Pipeline tab's fields apply to them
                  (Niche is shown on the Basic tab instead). */}
              {TAB_CONFIG.filter((t) => !(form.type === "chatbot" && t.key === "pipeline")).map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  onClick={() => setActiveTab(key)}
                  className={cn(
                    "flex shrink-0 items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium transition-colors",
                    activeTab === key
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  )}
                >
                  <Icon className="size-4" />
                  {label}
                </button>
              ))}
            </nav>

            <div className="overflow-y-auto pr-1">
            {/* BASIC TAB */}
            {activeTab === "basic" && (
              <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                <div className="mb-3.5">{fieldLabel("Name *")}<Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder={ph.name} /></div>
                <div className="mb-3.5">{fieldLabel("Slug *")}<Input value={form.slug} onChange={e => setForm(f => ({ ...f, slug: e.target.value.toLowerCase().replace(/\s+/g, "-") }))} placeholder={ph.slug} /></div>
                <div className="mb-3.5">{fieldLabel("Tagline")}<Input value={form.tagline} onChange={e => setForm(f => ({ ...f, tagline: e.target.value }))} placeholder={ph.tagline} /></div>
                <div className="mb-3.5">{fieldLabel("Icon", "emoji")}<Input value={form.icon} onChange={e => setForm(f => ({ ...f, icon: e.target.value }))} placeholder={ph.icon} /></div>
                <div className="mb-3.5">
                  {fieldLabel("Color", "hex")}
                  <div className="flex gap-2">
                    <input
                      type="color" value={form.color}
                      onChange={e => setForm(f => ({ ...f, color: e.target.value }))}
                      className="h-9 w-11 cursor-pointer rounded-lg border p-0.5"
                    />
                    <Input value={form.color} onChange={e => setForm(f => ({ ...f, color: e.target.value }))} placeholder="e.g. #7c3aed" className="flex-1" />
                  </div>
                </div>
                <div className="mb-3.5">
                  {fieldLabel("Type")}
                  <Combobox
                    value={form.type}
                    onChange={(v) => setForm(f => ({ ...f, type: v, ...(editingId ? {} : { sortOrder: nextSortOrder(v) }) }))}
                    options={[
                      { value: "agent", label: "Agent" },
                      { value: "automation", label: "Automation" },
                      { value: "chatbot", label: "Chatbot" },
                    ]}
                  />
                </div>
                <div className="mb-3.5">{fieldLabel("Sort Order", editingId ? undefined : "next free number for this type")}<Input type="number" value={form.sortOrder} onChange={e => setForm(f => ({ ...f, sortOrder: Number(e.target.value) }))} /></div>
                {form.type === "chatbot" && (
                  <div className="mb-3.5">
                    {fieldLabel("Niche", "drives the industry filter on /services and /pricing")}
                    <Combobox
                      value={form.nicheSlug}
                      onChange={(v) => setForm(f => ({ ...f, nicheSlug: v }))}
                      options={NICHE_OPTIONS.map(n => ({ value: n.slug, label: n.name }))}
                      placeholder="Select a niche"
                      searchPlaceholder="Search niches..."
                    />
                  </div>
                )}
                <div className="col-span-full mb-3.5">
                  {fieldLabel("Description")}
                  <Textarea value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} rows={3} placeholder={ph.description} />
                </div>
                <div className="col-span-full mb-3.5">
                  {fieldLabel("Capabilities", "comma separated")}
                  <Input value={form.capabilities} onChange={e => setForm(f => ({ ...f, capabilities: e.target.value }))} placeholder={ph.capabilities} />
                </div>
                <div className="col-span-full mb-3.5">
                  {fieldLabel("Platforms", "comma separated")}
                  <Input value={form.platforms} onChange={e => setForm(f => ({ ...f, platforms: e.target.value }))} placeholder={ph.platforms} />
                </div>
                {mediaField("demoVideoUrl")}
                {mediaField("thumbnailUrl")}
                {mediaField("brochureUrl")}
                <div className="mb-3.5">
                  {fieldLabel("Status", "inactive = hidden from the public catalog")}
                  <Combobox
                    value={form.status}
                    onChange={(v) => setForm(f => ({ ...f, status: v as typeof f.status }))}
                    options={[
                      { value: "active", label: "Active" },
                      { value: "coming_soon", label: "Coming soon" },
                      { value: "inactive", label: "Inactive (hidden)" },
                    ]}
                  />
                </div>
              </div>
            )}

            {/* PIPELINE TAB */}
            {activeTab === "pipeline" && (
              <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                <div className="mb-3.5">
                  {fieldLabel("Pipeline Type", "how Python routes this")}
                  <Combobox
                    value={form.pipelineType}
                    onChange={(v) => setForm(f => ({ ...f, pipelineType: v }))}
                    options={PIPELINE_TYPES.map(p => ({ value: p, label: formatLabel(p) }))}
                    placeholder="Select a pipeline type"
                  />
                </div>
                <div className="mb-3.5">
                  {fieldLabel("Pipeline Category")}
                  <Combobox
                    value={form.pipelineCategory}
                    onChange={(v) => setForm(f => ({ ...f, pipelineCategory: v }))}
                    options={[
                      { value: "standalone", label: "Standalone Agent" },
                      { value: "niche_pipeline", label: "Niche Pipeline" },
                    ]}
                  />
                </div>
                <div className="mb-3.5">
                  {fieldLabel("Niche")}
                  <Combobox
                    value={form.nicheSlug}
                    onChange={(v) => setForm(f => ({ ...f, nicheSlug: v }))}
                    options={NICHE_OPTIONS.map(n => ({ value: n.slug, label: n.name }))}
                    placeholder="Select a niche"
                    searchPlaceholder="Search niches..."
                  />
                </div>
                {form.pipelineCategory === "niche_pipeline" && (
                  <div className="col-span-full mb-3.5">
                    {fieldLabel("Pipeline Components", "one component slug per line — e.g. whatsapp_channel, leads_collector")}
                    <Textarea
                      value={form.components}
                      onChange={e => setForm(f => ({ ...f, components: e.target.value }))}
                      rows={4}
                      placeholder={"e.g.\nwhatsapp_channel\nleads_collector\nai_qualifier\ncrm_sync"}
                      className={monoTextareaClass}
                    />
                  </div>
                )}
                <div className="col-span-full mb-3.5">
                  {fieldLabel("Required API Keys", "click to toggle")}
                  <div className="flex flex-wrap gap-2 rounded-lg border bg-background p-3">
                    {API_KEY_OPTIONS.map(key => {
                      const selected = form.requiredApiKeys.includes(key);
                      return (
                        <button
                          key={key}
                          onClick={() => toggleApiKey(key)}
                          className={cn(
                            "rounded-md border px-3 py-1.25 text-xs transition-colors",
                            selected ? "border-primary/35 bg-primary/[0.12] font-semibold text-[#a78bfa]" : "border-border bg-card font-normal text-muted-foreground",
                          )}
                        >
                          {selected ? "✓ " : ""}{key}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="col-span-full">
                  <div className="rounded-lg border border-primary/15 bg-primary/[0.06] p-3.5">
                    <p className="mb-2 text-xs font-semibold text-[#a78bfa]">Pipeline routing info</p>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      The Pipeline Type is the job the Python job service runs for this service (<code>logicmate-python-services/jobs/</code>).
                      Required API Keys are the customer&apos;s own keys the backend sends with each run. <strong className="text-foreground">selftest</strong> checks
                      the connection only — new types appear here as each agent or automation is built.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* CONTENT TAB */}
            {activeTab === "content" && (
              <div>
                <div className="mb-3.5">
                  {fieldLabel("Hero Stats", "one per line: Label|Value")}
                  <Textarea
                    value={form.heroStats}
                    onChange={e => setForm(f => ({ ...f, heroStats: e.target.value }))}
                    rows={5}
                    placeholder={ph.heroStats}
                    className={monoTextareaClass}
                  />
                </div>
                <div className="mb-3.5">
                  {fieldLabel("Features", "one per line: emoji|Title|Description")}
                  <Textarea
                    value={form.featureCards}
                    onChange={e => setForm(f => ({ ...f, featureCards: e.target.value }))}
                    rows={7}
                    placeholder={ph.featureCards}
                    className={monoTextareaClass}
                  />
                </div>
                <div className="mb-3.5">
                  {fieldLabel("How It Works", "one per line: StepNum|Title|Description")}
                  <Textarea
                    value={form.howItWorks}
                    onChange={e => setForm(f => ({ ...f, howItWorks: e.target.value }))}
                    rows={5}
                    placeholder={ph.howItWorks}
                    className={monoTextareaClass}
                  />
                </div>
                <div className="mb-3.5">
                  {fieldLabel("FAQ", "one per line: Question|Answer")}
                  <Textarea
                    value={form.faq}
                    onChange={e => setForm(f => ({ ...f, faq: e.target.value }))}
                    rows={5}
                    placeholder={ph.faq}
                    className={monoTextareaClass}
                  />
                </div>
              </div>
            )}

            {/* PRICING TAB */}
            {activeTab === "pricing" && (
              <div>
              {form.type !== "chatbot" && (
                <div className="mb-4">
                  {fieldLabel("Plans", "one plan, or Basic + Pro")}
                  <Combobox
                    value={form.planMode}
                    onChange={(v) => setForm(f => ({ ...f, planMode: v || "single" }))}
                    options={[
                      { value: "single", label: "One plan" },
                      { value: "tiers", label: "Basic + Pro" },
                    ]}
                    placeholder="Select plans"
                  />
                </div>
              )}
              {form.type === "chatbot" || form.planMode === "tiers" ? (
                <div>
                  <div className="mb-4 rounded-lg border border-primary/15 bg-primary/[0.06] p-3.5">
                    <p className="mb-1 text-xs font-semibold text-[#a78bfa]">Basic / Pro tiered pricing</p>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {form.type === "chatbot"
                        ? "Chatbots price as Basic + Pro tiers (Pro adds WhatsApp, Instagram & Analytics — enforced server-side, not just hidden in the UI)."
                        : "Pro's extra limits and features are enforced by the service itself, not just listed here."}
                      {" "}Basic&apos;s numbers also show as the &quot;From&quot; price on the /pricing page card.
                    </p>
                  </div>

                  {/* Basic tier */}
                  <div className="mb-4 rounded-lg border p-3.5">
                    <p className="mb-3 text-sm font-semibold text-foreground">Basic tier</p>
                    <div className="mb-3.5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>{fieldLabel("Monthly Price ($)")}<Input type="number" value={form.tierBasicMonthly} onChange={e => setForm(f => ({ ...f, tierBasicMonthly: e.target.value }))} placeholder="e.g. 99" /></div>
                      <div>{fieldLabel("Annual Price ($/mo)")}<Input type="number" value={form.tierBasicAnnual} onChange={e => setForm(f => ({ ...f, tierBasicAnnual: e.target.value }))} placeholder="e.g. 79" /></div>
                    </div>
                    <div>
                      {fieldLabel("Basic Features", "one per line")}
                      <Textarea
                        value={form.tierBasicFeatures}
                        onChange={e => setForm(f => ({ ...f, tierBasicFeatures: e.target.value }))}
                        rows={5}
                        placeholder={"e.g.\nWebsite chat widget in your brand colour\nKnowledge base\nLead capture\nEmail support"}
                      />
                    </div>
                  </div>

                  {/* Pro tier */}
                  <div className="mb-4 rounded-lg border p-3.5">
                    <p className="mb-3 text-sm font-semibold text-foreground">Pro tier</p>
                    <div className="mb-3.5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>{fieldLabel("Monthly Price ($)")}<Input type="number" value={form.tierProMonthly} onChange={e => setForm(f => ({ ...f, tierProMonthly: e.target.value }))} placeholder="e.g. 99" /></div>
                      <div>{fieldLabel("Annual Price ($/mo)")}<Input type="number" value={form.tierProAnnual} onChange={e => setForm(f => ({ ...f, tierProAnnual: e.target.value }))} placeholder="e.g. 79" /></div>
                    </div>
                    <div>
                      {fieldLabel("Pro Features", "one per line")}
                      <Textarea
                        value={form.tierProFeatures}
                        onChange={e => setForm(f => ({ ...f, tierProFeatures: e.target.value }))}
                        rows={6}
                        placeholder={"e.g.\nEverything in Basic, plus:\nWhatsApp Business channel\nInstagram DM channel\nAnalytics\nPriority support"}
                      />
                    </div>
                  </div>

                  <div className="rounded-lg border bg-background p-3.5">
                    <p className="text-xs text-muted-foreground">
                      Basic: <strong className="text-foreground">${form.tierBasicMonthly}/mo</strong> or{" "}
                      <strong className="text-[#22c55e]">${form.tierBasicAnnual}/mo annually</strong>
                      <br />
                      Pro: <strong className="text-foreground">${form.tierProMonthly}/mo</strong> or{" "}
                      <strong className="text-[#22c55e]">${form.tierProAnnual}/mo annually</strong>
                    </p>
                  </div>
                </div>
              ) : (
                <div>
                  <div className="mb-3.5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>{fieldLabel("Monthly Price ($)")}<Input type="number" value={form.pricingMonthly} onChange={e => setForm(f => ({ ...f, pricingMonthly: e.target.value }))} placeholder="e.g. 99" /></div>
                    <div>{fieldLabel("Annual Price ($/mo)")}<Input type="number" value={form.pricingAnnual} onChange={e => setForm(f => ({ ...f, pricingAnnual: e.target.value }))} placeholder="e.g. 79" /></div>
                  </div>
                  <div className="mb-3.5">
                    {fieldLabel("Pricing Features", "one per line")}
                    <Textarea
                      value={form.pricingFeatures}
                      onChange={e => setForm(f => ({ ...f, pricingFeatures: e.target.value }))}
                      rows={10}
                      placeholder={ph.pricingFeatures}
                    />
                  </div>
                  <div className="rounded-lg border bg-background p-3.5">
                    <p className="text-xs text-muted-foreground">
                      Preview: <strong className="text-foreground">${form.pricingMonthly}/mo</strong> or{" "}
                      <strong className="text-[#22c55e]">${form.pricingAnnual}/mo annually</strong>{" "}
                      — saves <strong className="text-[#22c55e]">${(Number(form.pricingMonthly) - Number(form.pricingAnnual)) * 12}/year</strong>
                    </p>
                  </div>
                </div>
              )}

              {/* Custom plan — any type */}
              <div className="mt-4 rounded-lg border p-3.5">
                <label className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Checkbox
                    checked={form.hasCustomPlan}
                    onCheckedChange={(v) => setForm(f => ({ ...f, hasCustomPlan: !!v }))}
                    data-testid="custom-plan-checkbox"
                  />
                  Show a Custom plan (&quot;Contact us&quot;)
                </label>
                {form.hasCustomPlan && (
                  <div className="mt-3">
                    {fieldLabel("Custom plan text", "who it's for — shown on the Custom card")}
                    <Input
                      value={form.customLabel}
                      onChange={e => setForm(f => ({ ...f, customLabel: e.target.value }))}
                      placeholder="e.g. Need it for several companies or branches on one account?"
                    />
                  </div>
                )}
              </div>
              </div>
            )}

            {/* ARABIC TAB */}
            {activeTab === "arabic" && (
              <div>
                <div className="mb-5 rounded-lg border border-primary/20 bg-primary/[0.06] p-3.5">
                  <p className="mb-1 text-xs font-semibold text-[#a78bfa]">🇦🇪 Arabic (UAE) Content</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Fill in the Arabic translations below. These will be shown when the user switches the portal language to Arabic (AR).
                    Leave a field blank to fall back to the English version.
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                  <div className="mb-3.5">
                    {fieldLabel("Name (AR) — الاسم")}
                    <Input
                      value={form.name_ar}
                      onChange={e => setForm(f => ({ ...f, name_ar: e.target.value }))}
                      placeholder={ph.name_ar}
                      dir="rtl"
                    />
                  </div>
                  <div className="mb-3.5">
                    {fieldLabel("Tagline (AR) — الشعار")}
                    <Input
                      value={form.tagline_ar}
                      onChange={e => setForm(f => ({ ...f, tagline_ar: e.target.value }))}
                      placeholder={ph.tagline_ar}
                      dir="rtl"
                    />
                  </div>
                  <div className="col-span-full mb-3.5">
                    {fieldLabel("Description (AR) — الوصف")}
                    <Textarea
                      value={form.description_ar}
                      onChange={e => setForm(f => ({ ...f, description_ar: e.target.value }))}
                      rows={4}
                      placeholder="الوصف بالعربي (لهجة إماراتية)…"
                      dir="rtl"
                    />
                  </div>
                  <div className="col-span-full mb-3.5">
                    {fieldLabel("Capabilities (AR) — المميزات", "comma separated in Arabic")}
                    <Input
                      value={form.capabilities_ar}
                      onChange={e => setForm(f => ({ ...f, capabilities_ar: e.target.value }))}
                      placeholder={ph.capabilities_ar}
                      dir="rtl"
                    />
                  </div>
                  {([
                    ["heroStats_ar", "Hero Stats (AR) — الإحصائيات", "Label|Value — same order as English", form.heroStats, 4],
                    ["featureCards_ar", "Features (AR) — المميزات التفصيلية", "Title|Description — same order as English", form.featureCards, 6],
                    ["howItWorks_ar", "How It Works (AR) — كيف يعمل", "Title|Description — same order as English", form.howItWorks, 4],
                    ["faq_ar", "FAQ (AR) — الأسئلة الشائعة", "Question|Answer — same order as English", form.faq, 6],
                  ] as const).map(([key, label, hint, en, rows]) => {
                    const enCount = en.split("\n").filter(l => l.trim()).length;
                    const arCount = arLines(form[key]).filter(l => l).length;
                    return (
                      <div key={key} className="col-span-full mb-3.5">
                        {fieldLabel(label, `${hint} (${arCount}/${enCount} lines)`)}
                        <Textarea
                          value={form[key]}
                          onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))}
                          rows={rows}
                          dir="rtl"
                          placeholder={`مثال: سطر لكل سطر بالإنجليزي، بنفس الترتيب — ${hint.split(" — ")[0]}`}
                          className={monoTextareaClass}
                        />
                      </div>
                    );
                  })}
                  {form.hasCustomPlan && (
                    <div className="col-span-full mb-3.5">
                      {fieldLabel("Custom plan text (AR)", "in Arabic")}
                      <Input
                        value={form.customLabel_ar}
                        onChange={e => setForm(f => ({ ...f, customLabel_ar: e.target.value }))}
                        placeholder="مثال: تحتاجه لعدة شركات أو فروع في حساب واحد؟"
                        dir="rtl"
                      />
                    </div>
                  )}
                  {form.type === "chatbot" || form.planMode === "tiers" ? (
                    <>
                      <div className="col-span-full mb-3.5">
                        {fieldLabel("Basic Features (AR)", "one per line in Arabic")}
                        <Textarea
                          value={form.tierBasicFeatures_ar}
                          onChange={e => setForm(f => ({ ...f, tierBasicFeatures_ar: e.target.value }))}
                          rows={4}
                          placeholder={"مثال:\nودجت محادثة على موقعك بلون علامتك\nقاعدة المعرفة\nحفظ بيانات العملاء"}
                          dir="rtl"
                        />
                      </div>
                      <div className="col-span-full mb-3.5">
                        {fieldLabel("Pro Features (AR)", "one per line in Arabic")}
                        <Textarea
                          value={form.tierProFeatures_ar}
                          onChange={e => setForm(f => ({ ...f, tierProFeatures_ar: e.target.value }))}
                          rows={5}
                          placeholder={"مثال:\nكل مميزات الباقة الأساسية، وفوقها:\nقناة واتساب للأعمال\nرسائل إنستغرام\nتحليلات"}
                          dir="rtl"
                        />
                      </div>
                    </>
                  ) : (
                    <div className="col-span-full mb-3.5">
                      {fieldLabel("Pricing Features (AR) — مميزات الخطة", "one per line in Arabic")}
                      <Textarea
                        value={form.pricingFeatures_ar}
                        onChange={e => setForm(f => ({ ...f, pricingFeatures_ar: e.target.value }))}
                        rows={5}
                        placeholder={ph.pricingFeatures_ar}
                        dir="rtl"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
            <Button onClick={handleSave} disabled={saving} className="gap-1.5">
              {saving && <Loader2 size={14} className="animate-spin" />}
              {editingId ? "Update service" : "Create service"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modules grid */}
      {loading ? (
        <div className="p-15 text-center">
          <Loader2 size={24} className="mx-auto animate-spin text-primary" />
        </div>
      ) : modules.length === 0 ? (
        <div className="rounded-xl border bg-card p-15 text-center">
          <Boxes size={36} className="mx-auto mb-4 text-muted-foreground" />
          <p className="mb-4 text-muted-foreground">No services yet</p>
          <Button onClick={openCreate} className="gap-1.5">
            <Plus size={14} /> Create first module
          </Button>
        </div>
      ) : filteredModules.length === 0 ? (
        <div className="rounded-xl border bg-card p-10 text-center">
          <p className="mb-2.5 text-sm text-muted-foreground">No services match your filters</p>
          <button
            onClick={() => { setSearch(""); setFilterType(""); setFilterNiche(""); }}
            className="border-none bg-transparent text-[13px] text-[#a78bfa] underline"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))" }}>
          {filteredModules.map((m) => (
            <div key={m._id} className="rounded-xl border bg-card p-5">
              {/* Card header */}
              <div className="mb-3 flex items-start justify-between">
                <div className="flex items-center gap-2.5">
                  <div
                    className="flex size-9.5 shrink-0 items-center justify-center rounded-lg border text-lg"
                    style={{ background: `${m.color || "#7c3aed"}15`, borderColor: `${m.color || "#7c3aed"}30` }}
                  >
                    {m.icon || "🤖"}
                  </div>
                  <div>
                    <div className="mb-0.5 flex items-center gap-1.5">
                      <p className="text-sm font-semibold text-foreground">{m.name}</p>
                      {m.status !== "inactive"
                        ? <CheckCircle2 size={12} className="text-[#22c55e]" />
                        : <XCircle size={12} className="text-destructive" />}
                    </div>
                    <p className="font-mono text-[11px] text-muted-foreground">{m.slug}</p>
                  </div>
                </div>

                {/* Single badge — no overlap */}
                <div className="flex flex-col items-end gap-1">
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                    style={{
                      background: m.status === "coming_soon" ? "rgba(245,158,11,0.1)" : m.status === "active" ? "rgba(34,197,94,0.1)" : "rgba(124,58,237,0.08)",
                      color: m.status === "coming_soon" ? "#f59e0b" : m.status === "active" ? "#22c55e" : "#a78bfa",
                    }}
                  >
                    {serviceStatusLabel(m.status)}
                  </span>
                  <span className="rounded-full border bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                    {formatLabel(m.type || "agent")}
                  </span>
                  {m.status === "inactive" && (
                    <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-semibold text-destructive">
                      Hidden
                    </span>
                  )}
                </div>
              </div>

              {/* Description */}
              <p className="mb-2.5 text-xs leading-relaxed text-muted-foreground">
                {(m.description || "No description").slice(0, 90)}
                {(m.description || "").length > 90 ? "..." : ""}
              </p>

              {/* Info badges */}
              <div className="mb-3 flex flex-wrap gap-1.5">
                {m.pipelineType && (
                  <span className="rounded-md border border-blue-500/15 bg-blue-500/[0.08] px-2 py-0.5 text-[10px] text-blue-400">
                    {formatLabel(m.pipelineType)}
                  </span>
                )}
                {m.pricing?.monthly ? (
                  <span className="rounded-md bg-primary/[0.08] px-2 py-0.5 text-[10px] text-[#a78bfa]">
                    ${m.pricing.monthly}/mo
                  </span>
                ) : null}
                {m.nicheSlug && (
                  <span className="rounded-md border border-yellow-500/20 bg-yellow-500/[0.08] px-2 py-0.5 text-[10px] text-yellow-600">
                    {formatLabel(m.nicheSlug)}
                  </span>
                )}
              </div>

              {/* Actions */}
              <div className="flex gap-1.5">
                <Button variant="outline" size="sm" onClick={() => openEdit(m)} className="flex-1 gap-1">
                  <Pencil size={11} /> Edit
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => setDeleteTarget(m)}
                  disabled={deleteLoading === m._id}
                  className="border-destructive/20 bg-destructive/[0.06] text-destructive hover:bg-destructive/15 hover:text-destructive"
                >
                  {deleteLoading === m._id ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <AlertDialog open={!!removeField} onOpenChange={(open) => !open && setRemoveField(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{removeField ? `Remove the ${MEDIA_FIELDS[removeField].noun.toLowerCase()}?` : ""}</AlertDialogTitle>
            <AlertDialogDescription>
              {editingId
                ? "It disappears from the service page now, and a file you uploaded is deleted from storage. This can't be undone."
                : "It won't be saved on the new service."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => { if (removeField) onMediaRemoved(removeField); setRemoveField(null); }}
              className="bg-destructive text-white hover:bg-destructive/90"
              data-testid="confirm-remove-media"
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this module?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget && `"${deleteTarget.name}" will be permanently deleted. This can't be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-destructive text-white hover:bg-destructive/90">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
