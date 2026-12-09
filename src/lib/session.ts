// Sign-in session in the browser ("Remember me", owner decision 2026-12-09).
//
// - Remember me ticked: signed in for 30 days; every visit that refreshes the
//   access token starts the 30 days again (the backend's refresh token says so).
// - Not ticked: the session ends when the browser is closed, and at the
//   latest after 12 hours.
//
// The access token (15 min) and refresh token live in localStorage; the
// `accessToken` cookie only tells the dashboard gate (src/proxy.ts) that a
// session exists. Without Remember me that cookie and `lm_session` are
// browser-session cookies, so closing the browser removes them.
import { useAuthStore } from "@/store/auth.store";

const REMEMBER_KEY = "lm_remember";
const REMEMBER_SECONDS = 30 * 24 * 60 * 60;

const isRemembered = () => {
  try { return localStorage.getItem(REMEMBER_KEY) !== "0"; } catch { return true; }
};

function setGateCookies(accessToken: string, remember: boolean) {
  const age = remember ? `; max-age=${REMEMBER_SECONDS}` : "";
  document.cookie = `accessToken=${accessToken}; path=/${age}; SameSite=Lax`;
  document.cookie = `lm_session=1; path=/; SameSite=Lax`;
}

export function startSession(accessToken: string, refreshToken: string, remember: boolean) {
  localStorage.setItem("accessToken", accessToken);
  localStorage.setItem("refreshToken", refreshToken);
  localStorage.setItem(REMEMBER_KEY, remember ? "1" : "0");
  setGateCookies(accessToken, remember);
}

// After a token refresh: same session type as at sign-in.
export function renewSession(accessToken: string, refreshToken?: string) {
  localStorage.setItem("accessToken", accessToken);
  if (refreshToken) localStorage.setItem("refreshToken", refreshToken);
  setGateCookies(accessToken, isRemembered());
}

export function endSession() {
  try {
    localStorage.removeItem("accessToken");
    localStorage.removeItem("refreshToken");
    localStorage.removeItem(REMEMBER_KEY);
  } catch { /* storage blocked */ }
  document.cookie = "accessToken=; path=/; max-age=0";
  document.cookie = "lm_session=; path=/; max-age=0";
  useAuthStore.getState().clearAuth();
}

// On page load: a not-remembered session whose browser was closed in
// between (its session cookie is gone) is signed out.
export function endSessionIfBrowserWasClosed() {
  try {
    if (localStorage.getItem(REMEMBER_KEY) !== "0") return;
    if (document.cookie.split("; ").some((c) => c.startsWith("lm_session="))) return;
    endSession();
  } catch { /* storage blocked */ }
}
