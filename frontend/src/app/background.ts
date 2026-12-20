import {
  ACADEMIC_KINDS, isAcademicKind, type AcademicItem, type AcademicKind, type AcademicPage,
} from "../features/academic/model.ts";
import { FapError } from "../features/schedule/fap.ts";
import { CALENDAR_ACTIVITY, CALENDAR_KEY, runCalendar, type CalendarActivity } from "../features/calendar/calendar.ts";
import {
  CACHE_KEY, FAP, FAP_EXAMS, FAP_LOGIN, FAP_WEEK, STATUS_KEY, planSync, sortByTime, todayVN,
  type Action, type Cache, type Exam, type Lesson, type SyncStatus,
} from "../features/schedule/model.ts";
import type { ExamPage, Inspection, ReaderCommand, ReaderReply } from "./reader.ts";

type Run = { controller: AbortController; tabId?: number; loginTab?: boolean; done: Promise<void> };
type Start = Extract<Action, { type: "start" }>;

let active: Run | undefined;
let clearing: Promise<void> | undefined;

function publish(status?: SyncStatus) {
  return status
    ? chrome.storage.session.set({ [STATUS_KEY]: status })
    : chrome.storage.session.remove(STATUS_KEY);
}

const ready = (async () => {
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  const { [STATUS_KEY]: status, [CALENDAR_ACTIVITY]: calendarActivity } = await chrome.storage.session.get<{
    [STATUS_KEY]?: SyncStatus;
    [CALENDAR_ACTIVITY]?: CalendarActivity;
  }>([STATUS_KEY, CALENDAR_ACTIVITY]);
  if (status?.kind === "running") {
    await publish({ kind: "error", message: "Đồng bộ bị gián đoạn. Có thể thử lại phần chưa tải." });
  }
  if (calendarActivity) await chrome.storage.session.remove(CALENDAR_ACTIVITY);
})();

async function extensionConfig(signal: AbortSignal) {
  const fallback = { requestTimeoutSeconds: 15, minimumSupportedVersion: "0.3.0" };
  try {
    const response = await fetch("http://127.0.0.1:5163/api/v1/extension/config", {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]),
    });
    if (!response.ok) return fallback;
    const config = await response.json();
    const { requestTimeoutSeconds, minimumSupportedVersion } = config;
    return Number.isInteger(requestTimeoutSeconds) && requestTimeoutSeconds >= 1 && requestTimeoutSeconds <= 25
      && typeof minimumSupportedVersion === "string" && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(minimumSupportedVersion)
      ? { requestTimeoutSeconds, minimumSupportedVersion }
      : fallback;
  } catch {
    return fallback;
  }
}

