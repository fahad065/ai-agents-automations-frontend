// OneDrive / SharePoint file picker for the Document Tracker (Pro).
//
// Microsoft's own File Picker v8 (the window Microsoft 365 uses), following
// Microsoft's samples (github.com/OneDrive/samples, samples/file-picking):
//   1. MSAL signs the customer in with a Microsoft pop-up (returns to
//      /auth/microsoft-popup, which hands the result back to this tab).
//   2. Every token the picker and the download need is fetched BEFORE the
//      picker opens (at most one Microsoft pop-up per click — a second pop-up
//      in the same click is blocked by browsers; a still-missing permission is
//      remembered and asked for first on the next click).
//   3. The picker page opens inside a panel on our own page (an iframe, by form
//      POST — no second browser window to be blocked); it talks to us over a
//      MessageChannel, asks for tokens ("authenticate") and sends the picked
//      items ("pick").
//   4. Each picked file is downloaded here (Microsoft Graph gives a short-lived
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
// Asked for in the same sign-in so the picker's own permission needs no second pop-up.
const EXTRA_CONSENT: Record<MsKind, string[]> = {
  work: [],
  personal: ["OneDrive.ReadOnly"],
};
const PERSONAL_PICKER_SCOPES = ["OneDrive.ReadOnly"];
const PERSONAL_BASE = "https://onedrive.live.com/picker";
const MAX_PICK = 100;
const FILE_MAX = 25 * 1024 * 1024;
const FILTERS = [".pdf", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".heic", ".heif", ".tif", ".tiff"];

/** Shown to the customer; "retry" means: click again (Microsoft wanted one more OK, or a window was blocked). */
export class MicrosoftPickerError extends Error {
  constructor(message: string, readonly retry = false) { super(message); }
}

