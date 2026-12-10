// OneDrive / SharePoint file picker for the Document Tracker (Pro).
//
// Microsoft's own File Picker v8 (the window Microsoft 365 uses), following
// Microsoft's samples (github.com/OneDrive/samples, samples/file-picking):
//   1. MSAL signs the customer in with a Microsoft pop-up (returns to
//      /auth/microsoft-popup, which hands the result back to this tab).
//   2. The picker page is opened in a pop-up with a form POST; it talks to us
//      over a MessageChannel and asks for tokens ("authenticate"), then sends
//      the picked items ("pick").
//   3. Each picked file is downloaded here (Microsoft Graph gives a short-lived
//      download link) and then uploaded through the normal POST /uploads flow.
// Read-only permissions, and only the files the customer picks. Tokens stay
// in this browser tab; LogicMate's servers never see them.
//
// "work"     = OneDrive for work or school + SharePoint sites (Microsoft 365)
// "personal" = OneDrive for a personal Microsoft account (outlook.com, hotmail…)
//
// Needs one public value on Vercel: NEXT_PUBLIC_MS_PICKER_CLIENT_ID
// (see backend docs/integrations/microsoft-onedrive-sharepoint-setup.md).

import type { AccountInfo, PublicClientApplication } from "@azure/msal-browser";

const CLIENT_ID = process.env.NEXT_PUBLIC_MS_PICKER_CLIENT_ID || "";
export const microsoftConfigured = Boolean(CLIENT_ID);

export type MsKind = "work" | "personal";

export interface MsPick {
  id: string;
  driveId: string;
  name: string;
  size: number;
  endpoint: string;
}

const CONSUMER_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad";
const AUTHORITY: Record<MsKind, string> = {
  work: "https://login.microsoftonline.com/organizations",
  personal: "https://login.microsoftonline.com/consumers",
};
const GRAPH = "https://graph.microsoft.com";
const GRAPH_SCOPES: Record<MsKind, string[]> = {
  work: [`${GRAPH}/Files.Read.All`],
  personal: [`${GRAPH}/Files.Read`],
};
const LOGIN_SCOPES: Record<MsKind, string[]> = {
  work: ["User.Read", "Files.Read.All"],
  personal: ["User.Read", "Files.Read"],
};
const PERSONAL_PICKER_SCOPES = ["OneDrive.ReadOnly"];
const PERSONAL_BASE = "https://onedrive.live.com/picker";
const MAX_PICK = 100;
const FILE_MAX = 25 * 1024 * 1024;
const FILTERS = [".pdf", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".heic", ".heif", ".tif", ".tiff"];

/** Shown to the customer; "retry" means: click again (the browser blocked a second pop-up). */
export class MicrosoftPickerError extends Error {
  constructor(message: string, readonly retry = false) { super(message); }
}

const apps: Partial<Record<MsKind, Promise<PublicClientApplication>>> = {};
function getApp(kind: MsKind): Promise<PublicClientApplication> {
  let p = apps[kind];
  if (!p) {
    p = import("@azure/msal-browser").then(async ({ PublicClientApplication }) => {
      const app = new PublicClientApplication({
        auth: { clientId: CLIENT_ID, authority: AUTHORITY[kind], redirectUri: `${window.location.origin}/auth/microsoft-popup` },
        cache: { cacheLocation: "sessionStorage" },
      });
      await app.initialize();
      return app;
    });
    p.catch(() => { delete apps[kind]; });
    apps[kind] = p;
  }
  return p;
}

/** Load MSAL early so the sign-in pop-up opens straight from the click. */
export function preloadMicrosoft(): void {
  if (!microsoftConfigured || typeof window === "undefined") return;
  getApp("work").catch(() => {});
  getApp("personal").catch(() => {});
}

function accountFor(app: PublicClientApplication, kind: MsKind): AccountInfo | null {
  const all = app.getAllAccounts().filter((a) => (a.tenantId === CONSUMER_TENANT) === (kind === "personal"));
  return all[0] || null;
}

const code = (e: unknown) => String((e as { errorCode?: string })?.errorCode || "");

