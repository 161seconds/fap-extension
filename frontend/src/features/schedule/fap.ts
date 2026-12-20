import {
  addDays, FAP, FAP_EXAMS, isoWeekMonday, monday, parseDate, sortByTime,
  type Account, type Exam, type Lesson,
} from "./model.ts";

export class FapError extends Error {
  readonly code: "load" | "login" | "account";
  readonly account?: Account;

  constructor(code: FapError["code"], message: string, account?: Account) {
    super(message);
    this.code = code;
    this.account = account;
  }
}

export const text = (node?: Element | null) => node?.textContent?.replace(/\s+/g, " ").trim() ?? "";
export const normalize = (value: string) => value.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "")
  .replace(/đ/g, "d").replace(/[^a-z0-9]+/g, " ").trim();
const optional = (value: string) => /^[\s–—-]*$/.test(value) ? undefined : value;
const emptyWeek = /^(?:(?:hien(?: tai)? |tuan nay )?(?:khong co|khong tim thay|chua co) (?:du lieu )?(?:lich hoc|thoi khoa bieu|lop hoc|tiet hoc)|no (?:classes|lessons|timetable))\b/;
const emptyExams = /^(?:(?:hien(?: tai)? )?(?:ban )?(?:khong co|khong tim thay|chua co) (?:du lieu )?lich thi|no (?:exams|exam schedule))\b/;

export function isLogin(url: URL) {
  return /^\/auth\/login\/?$/i.test(url.pathname);
}

export function assertFapPage(doc: Document, url: URL) {
  if (/just a moment/i.test(doc.title) || doc.getElementById("challenge-error-text")) {
    throw new FapError("load", "FAP đang hiển thị trang chờ.");
  }
  if (isLogin(url) || doc.querySelector(".login-auth-backdrop, #login-card-tabs")) {
    throw new FapError("login", "Phiên FAP đã hết hạn. Đăng nhập FAP để đồng bộ.");
  }
  if (url.origin !== FAP) throw new FapError("load", "FAP trả về trang ngoài dự kiến.");
}

export function readAccount(doc: Document): Account {
  const topbar = doc.querySelector(".fap-topbar-user");
  const dropdown = doc.querySelector(".profile-dropdown .dropdown-header");
  const topbarId = text(topbar?.querySelector("h6")).toUpperCase();
  const dropdownId = text(dropdown?.querySelector("small")).toUpperCase();
  const id = topbarId || dropdownId;

  if (!/^[A-Z]{1,8}\d{3,16}$/.test(id) || (topbarId && dropdownId && topbarId !== dropdownId)) {
    throw new FapError("load", "Chưa xác minh được mã sinh viên từ FAP.");
  }
  return { id, name: text(topbar?.querySelector("h5")) || text(dropdown?.querySelector("h6")) || id };
}

export function expectAccount(doc: Document, accountId: string) {
  const account = readAccount(doc);
  if (account.id !== accountId) throw new FapError("account", "Tài khoản FAP đã thay đổi.", account);
}

export function publishedLastWeek(doc: Document) {
  return isoWeekMonday(doc.querySelector('input#weekly-timetable-week[type="week"]')?.getAttribute("max") ?? "");
}

export function displayedWeek(doc: Document) {
  const date = parseDate(doc.querySelector("#weekly-timetable-container")?.getAttribute("data-reference-date") ?? "");
  return date ? monday(date) : undefined;
}

function times(value: string) {
  const hours = Array.from(value.matchAll(/(?<!\d)([01]?\d|2[0-3])\s*[h:]\s*([0-5]\d)(?!\d)/gi),
    match => `${match[1].padStart(2, "0")}:${match[2]}`);
  return { start: hours[0], end: hours[1] };
}

function headerDate(value: string, date: string) {
  const local = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/.exec(value);
  const [year, month, day] = date.split("-");
  return local && Number(local[1]) === Number(day) && Number(local[2]) === Number(month)
    && (!local[3] || local[3] === year);
}

function cancelled(element: Element) {
  return element.matches(".text-decoration-line-through, [data-status='cancelled'], [data-status='canceled']")
    || Array.from(element.querySelectorAll(".badge")).some(badge =>
      /^(?:da huy|huy|cancelled|canceled)$/.test(normalize(text(badge))));
}

export function readWeek(doc: Document, week: string): Lesson[] {
  const fail = () => new FapError("load", "FAP trả thời khóa biểu sai tuần hoặc sai cấu trúc.");
  const shown = displayedWeek(doc);
  if (shown && shown !== week) throw fail();

  const root = doc.querySelector("#weekly-timetable-container") ?? doc;
  const table = Array.from(root.querySelectorAll("table")).find(candidate =>
    normalize(text(candidate.tHead?.rows[0]?.cells[0])) === "slot");
  const dates = Array.from({ length: 7 }, (_, index) => addDays(week, index));
  if (!table) {
    const caption = text(root.querySelector(".ri-calendar-week-line")?.parentElement);
    const [first, last] = caption.match(/\b\d{1,2}\/\d{1,2}(?:\/\d{4})?\b/g) ?? [];
    const hasRange = shown === week || (first && last && headerDate(first, week) && headerDate(last, dates[6]));
    if (hasRange && Array.from(root.querySelectorAll(".alert, .text-muted")).some(el => emptyWeek.test(normalize(text(el))))) {
      return [];
    }
    throw fail();
  }

  const headers = table.tHead?.rows[0]?.cells;
  if (!headers || headers.length !== 8 || dates.some((date, i) => !headerDate(text(headers[i + 1]), date))
    || !table.tBodies.length) throw fail();

  const lessons: Lesson[] = [];
  for (const row of Array.from(table.tBodies).flatMap(body => Array.from(body.rows))) {
    if (row.cells.length === 1 && row.cells[0].colSpan === 8 && emptyWeek.test(normalize(text(row)))) continue;
    const slot = text(row.cells[0]);
    if (row.cells.length !== 8 || !/^\d{1,3}$/.test(slot)) throw fail();

    for (const [index, cell] of Array.from(row.cells).slice(1).entries()) {
      const titles = cell.querySelectorAll(".weekly-timetable-cell-title");
      if (!titles.length && optional(text(cell))) throw fail();
      for (const title of titles) {
        const subject = text(title);
        if (!subject) throw fail();
        const lesson = title.closest(".position-relative") ?? cell;
        if (cancelled(title) || cancelled(lesson)) continue;
        const fields = Array.from(lesson.querySelectorAll("[title]"));
        const room = fields.find(el => ["phong", "room"].includes(normalize(el.getAttribute("title") ?? "")));
        const hours = fields.find(el => /^(gio bat dau|start time|time)/.test(normalize(el.getAttribute("title") ?? "")));
        lessons.push({
          date: dates[index], subject, slot: Number(slot), room: optional(text(room)),
          ...times(text(hours ?? lesson)),
        });
      }
    }
  }
  return lessons.sort(sortByTime);
}

