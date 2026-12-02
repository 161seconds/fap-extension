import { addDays, parseDate, VN, type Cache, type Timed } from "../schedule/model.ts";

const marker = "fapQuickView";
const google = "https://www.googleapis.com/calendar/v3";
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export class CalendarError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

type EventBody = {
  summary: string;
  location: string;
  description: string;
  start: { date: string } | { dateTime: string; timeZone: string };
  end: { date: string } | { dateTime: string; timeZone: string };
  transparency: "opaque" | "transparent";
  extendedProperties: { private: Record<string, string> };
};
type Desired = EventBody & { id: string };
type Remote = { id: string; status?: string; extendedProperties?: EventBody["extendedProperties"] };

async function digest(value: unknown) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function planCalendar(cache: Cache, today: string) {
  const scopes = new Set<string>();
  const desired: Desired[] = [];
  const counts = new Map<string, number>();
  const report = cache.report;
  const pending = report?.pending ?? {};

  async function add(scope: string, item: Timed & { subject: string; room?: string }, unique: number | string, notes: string[]) {
    if (item.date < today || !parseDate(item.date)) return;
    const key = JSON.stringify([scope, item.date, item.subject, unique]);
    const ordinal = counts.get(key) ?? 0;
    counts.set(key, ordinal + 1);
    const id = "fap" + await digest([key, ordinal]);

    const { date, start, end } = item;
    const timed = start && end && clock.test(start) && clock.test(end) && start < end;
    if (!timed) notes.push(start ? `Giờ FAP ${start}${end ? " – " + end : ""}` : "Chưa có giờ");
    const fields = {
      summary: item.subject,
      location: item.room ?? "",
      description: notes.join("\n").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"),
      start: timed ? { dateTime: `${date}T${start}:00+07:00`, timeZone: VN } : { date },
      end: timed ? { dateTime: `${date}T${end}:00+07:00`, timeZone: VN } : { date: addDays(date, 1) },
      transparency: timed ? "opaque" as const : "transparent" as const,
    };
    desired.push({
      id, ...fields, extendedProperties: {
        private: { [marker]: "1", fapId: id, fapScope: scope, fapDate: date, fapVersion: await digest(fields) },
      },
    });
  }

  for (const [week, saved] of Object.entries(cache.weeks)) {
    if (addDays(week, 6) < today || Object.hasOwn(pending, week)
      || (report && (week < report.first || week > report.last))) continue;
    scopes.add(week);
    for (const item of saved.items) await add(week, item, item.slot, [`Slot ${item.slot}`]);
  }
  if (cache.exams && !Object.hasOwn(pending, "exams")) {
    scopes.add("exams");
    for (const item of cache.exams.items) {
      await add("exams", item, item.kind ?? "", [item.kind, item.format, item.note].filter((note): note is string => Boolean(note)));
    }
  }
  return { scopes, desired };
}

export async function calendarRequest<T>(path: string, token: string, signal: AbortSignal, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(google + path, {
    method,
    headers: { Authorization: "Bearer " + token, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  if (!response.ok) throw new CalendarError(`Google Calendar trả lỗi HTTP ${response.status}. Thử lại.`, response.status);
  if (response.status === 204) return undefined as T;
  return await response.json() as T;
}

const collection = (id: string) => "/calendars/" + encodeURIComponent(id) + "/events";
const managed = (item: Remote) => {
  const properties = item.extendedProperties?.private;
  return properties?.[marker] === "1" && /^fap[0-9a-f]{64}$/.test(properties.fapId)
    && typeof item.id === "string" && item.id.length > 0 ? properties : undefined;
};

export async function listManagedEvents(id: string, token: string, signal: AbortSignal) {
  const events: Remote[] = [];
  const seen = new Set<string>();
  const query = new URLSearchParams({
    privateExtendedProperty: `${marker}=1`, maxResults: "2500",
    fields: "kind,items(id,status,extendedProperties/private),nextPageToken",
  });
  while (true) {
    const page = await calendarRequest<{ kind?: string; items?: Remote[]; nextPageToken?: string }>(
      collection(id) + "?" + query, token, signal);
    if (page.kind !== "calendar#events" || (page.items !== undefined && !Array.isArray(page.items))) {
      throw new CalendarError("Google Calendar trả danh sách lịch sai cấu trúc.");
    }
    events.push(...(page.items ?? []).filter(item => item && item.status !== "cancelled" && managed(item)));
    if (!page.nextPageToken) return events;
    if (seen.has(page.nextPageToken)) throw new CalendarError("Google Calendar trả phân trang không hợp lệ.");
    seen.add(page.nextPageToken);
    query.set("pageToken", page.nextPageToken);
  }
}

export async function applyCalendarPlan(
  calendarId: string, token: string, signal: AbortSignal,
  plan: Awaited<ReturnType<typeof planCalendar>>, existing: Remote[], today: string,
  progress: () => Promise<void>,
) {
  const path = collection(calendarId);
  const byKey = new Map<string, Remote>();
  const keep = new Set<string>();
  for (const item of existing) {
    const key = managed(item)?.fapId;
    if (key && !byKey.has(key)) byKey.set(key, item);
  }

  for (const { id, ...event } of plan.desired) {
    signal.throwIfAborted();
    let previous = byKey.get(id);
    if (!previous) {
      try {
        await calendarRequest(path + "?sendUpdates=none", token, signal, "POST", { id, ...event });
        await progress();
        continue;
      } catch (error) {
        if (!(error instanceof CalendarError) || error.status !== 409) throw error;
      }

      try {
        previous = await calendarRequest<Remote>(path + "/" + id, token, signal);
        if (previous.status !== "cancelled" && managed(previous)?.fapId !== id) {
          throw new CalendarError("Mã sự kiện trùng với sự kiện ngoài FAP.");
        }
      } catch (error) {
        if (!(error instanceof CalendarError) || (error.status !== 404 && error.status !== 410)) throw error;
      }
      if (!previous || previous.status === "cancelled") {
        await calendarRequest(path + "?sendUpdates=none", token, signal, "POST", event);
        await progress();
        continue;
      }
    }

    keep.add(previous.id);
    if (managed(previous)?.fapVersion === event.extendedProperties.private.fapVersion) continue;
    await calendarRequest(path + "/" + encodeURIComponent(previous.id) + "?sendUpdates=none", token, signal, "PUT", event);
    await progress();
  }

  for (const item of existing) {
    const properties = managed(item);
    if (!properties || !plan.scopes.has(properties.fapScope) || !parseDate(properties.fapDate)
      || properties.fapDate < today || keep.has(item.id)) continue;
    try {
      await calendarRequest<void>(path + "/" + encodeURIComponent(item.id) + "?sendUpdates=none", token, signal, "DELETE");
    } catch (error) {
      if (!(error instanceof CalendarError) || (error.status !== 404 && error.status !== 410)) throw error;
    }
    await progress();
  }
}