async function openReader(run: Run, timeoutMs: number) {
  const tab = await chrome.tabs.create({ url: FAP + FAP_WEEK, active: false });
  if (tab.id === undefined) throw new FapError("load", "Không mở được tab FAP.");
  const id = run.tabId = tab.id;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    run.controller.signal.throwIfAborted();
    const current = await chrome.tabs.get(id);
    if (current.status === "complete" && !current.pendingUrl && current.url
      && new URL(current.url).origin === FAP) {
      try {
        await chrome.scripting.executeScript({ target: { tabId: id }, files: ["reader.js"] });
      } catch {
        throw new FapError("load", "Không đọc được tab FAP. Kiểm tra quyền truy cập và tải lại FAP.");
      }
      return id;
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new FapError("load", "Tab FAP chưa tải xong. Kiểm tra mạng rồi thử lại.");
}

async function ask<T>(id: number, command: ReaderCommand) {
  const reply: ReaderReply<T> | undefined = await chrome.tabs.sendMessage(id, command, { frameId: 0 });
  if (!reply) throw new FapError("load", "Tab FAP đã thay đổi hoặc bị đóng.");
  if (!reply.ok) throw new FapError(reply.code, reply.message, reply.account);
  return reply.value;
}

async function loadExams(id: number, accountId: string, today: string, timeoutMs: number, signal: AbortSignal) {
  const items = new Map<string, Exam>();
  const urls = new Set([FAP + FAP_EXAMS]);
  const visited = new Set<string>();
  for (const url of urls) {
    signal.throwIfAborted();
    if (visited.has(url)) continue;
    const page = await ask<ExamPage>(id, { type: "exam", url, accountId, today, timeoutMs });
    visited.add(url);
    visited.add(page.url);
    for (const item of page.items) items.set(JSON.stringify(item), item);
    for (const link of page.links) urls.add(link);
  }
  return [...items.values()].sort(sortByTime);
}

async function loadAcademic(id: number, kind: AcademicKind, accountId: string, timeoutMs: number, signal: AbortSignal) {
  function loadPage(termId?: string, courseId?: string) {
    signal.throwIfAborted();
    return ask<AcademicPage>(id, { type: "academic", kind, termId, courseId, accountId, timeoutMs });
  }
  const first = await loadPage();
  if (!first.terms.length) return [{ tables: first.tables, empty: first.empty }];

  const items: AcademicItem[] = [];
  for (const term of first.terms) {
    const termPage = first.termId === term.id ? first : await loadPage(term.id);
    if (!termPage.courses.length) items.push({ term, tables: termPage.tables, empty: termPage.empty });
    for (const course of termPage.courses) {
      const page = termPage.courseId === course.id ? termPage : await loadPage(term.id, course.id);
      items.push({ term, course, tables: page.tables, empty: page.empty });
    }
  }
  return items;
}

async function synchronize(run: Run, command: Start) {
  const signal = run.controller.signal;
  let status: SyncStatus | undefined;

  try {
    await publish({ kind: "running", done: 0, total: 0 });
    const config = await extensionConfig(signal);
    signal.throwIfAborted();
    if (chrome.runtime.getManifest().version.localeCompare(config.minimumSupportedVersion, "en", { numeric: true }) < 0) {
      throw new FapError("load", `Cần extension phiên bản ${config.minimumSupportedVersion} trở lên để đồng bộ.`);
    }

    const timeoutMs = config.requestTimeoutSeconds * 1000;
    const id = await openReader(run, timeoutMs);
    const { account, last } = await ask<Inspection>(id, { type: "inspect" });
    const { [CACHE_KEY]: saved } = await chrome.storage.local.get<{ [CACHE_KEY]?: Cache }>([CACHE_KEY]);
    if (saved && saved.account.id !== account.id && command.confirmId !== account.id) {
      status = { kind: "switch", account, mode: command.mode };
      return;
    }
    if (command.confirmId && command.confirmId !== account.id) {
      throw new FapError("load", "Tài khoản FAP đã thay đổi. Bấm đồng bộ để kiểm tra lại.");
    }

    const cache: Cache = saved?.account.id === account.id ? { ...saved, account } : { account, weeks: {} };
    const today = todayVN();
    const report = cache.report = planSync(cache, today, last, command.mode);
    const priority = [report.first, "exams", ...ACADEMIC_KINDS];
    const scopes = [
      ...priority.filter(scope => Object.hasOwn(report.pending, scope)),
      ...Object.keys(report.pending).filter(scope => !priority.includes(scope)).sort(),
    ];

    signal.throwIfAborted();
    if (saved && saved.account.id !== account.id) await chrome.storage.local.remove(CALENDAR_KEY);
    signal.throwIfAborted();
    await chrome.storage.local.set({ [CACHE_KEY]: cache });
    for (const [done, scope] of scopes.entries()) {
      signal.throwIfAborted();
      await publish({ kind: "running", done, total: scopes.length, scope });
      try {
        if (scope === "exams") {
          const items = await loadExams(id, account.id, today, timeoutMs, signal);
          signal.throwIfAborted();
          cache.exams = { items, updatedAt: new Date().toISOString() };
        } else if (isAcademicKind(scope)) {
          // shortcut: Retry the whole report; checkpoint by course if replay becomes slow.
          const items = await loadAcademic(id, scope, account.id, timeoutMs, signal);
          signal.throwIfAborted();
          cache.academic = { ...cache.academic, [scope]: { items, updatedAt: new Date().toISOString() } };
        } else {
          const items = await ask<Lesson[]>(id, { type: "week", week: scope, accountId: account.id, timeoutMs });
          signal.throwIfAborted();
          cache.weeks[scope] = { items, updatedAt: new Date().toISOString() };
        }
        delete report.pending[scope];
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof FapError && error.code !== "load") throw error;
        report.pending[scope] = error instanceof FapError ? error.message : "Không kết nối được tab FAP.";
      }
      signal.throwIfAborted();
      await chrome.storage.local.set({ [CACHE_KEY]: cache });
    }
    return cache;
  } catch (error) {
    if (signal.aborted) return;
    if (error instanceof FapError && error.code === "login") {
      status = { kind: "login", message: error.message };
      if (run.tabId !== undefined) {
        await chrome.tabs.update(run.tabId, { active: true, url: FAP + FAP_LOGIN })
          .then(() => { run.loginTab = true; }, () => {});
      }
      if (!run.loginTab) await chrome.tabs.create({ url: FAP + FAP_LOGIN }).catch(() => {});
    } else if (error instanceof FapError && error.account) {
      status = { kind: "switch", account: error.account, mode: command.mode };
    } else {
      status = {
        kind: "error",
        message: error instanceof FapError ? error.message : "Không hoàn tất được đồng bộ. Thử lại.",
      };
    }
  } finally {
    if (run.tabId !== undefined && !run.loginTab) await chrome.tabs.remove(run.tabId).catch(() => {});
    if (!signal.aborted) await publish(status);
  }
}

function clear() {
  if (clearing) return clearing;
  const run = active;
  run?.controller.abort();
  clearing = (async () => {
    if (run?.tabId !== undefined && !run.loginTab) await chrome.tabs.remove(run.tabId).catch(() => {});
    await run?.done;
    await chrome.storage.local.remove([CACHE_KEY, CALENDAR_KEY]);
    await publish();
  })().finally(() => { clearing = undefined; });
  return clearing;
}

async function dispatch(action: Action) {
  await ready;
  if (action.type === "status") return { ok: true };
  if (action.type === "clear") {
    await clear();
  } else if (active || clearing) {
    return { ok: false, message: "Đang đồng bộ hoặc xóa dữ liệu." };
  } else if (action.type === "dismiss") {
    await publish();
  } else {
    const run: Run = { controller: new AbortController(), done: Promise.resolve() };
    active = run;
    run.done = (async () => {
      const cache = action.type === "start"
        ? await synchronize(run, action)
        : (await chrome.storage.local.get<{ [CACHE_KEY]?: Cache }>([CACHE_KEY]))[CACHE_KEY];
      run.controller.signal.throwIfAborted();
      await runCalendar(cache, action.type === "start" ? "after-fap" : action.type, run.controller.signal);
    })()
      .catch(() => {})
      .finally(() => { active = undefined; });
  }
  return { ok: true };
}

chrome.runtime.onMessage.addListener((action: Action, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("index.html")) return;
  void dispatch(action).then(respond, () => respond({ ok: false, message: "Không truy cập được bộ nhớ Chrome." }));
  return true;
});
