import {
  assertFapPage, displayedWeek, examUrl, expectAccount, FapError, isLogin, otherExamPages,
  publishedLastWeek, readAccount, readExams, readWeek,
} from "../features/schedule/fap.ts";
import { FAP, FAP_WEEK, type Account, type Exam } from "../features/schedule/model.ts";

type RequestOptions = { accountId: string; timeoutMs: number };
export type ReaderCommand =
  | { type: "inspect" }
  | ({ type: "week"; week: string } & RequestOptions)
  | ({ type: "exam"; url: string; today: string } & RequestOptions);

export type ReaderReply<T> =
  | { ok: true; value: T }
  | { ok: false; code: FapError["code"]; message: string; account?: Account };

export type Inspection = { account: Account; last?: string };
export type ExamPage = { url: string; items: Exam[]; links: string[] };

async function load(url: URL, signal: AbortSignal, partial = false) {
  const response = await fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    signal,
    headers: partial ? { "X-Requested-With": "XMLHttpRequest" } : undefined,
  });
  const landed = new URL(response.url);
  if (response.headers.get("cf-mitigated") === "challenge") {
    throw new FapError("load", "FAP đang hiển thị trang chờ.");
  }
  if (response.status === 401 || (landed.origin === FAP && isLogin(landed))) {
    throw new FapError("login", "Phiên FAP đã hết hạn. Đăng nhập FAP để đồng bộ.");
  }
  if (!response.ok) throw new FapError("load", `FAP trả lỗi tải (HTTP ${response.status}).`);
  const doc = new DOMParser().parseFromString(await response.text(), "text/html");
  assertFapPage(doc, landed);
  return { doc, url: landed };
}

async function read(command: ReaderCommand) {
  const source = new URL(location.href);
  assertFapPage(document, source);
  if (command.type === "inspect") {
    return { account: readAccount(document), last: publishedLastWeek(document) };
  }

  expectAccount(document, command.accountId);
  const signal = AbortSignal.timeout(command.timeoutMs);
  if (command.type === "exam") {
    const page = await load(examUrl(command.url), signal);
    const url = examUrl(page.url.href);
    expectAccount(page.doc, command.accountId);
    return { url: url.href, items: readExams(page.doc, command.today), links: otherExamPages(page.doc, url) };
  }

  if (displayedWeek(document) === command.week) return readWeek(document, command.week);

  const endpoint = document.querySelector("#weekly-timetable-container")?.getAttribute("data-fetch-url");
  const url = new URL(endpoint || FAP_WEEK + "/WeekPartial", source);
  if (url.origin !== FAP || url.pathname.toLowerCase() !== "/weeklytimetable/weekpartial") {
    throw new FapError("load", "FAP trả đường dẫn tải tuần ngoài dự kiến.");
  }
  url.searchParams.set("referenceDate", command.week);
  const { doc } = await load(url, signal, true);
  const lessons = readWeek(doc, command.week);

  // WeekPartial lacks the account header. Verify through the full page before saving.
  const profilePage = doc.querySelector(".fap-topbar-user, .profile-dropdown")
    ? doc
    : (await load(new URL(FAP_WEEK, FAP), signal)).doc;
  expectAccount(profilePage, command.accountId);
  return lessons;
}

chrome.runtime.onMessage.addListener((command: ReaderCommand, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  void read(command).then(
    value => respond({ ok: true, value }),
    error => respond(error instanceof FapError
      ? { ok: false, code: error.code, message: error.message, account: error.account }
      : { ok: false, code: "load", message: "Không tải được dữ liệu FAP. Kiểm tra mạng rồi thử lại." }),
  );
  return true;
});
