import { todayVN, VN, type Cache, type CalendarAction } from "../schedule/model.ts";
import { applyCalendarPlan, CalendarError, calendarRequest, listManagedEvents, planCalendar } from "./events.ts";

const oauthBase = "http://127.0.0.1:5163/api/v1/extension/calendar";
export const CALENDAR_KEY = "googleCalendar";
export const CALENDAR_ACTIVITY = "googleCalendarActivity";

export type CalendarConnection = {
  accountId: string;
  refreshToken?: string;
  calendarId?: string;
  updatedAt?: string;
  error?: string;
};
export type CalendarActivity = { kind: "connecting" } | { kind: "syncing"; changes: number };
type GoogleToken = { accessToken: string; refreshToken?: string | null };

async function oauth<T>(path: "authorize" | "token", body: unknown, signal: AbortSignal): Promise<T> {
  const response = await fetch(oauthBase + "/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  if (response.status === 503 || response.status === 404) {
    throw new CalendarError("API .NET chưa cấu hình OAuth Google Calendar. Xem README.");
  }
  if (response.status === 403) throw new CalendarError("Extension ID chưa khớp cấu hình Google Calendar trong API .NET.");
  if (response.status === 401) throw new CalendarError("Phiên Google đã hết hạn. Kết nối lại Google Calendar.", 401);
  if (!response.ok) throw new CalendarError("API .NET không đổi được quyền Google Calendar. Thử lại.");
  return await response.json() as T;
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function connect(signal: AbortSignal) {
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const { url } = await oauth<{ url: string }>("authorize", { state, challenge }, signal);
  const auth = new URL(url);
  if (auth.origin !== "https://accounts.google.com" || auth.pathname !== "/o/oauth2/v2/auth") {
    throw new CalendarError("URL đăng nhập Google sai cấu hình.");
  }

  signal.throwIfAborted();
  let redirect: string | undefined;
  try {
    redirect = await Promise.race([
      chrome.identity.launchWebAuthFlow({ url, interactive: true }),
      new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })),
    ]);
  } catch {
    signal.throwIfAborted();
    throw new CalendarError("Chưa hoàn tất kết nối Google Calendar.");
  }
  if (!redirect) throw new CalendarError("Google chưa trả kết quả đăng nhập.");
  const callback = new URL(redirect);
  const code = callback.searchParams.get("code");
  if (callback.origin + callback.pathname !== chrome.identity.getRedirectURL("google-calendar")
    || callback.searchParams.get("state") !== state || !code || callback.searchParams.has("error")) {
    throw new CalendarError("Google Calendar chưa cấp quyền. Kết nối lại.");
  }
  const grant = await oauth<GoogleToken>("token", { code, verifier }, signal);
  if (!grant.refreshToken || !grant.accessToken) {
    throw new CalendarError("Google chưa cấp quyền đồng bộ lâu dài. Kết nối lại.");
  }
  return { accessToken: grant.accessToken, refreshToken: grant.refreshToken };
}

export async function runCalendar(cache: Cache | undefined, action: CalendarAction["type"] | "after-fap", signal: AbortSignal) {
  if (!cache) return;
  const local = await chrome.storage.local.get<{ [CALENDAR_KEY]?: CalendarConnection }>([CALENDAR_KEY]);
  const saved = local[CALENDAR_KEY];
  const accountId = cache.account.id;
  const state: CalendarConnection = saved?.accountId === accountId ? saved : { accountId };
  const save = async () => {
    signal.throwIfAborted();
    await chrome.storage.local.set({ [CALENDAR_KEY]: state });
  };
  const activity = (value: CalendarActivity) => chrome.storage.session.set({ [CALENDAR_ACTIVITY]: value });

  if (action === "calendar-disconnect") {
    delete state.refreshToken;
    delete state.error;
    await save();
    return;
  }
  if (action === "after-fap" && !state.refreshToken) return;

  try {
    let accessToken: string | undefined;
    if (action === "calendar-connect") {
      await activity({ kind: "connecting" });
      const grant = await connect(signal);
      state.refreshToken = grant.refreshToken;
      accessToken = grant.accessToken;
      delete state.error;
      await save();
    }
    if (!state.refreshToken) throw new CalendarError("Kết nối Google Calendar trước.");

    const today = todayVN();
    const plan = await planCalendar(cache, today);
    if (!plan.scopes.size || (!plan.desired.length && !state.calendarId)) return;

    let changes = 0;
    const progress = () => activity({ kind: "syncing", changes: ++changes });
    await activity({ kind: "syncing", changes });
    if (!accessToken) {
      const grant = await oauth<GoogleToken>("token", { refreshToken: state.refreshToken }, signal);
      if (!grant.accessToken) throw new CalendarError("Google chưa cấp quyền truy cập lịch.");
      accessToken = grant.accessToken;
      if (grant.refreshToken && grant.refreshToken !== state.refreshToken) {
        state.refreshToken = grant.refreshToken;
        await save();
      }
    }

    let existing = state.calendarId ? await listManagedEvents(state.calendarId, accessToken, signal).catch(error => {
      if (error instanceof CalendarError && (error.status === 404 || error.status === 410)) return undefined;
      throw error;
    }) : undefined;
    if (!existing) {
      if (!plan.desired.length) return;
      const created = await calendarRequest<{ id?: string }>("/calendars", accessToken, signal, "POST",
        { summary: "FAP Quick View", timeZone: VN });
      if (typeof created.id !== "string" || !created.id) throw new CalendarError("Google chưa trả ID của lịch FAP.");
      state.calendarId = created.id;
      existing = [];
      await save();
    }

    await applyCalendarPlan(state.calendarId!, accessToken, signal, plan, existing, today, progress);
    state.updatedAt = new Date().toISOString();
    delete state.error;
    await save();
  } catch (error) {
    if (signal.aborted) return;
    if (error instanceof CalendarError && error.status === 401) delete state.refreshToken;
    state.error = error instanceof CalendarError ? error.message : "Không kết nối được API .NET hoặc Google Calendar. Thử lại.";
    await save();
  } finally {
    await chrome.storage.session.remove(CALENDAR_ACTIVITY);
  }
}
