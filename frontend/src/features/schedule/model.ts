import { ACADEMIC_KINDS, type AcademicItem, type AcademicKind } from "../academic/model.ts";

export const FAP = "https://fap.fpt.edu.vn";
export const FAP_WEEK = "/WeeklyTimetable";
export const FAP_EXAMS = "/ExamSchedule";
export const FAP_LOGIN = "/Auth/Login";
export const VN = "Asia/Ho_Chi_Minh";
export const CACHE_KEY = "schedule";
export const STATUS_KEY = "syncStatus";
export const EXTENSION_WEEKS = 12;

export type Account = { id: string; name: string };
export type Timed = { date: string; start?: string; end?: string };
export type Lesson = Timed & { subject: string; slot: number; room?: string };
export type Exam = Timed & { subject: string; room?: string; format?: string; kind?: string; note?: string };
export type Saved<T> = { items: T[]; updatedAt: string };

export type Report = {
  first: string;
  last: string;
  hasEnd: boolean;
  pending: Record<string, string>;
};

export type Cache = {
  account: Account;
  weeks: Record<string, Saved<Lesson>>;
  exams?: Saved<Exam>;
  academic?: Partial<Record<AcademicKind, Saved<AcademicItem>>>;
  report?: Report;
};

export type SyncMode = "all" | "retry" | "extend";
export type SyncStatus =
  | { kind: "running"; done: number; total: number; scope?: string }
  | { kind: "switch"; account: Account; mode: SyncMode }
  | { kind: "login" | "error"; message: string };

export type CalendarAction = { type: "calendar-connect" | "calendar-sync" | "calendar-disconnect" };

export type Action =
  | { type: "start"; mode: SyncMode; confirmId?: string }
  | { type: "clear" }
  | { type: "dismiss" }
  | { type: "status" }
  | CalendarAction;

const dateInVietnam = new Intl.DateTimeFormat("sv-SE", { timeZone: VN });
const timeInVietnam = new Intl.DateTimeFormat("en-GB", {
  timeZone: VN, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function todayVN(at = new Date()) {
  return dateInVietnam.format(at);
}

export function clockVN(at: Date) {
  return timeInVietnam.format(at);
}

export function addDays(day: string, amount: number) {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

export function monday(day: string) {
  return addDays(day, -((new Date(day).getUTCDay() + 6) % 7));
}

export function parseDate(text: string) {
  const local = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const day = local ? `${local[3]}-${local[2].padStart(2, "0")}-${local[1].padStart(2, "0")}` : text;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const date = new Date(day);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === day ? day : undefined;
}

export function isoWeekMonday(value: string) {
  const iso = /^(\d{4})-W(0[1-9]|[1-4]\d|5[0-3])$/.exec(value);
  if (!iso || iso[1] === "0000") return undefined;
  const day = addDays(monday(`${iso[1]}-01-04`), (Number(iso[2]) - 1) * 7);
  return addDays(day, 3).startsWith(iso[1]) ? day : undefined;
}

export function sortByTime(a: Timed, b: Timed) {
  return a.date.localeCompare(b.date) || (a.start ?? "24:00").localeCompare(b.start ?? "24:00");
}

export function lessonFocus(lessons: Lesson[], date: string, time: string) {
  const items = lessons.filter(lesson => lesson.date === date).sort(sortByTime);
  return {
    current: items.find(({ start, end }) => start && end && start <= time && time < end),
    next: items.find(({ start }) => start && start > time),
  };
}

export function planSync(cache: Cache, today: string, lastFromFap: string | undefined, mode: SyncMode): Report {
  const first = monday(today);
  const previous = cache.report;
  const bound = lastFromFap && lastFromFap >= first ? lastFromFap : undefined;
  let furthest = addDays(first, EXTENSION_WEEKS * 7);
  for (const week of [...Object.keys(cache.weeks), previous?.last ?? first]) {
    if (week > furthest) furthest = week;
  }
  // ponytail: Probe one term at a time until FAP exposes a published end date.
  const last = bound ?? (mode === "extend" && previous ? addDays(furthest, EXTENSION_WEEKS * 7) : furthest);
  const hasEnd = Boolean(bound);

  if (mode === "retry" && previous?.first === first && previous.last === last && previous.hasEnd === hasEnd) {
    return { ...previous, pending: { ...previous.pending } };
  }

  const extending = mode === "extend" && previous?.first === first && !previous.hasEnd && !hasEnd;
  const pending: Record<string, string> = extending ? { ...previous.pending } : {};
  for (let week = extending ? addDays(previous.last, 7) : first; week <= last; week = addDays(week, 7)) {
    pending[week] = "";
  }
  if (!extending) pending.exams = "";
  if (mode !== "extend") for (const kind of ACADEMIC_KINDS) pending[kind] = "";
  return { first, last, hasEnd, pending };
}