const apps: Partial<Record<MsKind, Promise<PublicClientApplication>>> = {};
const ready: Partial<Record<MsKind, PublicClientApplication>> = {};
// A permission Microsoft still needs the customer's OK for — asked first on the next click.
const pending: Partial<Record<MsKind, string[]>> = {};
// The customer's OneDrive for Business address, found once per account.
const workBase: Record<string, string> = {};
function getApp(kind: MsKind): Promise<PublicClientApplication> {
  let p = apps[kind];
  if (!p) {
    p = import("@azure/msal-browser").then(async ({ PublicClientApplication }) => {
      const app = new PublicClientApplication({
        auth: { clientId: CLIENT_ID, authority: AUTHORITY[kind], redirectUri: `${window.location.origin}/auth/microsoft-popup` },
        cache: { cacheLocation: "sessionStorage" },
      });
      await app.initialize();
      ready[kind] = app;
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

// MSAL keeps "a sign-in is in progress" in sessionStorage; a pop-up closed the
// hard way can leave it behind and block every later try.
function clearStaleInteraction(): void {
  try {
    for (const k of Object.keys(window.sessionStorage)) if (/interaction[._-]?status/i.test(k)) window.sessionStorage.removeItem(k);
  } catch { /* storage blocked */ }
}

function signInError(e: unknown, popupMessage: string): MicrosoftPickerError {
  const c = code(e);
  if (c === "user_cancelled") return new MicrosoftPickerError("cancelled");
  if (c === "popup_window_error" || c === "empty_window_error") return new MicrosoftPickerError(popupMessage);
  if (c === "interaction_in_progress") {
    clearStaleInteraction();
    return new MicrosoftPickerError("A Microsoft sign-in window was still open — close it and click OneDrive again.", true);
  }
  // Work/school accounts whose company only lets an IT admin approve new apps
  // (LogicMate isn't publisher-verified yet): AADSTS65001 / 90094 / 90095.
  const detail = `${(e as { errorMessage?: string })?.errorMessage || ""} ${(e as { subError?: string })?.subError || ""}`;
  if (/AADSTS(65001|90094|90095)|admin.{0,20}(consent|approv)|consent_required/i.test(detail) || c === "consent_required") {
    return new MicrosoftPickerError("Your company needs its IT admin to approve LogicMate once before you can pick files from OneDrive or SharePoint. Ask them to approve it in Microsoft (Enterprise apps → LogicMate), or send the request Microsoft offered, then try again.");
  }
  return new MicrosoftPickerError(`Microsoft sign-in didn't finish${c ? ` (${c})` : ""} — please try again.`);
}

interface Click { popupUsed: boolean }

/**
 * A token for `scopes`. Silent first; if Microsoft needs the customer's OK, use
 * this click's one pop-up — or, if it's already used, remember the permission
 * and ask the customer to click again (that click asks for it first).
 */
async function token(kind: MsKind, app: PublicClientApplication, account: AccountInfo, scopes: string[], click?: Click): Promise<string> {
  try {
    return (await app.acquireTokenSilent({ scopes, account })).accessToken;
  } catch {
    if (!click || click.popupUsed) {
      pending[kind] = scopes;
      throw new MicrosoftPickerError("Microsoft needs your OK for one more permission — click OneDrive again.", true);
    }
    click.popupUsed = true;
    try {
      return (await app.acquireTokenPopup({ scopes, account })).accessToken;
    } catch (e) {
      throw signInError(e, "Your browser blocked Microsoft's window — allow pop-ups for this site and click OneDrive again.");
    }
  }
}

async function json(url: string, bearer: string): Promise<Record<string, unknown> | null> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${bearer}` } });
  return res.ok ? (await res.json()) as Record<string, unknown> : null;
}

interface Panel { frame: HTMLIFrameElement; close: () => void; onClose: (() => void) | null }

/** A full-screen panel holding Microsoft's picker (closes on X or Escape). */
function openPanel(): Panel {
  const wrap = document.createElement("div");
  wrap.setAttribute("data-testid", "ms-picker-panel");
  wrap.style.cssText = "position:fixed;inset:0;z-index:2147483000;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:16px";
  const box = document.createElement("div");
  box.style.cssText = "position:relative;width:min(1080px,100%);height:min(680px,100%);background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.35)";
  const frame = document.createElement("iframe");
  frame.name = `lm-ms-picker-${Date.now()}`;
  frame.title = "Choose files from OneDrive";
  frame.style.cssText = "width:100%;height:100%;border:0;display:block";
  const x = document.createElement("button");
  x.type = "button";
  x.setAttribute("aria-label", "Close");
  x.textContent = "×";
  x.style.cssText = "position:absolute;top:6px;right:8px;z-index:1;width:32px;height:32px;border:0;border-radius:8px;background:rgba(255,255,255,.9);font:24px/1 system-ui,sans-serif;color:#334155;cursor:pointer";
  box.append(frame, x);
  wrap.append(box);
  document.body.append(wrap);
  const panel: Panel = {
    frame,
    onClose: null,
    close: () => {
      document.removeEventListener("keydown", onKey);
      wrap.remove();
    },
  };
  const userClose = () => { panel.close(); panel.onClose?.(); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") userClose(); };
  x.addEventListener("click", userClose);
  document.addEventListener("keydown", onKey);
  return panel;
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
  const click: Click = { popupUsed: false };
  const app = ready[kind] || await getApp(kind);
  let account = accountFor(app, kind);

  try {
    if (!account) {
      click.popupUsed = true;
      account = (await app.loginPopup({ scopes: LOGIN_SCOPES[kind], extraScopesToConsent: EXTRA_CONSENT[kind], prompt: "select_account" })).account;
      delete pending[kind];
    } else if (pending[kind]) {
      // Last click stopped at a permission Microsoft wanted an OK for — ask for it now, first.
      click.popupUsed = true;
      await app.acquireTokenPopup({ scopes: pending[kind]!, account });
      delete pending[kind];
    }
  } catch (e) {
    throw signInError(e, "Your browser blocked Microsoft's sign-in window — allow pop-ups for this site and try again.");
  }
  if (!account) return [];

  // Every token the picker and the downloads need, before anything opens.
  let baseUrl = PERSONAL_BASE;
  let pickerToken: string;
  if (kind === "personal") {
    pickerToken = await token(kind, app, account, PERSONAL_PICKER_SCOPES, click);
    await token(kind, app, account, GRAPH_SCOPES.personal, click);
  } else {
    const graphToken = await token(kind, app, account, GRAPH_SCOPES.work, click);
    baseUrl = workBase[account.homeAccountId] || "";
    if (!baseUrl) {
      const drive = await json(`${GRAPH}/v1.0/me/drive?$select=webUrl`, graphToken);
      const webUrl = String(drive?.webUrl || "");
      if (!webUrl) throw new MicrosoftPickerError("Couldn't find your OneDrive — make sure OneDrive is set up for your work account.");
      baseUrl = workBase[account.homeAccountId] = new URL(webUrl).origin;
    }
    pickerToken = await token(kind, app, account, [`${baseUrl}/.default`], click);
  }

  // Microsoft's picker, in a panel on this page (form POST into an iframe).
  const panel = openPanel();
  try {
    const channelId = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `lm-${Date.now()}-${Math.random()}`;
    const options = pickerOptions(kind, channelId);
    const qs = new URLSearchParams({ filePicker: JSON.stringify(options), locale: "en-us" });
    const action = kind === "personal" ? `${baseUrl}?${qs}` : `${baseUrl}/_layouts/15/FilePicker.aspx?${qs}`;
    const form = document.createElement("form");
    form.setAttribute("action", action);
    form.setAttribute("method", "POST");
    form.setAttribute("target", panel.frame.name);
    form.style.display = "none";
    const input = document.createElement("input");
    input.setAttribute("type", "hidden");
    input.setAttribute("name", "access_token");
    input.setAttribute("value", pickerToken);
    form.appendChild(input);
    document.body.append(form);
    form.submit();
    form.remove();
    const win = panel.frame.contentWindow;

    return await new Promise<MsPick[]>((resolve) => {
      let port: MessagePort | null = null;
      let done = false;
      const finish = (picks: MsPick[]) => {
        if (done) return;
        done = true;
        window.removeEventListener("message", onWindowMessage);
        port?.close();
        panel.close();
        resolve(picks);
      };
      panel.onClose = () => finish([]);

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
              reply(msg.id, { result: "token", token: await token(kind, app, account!, scopes) });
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
        if (!win || ev.source !== win) return;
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
    panel.close();
    if (e instanceof MicrosoftPickerError) throw e;
    throw new MicrosoftPickerError("OneDrive didn't open — please try again.");
  }
}

/** Download one picked file in the browser (Graph download link; SharePoint API as a fallback). */
export async function downloadMicrosoftFile(pick: MsPick, kind: MsKind): Promise<File> {
  const app = ready[kind] || await getApp(kind);
  const account = accountFor(app, kind);
  if (!account) throw new Error(`${pick.name}: Microsoft sign-in expired — pick it again`);
  const path = `/drives/${encodeURIComponent(pick.driveId)}/items/${encodeURIComponent(pick.id)}`;

  let meta: Record<string, unknown> | null = null;
  try {
    meta = await json(`${GRAPH}/v1.0${path}`, await token(kind, app, account, GRAPH_SCOPES[kind]));
  } catch { /* try the SharePoint endpoint below */ }
  let url = String(meta?.["@microsoft.graph.downloadUrl"] || "");
  if (!url && pick.endpoint) {
    const scopes = kind === "personal" ? PERSONAL_PICKER_SCOPES : [`${new URL(pick.endpoint).origin}/.default`];
    meta = await json(`${pick.endpoint.replace(/\/+$/, "")}${path}`, await token(kind, app, account, scopes));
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
