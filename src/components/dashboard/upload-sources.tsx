"use client";

// Shared "Upload" menu for services that take files from many places:
// files / a ZIP / a folder from this computer, Google Drive, OneDrive /
// SharePoint (work) and OneDrive (personal) — the drives on Pro only. Every
// file is prepared in the browser (PDFs as they are, photos as web photos,
// ZIPs unpacked), then handed to the service's own `uploadOne`, 3 at a time.
// Used by the Document Expiry & Renewal Tracker and the Invoice & Payment
// Reminders Assistant.

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { unzipSync } from "fflate";
import { ChevronDown, Cloud, FolderUp, Laptop, Loader2, Lock, Upload } from "lucide-react";
import { SiGoogledrive } from "react-icons/si";
import { fileContentType } from "@/components/ui/upload-button";
import { webPhoto } from "@/lib/web-photo";
import { downloadDriveFile, googleDriveConfigured, pickFromGoogleDrive, preloadGoogleDrive } from "@/lib/google-drive-picker";
import { downloadMicrosoftFile, MicrosoftPickerError, pickFromMicrosoft, preloadMicrosoft, type MsKind } from "@/lib/microsoft-picker";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export const FILE_EXT = /\.(pdf|jpe?g|png|webp|avif|heic|heif|tiff?)$/i;
export const FILE_MAX = 25 * 1024 * 1024;

type ApiErr = { response?: { status?: number; data?: { message?: string } }; message?: string };
const errMsg = (e: unknown, fallback: string) => (e as ApiErr)?.response?.data?.message || (e as ApiErr)?.message || fallback;

export const ProChip = () => (
  <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap text-primary"><Lock size={9} /> Pro</span>
);

// What to send: PDFs as they are, photos as web photos (HEIC/TIFF → JPG).
export async function prepareFile(file: File): Promise<File | null> {
  if (file.size > FILE_MAX) return null;
  const type = fileContentType(file);
  if (type === "application/pdf") return file;
  const photo = await webPhoto(file);
  if (!photo || photo.type === "image/gif" || photo.type === "image/bmp" || photo.size > FILE_MAX) return null;
  return photo;
}