async function token(app: PublicClientApplication, account: AccountInfo, scopes: string[]): Promise<string> {
  try {
    return (await app.acquireTokenSilent({ scopes, account })).accessToken;
  } catch {
    try {
      return (await app.acquireTokenPopup({ scopes, account })).accessToken;
    } catch (e) {
      if (code(e) === "user_cancelled") throw new MicrosoftPickerError("cancelled");
      if (code(e) === "popup_window_error" || code(e) === "empty_window_error")
        throw new MicrosoftPickerError("Microsoft needs one more confirmation — click OneDrive again.", true);
      throw new MicrosoftPickerError("Microsoft didn't allow access — please try again.");
    }
  }
}

async function json(url: string, bearer: string): Promise<Record<string, unknown> | null> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${bearer}` } });
  return res.ok ? (await res.json()) as Record<string, unknown> : null;
}

function pickerOptions(kind: MsKind, channelId: string) {
  const base = {
    sdk: "8.0",
    entry: { oneDrive: { files: {} } },
    authentication: {},
    messaging: { origin: window.location.origin, channelId },
    selection: { mode: "multiple", maximumCount: MAX_PICK },
  };
  return kind === "work"
    ? { ...base, typesAndSources: { mode: "files", filters: FILTERS, pivots: { oneDrive: true, recent: true, shared: true, sharedLibraries: true } } }
    : { ...base, typesAndSources: { mode: "files", pivots: { oneDrive: true, recent: true } } };
}

/**
 * Sign in (pop-up, first time) and open Microsoft's picker.
 * Resolves with [] when the customer closes it. Call it straight from a click.
 */
export async function pickFromMicrosoft(kind: MsKind): Promise<MsPick[]> {
  if (!microsoftConfigured) throw new MicrosoftPickerError("OneDrive and SharePoint aren't switched on for this site yet — please try again later.");
  const app = await getApp(kind);
  let account = accountFor(app, kind);
  if (!account) {
    try {
      account = (await app.loginPopup({ scopes: LOGIN_SCOPES[kind], prompt: "select_account" })).account;
    } catch (e) {
      if (code(e) === "user_cancelled") return [];
      if (code(e) === "popup_window_error" || code(e) === "empty_window_error")
        throw new MicrosoftPickerError("Your browser blocked Microsoft's sign-in window — allow pop-ups for this site and try again.");
      throw new MicrosoftPickerError("Microsoft sign-in didn't finish — please try again.");
    }
  }

  // The picker opens in its own window. Right after a sign-in pop-up some
  // browsers block a second window; then one more click opens it.
  const win = window.open("", "LogicMatePicker", "width=1080,height=680");
  if (!win) throw new MicrosoftPickerError("Signed in to Microsoft — click it again to choose your files.", true);
  try {
    win.document.body.innerHTML = '<p style="font:15px system-ui,sans-serif;color:#444;padding:24px">Opening your files…</p>';
  } catch { /* the window may already be navigating */ }

  try {
    let baseUrl = PERSONAL_BASE;
    let pickerToken: string;
    if (kind === "personal") {
      pickerToken = await token(app, account, PERSONAL_PICKER_SCOPES);
    } else {
      const graphToken = await token(app, account, GRAPH_SCOPES.work);
      const drive = await json(`${GRAPH}/v1.0/me/drive?$select=webUrl`, graphToken);
      const webUrl = String(drive?.webUrl || "");
      if (!webUrl) throw new MicrosoftPickerError("Couldn't find your OneDrive — make sure OneDrive is set up for your work account.");
      baseUrl = new URL(webUrl).origin;
      pickerToken = await token(app, account, [`${baseUrl}/.default`]);
    }

    const channelId = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `lm-${Date.now()}-${Math.random()}`;
    const options = pickerOptions(kind, channelId);
    const qs = new URLSearchParams({ filePicker: JSON.stringify(options), locale: "en-us" });
    const action = kind === "personal" ? `${baseUrl}?${qs}` : `${baseUrl}/_layouts/15/FilePicker.aspx?${qs}`;
    const form = win.document.createElement("form");
    form.setAttribute("action", action);
    form.setAttribute("method", "POST");
    const input = win.document.createElement("input");
    input.setAttribute("type", "hidden");
    input.setAttribute("name", "access_token");
    input.setAttribute("value", pickerToken);
    form.appendChild(input);
    win.document.body.append(form);
    form.submit();

    return await new Promise<MsPick[]>((resolve) => {
      let port: MessagePort | null = null;
      let done = false;
      const finish = (picks: MsPick[]) => {
        if (done) return;
        done = true;
        window.removeEventListener("message", onWindowMessage);
        clearInterval(closedCheck);
        port?.close();
        try { win.close(); } catch { /* already closed */ }
        resolve(picks);
      };
      const closedCheck = setInterval(() => { if (win.closed) finish([]); }, 700);

      const reply = (id: string, data: Record<string, unknown>) => port?.postMessage({ type: "result", id, data });

      const onPortMessage = async (ev: MessageEvent) => {
        const msg = ev.data || {};
        if (msg.type !== "command") return;
        port?.postMessage({ type: "acknowledge", id: msg.id });
        const cmd = msg.data || {};
        switch (cmd.command) {
          case "authenticate": {
            try {
              const scopes = kind === "personal" ? PERSONAL_PICKER_SCOPES
                : cmd.type === "Graph" ? [`${GRAPH}/.default`]
                  : [`${String(cmd.resource || baseUrl).replace(/\/+$/, "")}/.default`];
              reply(msg.id, { result: "token", token: await token(app, account!, scopes) });
            } catch (e) {
              reply(msg.id, { result: "error", error: { code: "unableToObtainToken", message: (e as Error).message } });
            }
            break;
          }
          case "pick": {
            const items: Record<string, unknown>[] = Array.isArray(cmd.items) ? cmd.items : [];
            const picks = items.slice(0, MAX_PICK).map((it) => ({
              id: String(it.id || ""),
              driveId: String((it.parentReference as { driveId?: string } | undefined)?.driveId || ""),
              name: String(it.name || "document"),
              size: Number(it.size || 0),
              endpoint: String(it["@sharePoint.endpoint"] || ""),
            })).filter((p) => p.id && p.driveId);
            reply(msg.id, { result: "success" });
            finish(picks);
            break;
          }
          case "close":
            finish([]);
            break;
          default:
            reply(msg.id, { result: "error", error: { code: "unsupportedCommand", message: String(cmd.command) }, isExpected: true });
        }
      };

      const onWindowMessage = (ev: MessageEvent) => {
        if (ev.source !== win) return;
        const msg = ev.data || {};
        if (msg.type === "initialize" && msg.channelId === channelId && ev.ports?.[0]) {
          port = ev.ports[0];
          port.addEventListener("message", onPortMessage);
          port.start();
          port.postMessage({ type: "activate" });
        }
      };
      window.addEventListener("message", onWindowMessage);
    });
  } catch (e) {
    try { win.close(); } catch { /* ignore */ }
    if (e instanceof MicrosoftPickerError) throw e;
    throw new MicrosoftPickerError("OneDrive didn't open — please try again.");
  }
}

/** Download one picked file in the browser (Graph download link; SharePoint API as a fallback). */
export async function downloadMicrosoftFile(pick: MsPick, kind: MsKind): Promise<File> {
  const app = await getApp(kind);
  const account = accountFor(app, kind);
  if (!account) throw new Error(`${pick.name}: Microsoft sign-in expired — pick it again`);
  const path = `/drives/${encodeURIComponent(pick.driveId)}/items/${encodeURIComponent(pick.id)}`;

  let meta: Record<string, unknown> | null = null;
  try {
    meta = await json(`${GRAPH}/v1.0${path}`, await token(app, account, GRAPH_SCOPES[kind]));
  } catch { /* try the SharePoint endpoint below */ }
  let url = String(meta?.["@microsoft.graph.downloadUrl"] || "");
  if (!url && pick.endpoint) {
    const scopes = kind === "personal" ? PERSONAL_PICKER_SCOPES : [`${new URL(pick.endpoint).origin}/.default`];
    meta = await json(`${pick.endpoint.replace(/\/+$/, "")}${path}`, await token(app, account, scopes));
    url = String(meta?.["@content.downloadUrl"] || meta?.["@microsoft.graph.downloadUrl"] || "");
  }
  if (!url) throw new Error(`${pick.name}: OneDrive didn't send this file`);
  const size = Number(meta?.size || pick.size || 0);
  if (size > FILE_MAX) throw new Error(`${pick.name}: over 25 MB`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${pick.name}: OneDrive didn't send this file (error ${res.status})`);
  const blob = await res.blob();
  const name = String(meta?.name || pick.name);
  const type = String((meta?.file as { mimeType?: string } | undefined)?.mimeType || blob.type || "");
  return new File([blob], name, { type });
}
