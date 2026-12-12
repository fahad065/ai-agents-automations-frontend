// Google Drive file picker for the Document Tracker (Pro).
//
// Everything happens in the customer's browser: Google's pop-up asks them to
// allow access to the files they pick (scope drive.file — non-sensitive, only
// those files), Google's own picker window opens, and each picked file is
// downloaded here and then uploaded through the normal POST /uploads flow.
// LogicMate's servers never see or keep a Google login. The token lives in
// memory for at most an hour.
//
// Needs three public values on Vercel (see backend docs/integrations/google-drive-setup.md):
// NEXT_PUBLIC_GOOGLE_DRIVE_CLIENT_ID, NEXT_PUBLIC_GOOGLE_PICKER_API_KEY, NEXT_PUBLIC_GOOGLE_APP_ID.

/* eslint-disable @typescript-eslint/no-explicit-any */

const CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_DRIVE_CLIENT_ID || "";
const API_KEY = process.env.NEXT_PUBLIC_GOOGLE_PICKER_API_KEY || "";
const APP_ID = process.env.NEXT_PUBLIC_GOOGLE_APP_ID || "";
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const GSI_SRC = "https://accounts.google.com/gsi/client";
const GAPI_SRC = "https://apis.google.com/js/api.js";
const MAX_PICK = 100;

/** True when the three Vercel values are set. */
export const googleDriveConfigured = Boolean(CLIENT_ID && API_KEY && APP_ID);

export interface DrivePick {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

const GOOGLE_DOC = "application/vnd.google-apps.document";
const PICK_TYPES = [
  "application/pdf", "image/jpeg", "image/png", "image/webp", "image/avif", "image/heic", "image/heif", "image/tiff",
  GOOGLE_DOC, "application/vnd.google-apps.folder",
].join(",");

const scripts = new Map<string, Promise<void>>();
function loadScript(src: string): Promise<void> {
  let p = scripts.get(src);
  if (!p) {
    p = new Promise<void>((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { scripts.delete(src); reject(new Error("Couldn't reach Google — check your connection and try again.")); };
      document.head.appendChild(s);
    });
    scripts.set(src, p);
  }
  return p;
}

let pickerReady: Promise<void> | null = null;
function loadPicker(): Promise<void> {
  if (!pickerReady) {
    pickerReady = loadScript(GAPI_SRC).then(() => new Promise<void>((resolve) => (window as any).gapi.load("picker", { callback: resolve })));
    pickerReady.catch(() => { pickerReady = null; });
  }
  return pickerReady;
}

/** Load Google's scripts early so the sign-in pop-up opens straight from the click. */
export function preloadGoogleDrive(): void {
  if (!googleDriveConfigured || typeof window === "undefined") return;
  loadScript(GSI_SRC).catch(() => {});
  loadPicker().catch(() => {});
}

let token: { value: string; expires: number } | null = null;

function getToken(): Promise<string> {
  if (token && token.expires > Date.now() + 60_000) return Promise.resolve(token.value);
  return loadScript(GSI_SRC).then(() => new Promise<string>((resolve, reject) => {
    const client = (window as any).google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPE,
      // Ask for drive.file only. By default Google adds every permission this account
      // ever granted the project (e.g. the old YouTube agent's), and drive.file can't
      // be requested together with those.
      include_granted_scopes: false,
      callback: (r: any) => {
        if (r?.error || !r?.access_token) { reject(new Error("Google didn't allow access — please try again.")); return; }
        token = { value: r.access_token, expires: Date.now() + Number(r.expires_in || 3600) * 1000 };
        resolve(r.access_token);
      },
      error_callback: (e: any) => reject(new Error(
        e?.type === "popup_closed" ? "cancelled"
          : e?.type === "popup_failed_to_open" ? "Your browser blocked Google's sign-in window — allow pop-ups for this site and try again."
            : "Google sign-in didn't finish — please try again.",
      )),
    });
    client.requestAccessToken({ prompt: "" });
  }));
}

function openPicker(accessToken: string): Promise<DrivePick[]> {
  return loadPicker().then(() => new Promise<DrivePick[]>((resolve) => {
    const gp = (window as any).google.picker;
    const mine = new gp.DocsView(gp.ViewId.DOCS)
      .setIncludeFolders(true).setSelectFolderEnabled(false).setMimeTypes(PICK_TYPES).setMode(gp.DocsViewMode.LIST);
    const shared = new gp.DocsView(gp.ViewId.DOCS)
      .setEnableDrives(true).setIncludeFolders(true).setSelectFolderEnabled(false).setMimeTypes(PICK_TYPES).setMode(gp.DocsViewMode.LIST);
    const picker = new gp.PickerBuilder()
      .setTitle("Choose documents to track")
      .addView(mine)
      .addView(shared)
      .enableFeature(gp.Feature.MULTISELECT_ENABLED)
      .enableFeature(gp.Feature.SUPPORT_DRIVES)
      .setMaxItems(MAX_PICK)
      .setOAuthToken(accessToken)
      .setDeveloperKey(API_KEY)
      .setAppId(APP_ID)
      .setCallback((data: any) => {
        const action = data?.[gp.Response.ACTION];
        if (action === gp.Action.PICKED) {
          const docs: any[] = data[gp.Response.DOCUMENTS] || [];
          resolve(docs.map((d) => ({
            id: String(d[gp.Document.ID]),
            name: String(d[gp.Document.NAME] || "document"),
            mimeType: String(d[gp.Document.MIME_TYPE] || ""),
            sizeBytes: Number(d.sizeBytes || 0),
          })));
        } else if (action === gp.Action.CANCEL) resolve([]);
      })
      .build();
    picker.setVisible(true);
  }));
}

/**
 * Sign in (pop-up, only the first time in an hour) and let the customer pick files.
 * Resolves with [] when they cancel. Call it straight from a click.
 */
export async function pickFromGoogleDrive(): Promise<{ picks: DrivePick[]; accessToken: string }> {
  if (!googleDriveConfigured) throw new Error("Google Drive isn't set up on this site yet.");
  let accessToken: string;
  try {
    accessToken = await getToken();
  } catch (e) {
    if ((e as Error).message === "cancelled") return { picks: [], accessToken: "" };
    throw e;
  }
  const picks = await openPicker(accessToken);
  return { picks, accessToken };
}

/** Download one picked file in the browser. Google Docs are saved as PDF. */
export async function downloadDriveFile(pick: DrivePick, accessToken: string): Promise<File> {
  const isDoc = pick.mimeType === GOOGLE_DOC;
  const id = encodeURIComponent(pick.id);
  const url = isDoc
    ? `https://www.googleapis.com/drive/v3/files/${id}/export?mimeType=application%2Fpdf`
    : `https://www.googleapis.com/drive/v3/files/${id}?alt=media&supportsAllDrives=true`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) {
    if (res.status === 401) token = null;
    throw new Error(res.status === 403 && isDoc
      ? "Google Drive couldn't turn this Google Doc into a PDF (Google allows up to 10 MB) — download it as PDF and upload that"
      : `Google Drive didn't send this file (error ${res.status})`);
  }
  const blob = await res.blob();
  const name = isDoc && !/\.pdf$/i.test(pick.name) ? `${pick.name}.pdf` : pick.name;
  return new File([blob], name, { type: isDoc ? "application/pdf" : pick.mimeType || blob.type });
}