// Files from a picked ZIP (in memory; never more than 1,000 files or 25 MB each).
export function filesFromZip(buf: ArrayBuffer): File[] {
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

export interface UploadSourcesOptions {
  pro: boolean;
  canEdit: boolean;
  testIdPrefix: string;             // e.g. "tracker" → tracker-upload, tracker-upload-computer…
  noun: [string, string];           // ["document", "documents"]
  addedMessage: (n: number) => string;
  room: () => number | null;        // how many more fit the plan (null = don't check)
  limitMessage: string;             // shown when room is 0
  uploadOne: (file: File, from: "computer" | "drive") => Promise<void>;
  onFinished: () => void;
  disabled?: boolean;
}

export function useUploadSources(o: UploadSourcesOptions) {
  const [queue, setQueue] = useState<{ done: number; total: number; failed: number } | null>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const drivesOn = o.pro && o.canEdit;
  useEffect(() => { if (drivesOn) { preloadGoogleDrive(); preloadMicrosoft(); } }, [drivesOn]);

  // Upload many files, 3 at a time. Stops early when a plan limit is reached.
  const runUploads = async (sources: { name: string; get: () => Promise<File> }[], from: "computer" | "drive") => {
    let files = sources;
    const room = o.room();
    if (room !== null) {
      if (room <= 0) { toast.error(o.limitMessage); return; }
      if (files.length > room) {
        toast.warning(`Only ${room} more ${room === 1 ? o.noun[0] : o.noun[1]} fit your plan — uploading the first ${room}.`);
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
        try {
          const file = await prepareFile(await src.get());
          if (!file) throw new Error(`${src.name}: not a PDF/photo this browser can open, or over 25 MB`);
          await o.uploadOne(file, from);
        } catch (e) {
          state.failed++;
          const m = errMsg(e, `${src.name} couldn't be uploaded`);
          errors.push(m.includes(src.name) ? m : `${src.name}: ${m}`);
          if (/limit|plan|trial|payment/i.test(m)) stop = true;
        }
        state.done++;
        setQueue({ ...state });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setQueue(null);
    const ok = state.done - state.failed;
    if (ok) toast.success(o.addedMessage(ok));
    if (errors.length) toast.error(errors.slice(0, 3).join("\n") + (errors.length > 3 ? `\n…and ${errors.length - 3} more` : ""));
    o.onFinished();
  };

  // Files from this computer (ZIPs unpacked here).
  const uploadMany = async (picked: File[]) => {
    const files: File[] = [];
    for (const f of picked) {
      if (/\.zip$/i.test(f.name)) {
        try { files.push(...filesFromZip(await f.arrayBuffer())); } catch { toast.error(`${f.name} couldn't be opened`); }
      } else if (FILE_EXT.test(f.name) || f.type === "application/pdf" || f.type.startsWith("image/")) files.push(f);
    }
    if (!files.length) { toast.error("No PDF or photo files found"); return; }
    await runUploads(files.map((f) => ({ name: f.name, get: async () => f })), "computer");
  };

  const tooBig = <T extends { name: string }>(items: T[], size: (p: T) => number): T[] => {
    const errors: string[] = [];
    const ok = items.filter((p) => { if (size(p) > FILE_MAX) { errors.push(`${p.name}: over 25 MB`); return false; } return true; });
    if (errors.length) toast.error(errors.slice(0, 3).join("\n") + (errors.length > 3 ? `\n…and ${errors.length - 3} more` : ""));
    return ok;
  };
  const proOnly = () => toast.info("Picking files from Google Drive, OneDrive or SharePoint is on the Pro plan — upgrade on the Billing tab.");

  // Google Drive (Pro): Google's own window; each picked file is downloaded here, then uploaded like any other.
  const fromGoogleDrive = async () => {
    if (!o.pro) { proOnly(); return; }
    if (!googleDriveConfigured) { toast.info("Google Drive isn't switched on for this site yet — please try again later."); return; }
    try {
      const { picks, accessToken } = await pickFromGoogleDrive();
      if (!picks.length) return;
      const ok = tooBig(picks, (p) => p.sizeBytes);
      if (ok.length) await runUploads(ok.map((p) => ({ name: p.name, get: () => downloadDriveFile(p, accessToken) })), "drive");
    } catch (e) {
      toast.error(errMsg(e, "Google Drive didn't open — please try again."));
    }
  };

  // OneDrive / SharePoint (Pro): Microsoft's own picker; files downloaded here, then uploaded like any other.
  const fromMicrosoft = async (kind: MsKind) => {
    if (!o.pro) { proOnly(); return; }
    try {
      const picks = await pickFromMicrosoft(kind);
      if (!picks.length) return;
      const ok = tooBig(picks, (p) => p.size);
      if (ok.length) await runUploads(ok.map((p) => ({ name: p.name, get: () => downloadMicrosoftFile(p, kind) })), "drive");
    } catch (e) {
      if (e instanceof MicrosoftPickerError) {
        if (e.message === "cancelled") return;
        if (e.retry) toast.info(e.message); else toast.error(e.message);
        return;
      }
      toast.error(errMsg(e, "OneDrive didn't open — please try again."));
    }
  };

  const p = o.testIdPrefix;
  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="sm" disabled={!!queue || o.disabled} className="gap-1.5" data-testid={`${p}-upload`} />}>
        {queue ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} {queue ? `Uploading ${queue.done}/${queue.total}` : "Upload"}
        {!queue && <ChevronDown size={13} />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
        <DropdownMenuItem onClick={() => filesInput.current?.click()} data-testid={`${p}-upload-computer`}>
          <Laptop size={14} /> Files or a ZIP from this computer
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => folderInput.current?.click()}>
          <FolderUp size={14} /> A folder from this computer
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={fromGoogleDrive} data-testid={`${p}-upload-gdrive`}>
          <SiGoogledrive size={14} style={{ color: "#1FA463" }} /> Google Drive
          {!o.pro && <ProChip />}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => fromMicrosoft("work")} data-testid={`${p}-upload-ms-work`}>
          <Cloud size={14} style={{ color: "#0078D4" }} /> <span className="min-w-0">OneDrive / SharePoint <span className="text-muted-foreground">(work)</span></span>
          {!o.pro && <ProChip />}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => fromMicrosoft("personal")} data-testid={`${p}-upload-ms-personal`}>
          <Cloud size={14} style={{ color: "#0078D4" }} /> <span className="min-w-0">OneDrive <span className="text-muted-foreground">(personal)</span></span>
          {!o.pro && <ProChip />}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const inputs = (
    <>
      <input ref={filesInput} type="file" multiple hidden data-testid={`${p}-file-input`}
        accept=".pdf,.jpg,.jpeg,.png,.webp,.avif,.heic,.heif,.tif,.tiff,.zip,application/pdf,image/*,application/zip"
        onChange={(e) => { const f = Array.from(e.target.files || []); e.target.value = ""; if (f.length) uploadMany(f); }} />
      <input ref={folderInput} type="file" multiple hidden
        // @ts-expect-error — non-standard attribute every current browser supports for picking a folder
        webkitdirectory="" directory=""
        onChange={(e) => { const f = Array.from(e.target.files || []); e.target.value = ""; if (f.length) uploadMany(f); }} />
    </>
  );

  return { queue, menu, inputs };
}