const examHeaders = {
  date: ["ngay", "ngay thi", "date", "exam date"],
  subject: ["mon thi", "mon", "mon hoc", "subject", "exam subject", "course"],
  time: ["thoi gian", "gio", "gio thi", "time", "exam time"],
  room: ["phong", "phong thi", "room", "exam room"],
  format: ["hinh thuc thi", "hinh thuc", "exam format", "format"],
  kind: ["loai thi", "loai lich", "exam type", "type"],
  note: ["ghi chu", "notes", "note"],
} as const;

export function readExams(doc: Document, today: string): Exam[] {
  for (const table of doc.querySelectorAll("table")) {
    const headers = Array.from(table.tHead?.rows[0]?.cells ?? [], cell => normalize(text(cell)));
    const column = (key: keyof typeof examHeaders) =>
      headers.findIndex(label => (examHeaders[key] as readonly string[]).includes(label));
    if (column("date") < 0 || column("subject") < 0 || !table.tBodies.length) continue;

    const indexes = Object.fromEntries(Object.keys(examHeaders).map(key => [key, column(key as keyof typeof examHeaders)]));
    const exams: Exam[] = [];
    for (const row of Array.from(table.tBodies).flatMap(body => Array.from(body.rows))) {
      if (row.cells.length === 1 && row.cells[0].colSpan >= headers.length && emptyExams.test(normalize(text(row)))) continue;
      const field = (key: keyof typeof examHeaders) => text(row.cells[indexes[key]]);
      const date = parseDate(field("date"));
      const subject = field("subject");
      if (row.cells.length !== headers.length || !date || !subject) {
        throw new FapError("load", "FAP trả dòng lịch thi sai cấu trúc.");
      }
      if (date < today || cancelled(row) || /^(da huy|cancelled|canceled)$/.test(normalize(field("note")))) continue;
      exams.push({
        date, subject, ...times(field("time")), room: optional(field("room")),
        format: optional(field("format")), kind: optional(field("kind")), note: optional(field("note")),
      });
    }
    return exams.sort(sortByTime);
  }

  const result = doc.querySelector(".fap-result-card");
  if (result && [result, ...result.querySelectorAll(".alert, .text-muted")].some(el => emptyExams.test(normalize(text(el))))) {
    return [];
  }
  throw new FapError("load", "Không nhận diện được bảng lịch thi FAP.");
}

export function examUrl(value: string, base = FAP): URL {
  const url = new URL(value, base);
  if (url.origin !== FAP || url.pathname.replace(/\/$/, "").toLowerCase() !== FAP_EXAMS.toLowerCase()) {
    throw new FapError("load", "FAP trả đường dẫn phân trang lịch thi ngoài dự kiến.");
  }
  url.hash = "";
  url.searchParams.sort();
  return url;
}

export function otherExamPages(doc: Document, current: URL) {
  const root = doc.querySelector(".content-page") ?? doc;
  const urls = new Set<string>();
  for (const control of root.querySelectorAll(".pagination a, .pagination button, a[rel~='next']")) {
    if (control.closest(".active, .disabled, [aria-current='page'], [aria-disabled='true'], [disabled]")) continue;
    const href = control.getAttribute("href");
    if (!href || href.startsWith("#")) {
      throw new FapError("load", "Chưa đọc được điều khiển phân trang lịch thi FAP.");
    }
    urls.add(examUrl(href, current.href).href);
  }

  for (const select of root.querySelectorAll("select")) {
    if (!/^(?:term|semester)(?:id|code)?$/i.test(select.name) || select.disabled) continue;
    const options = Array.from(select.options).filter(option => !option.disabled && !option.closest("optgroup[disabled]"));
    if (options.length < 2) continue;
    if (!select.form || select.form.method !== "get") {
      throw new FapError("load", "Chưa đọc được bộ chọn kỳ thi FAP.");
    }
    const target = examUrl(select.form.getAttribute("action") || current.href, current.href);
    for (const option of options) {
      if (option.value === select.value) continue;
      const url = new URL(target);
      url.searchParams.delete("page");
      url.searchParams.delete("pageNumber");
      url.searchParams.set(select.name, option.value);
      url.searchParams.sort();
      urls.add(url.href);
    }
  }
  urls.delete(current.href);
  return [...urls];
}
