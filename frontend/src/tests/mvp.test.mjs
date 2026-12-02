import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import {
  assertFapPage, examUrl, otherExamPages, publishedLastWeek, readAccount, readExams, readWeek,
} from "../features/schedule/fap.ts";
import {
  addDays, CACHE_KEY, FAP, FAP_EXAMS, FAP_LOGIN, FAP_WEEK, lessonFocus, monday, planSync, STATUS_KEY, todayVN,
} from "../features/schedule/model.ts";

const parse = html => new JSDOM(html).window.document;
const accountA = { id: "SE000101", name: "Nguyễn Minh An" };
const accountB = { id: "SE000102", name: "Trần Minh Anh" };
const profile = account => `<a class="fap-topbar-user"><h5>${account.name}</h5><h6>${account.id}</h6></a>`;

test("đọc tuần qua năm mới, xác nhận tuần trống và nhận diện lỗi tải", () => {
  const week = "2026-12-28";
  const headers = ["28/12", "29/12", "30/12", "31/12", "01/01", "02/01", "03/01"];
  const lesson = '<div class="position-relative"><div class="weekly-timetable-cell-title">PRN212 - SE1901</div>'
    + '<div title="Giờ bắt đầu - Giờ kết thúc">7h30-09h00</div><div title="Phòng">BE-301</div></div>';
  const doc = parse(`${profile(accountA)}
    <input id="weekly-timetable-week" type="week" max="2027-W02">
    <div id="weekly-timetable-container" data-reference-date="2026-12-30">
      <table><thead><tr><th>Slot</th>${headers.map(day => `<th>${day}</th>`).join("")}</tr></thead>
      <tbody><tr><th>1</th>${headers.map((_, i) => `<td>${i === 4 ? lesson : "-"}</td>`).join("")}</tr></tbody></table>
    </div>`);
  const items = readWeek(doc, week);
  assert.deepEqual(readAccount(doc), accountA);
  assert.equal(publishedLastWeek(doc), "2027-01-11");
  assert.deepEqual(items, [{
    date: "2027-01-01", slot: 1, subject: "PRN212 - SE1901", room: "BE-301", start: "07:30", end: "09:00",
  }]);
  assert.equal(lessonFocus(items, "2027-01-01", "08:15").current?.subject, "PRN212 - SE1901");
  assert.equal(lessonFocus(items, "2027-01-01", "07:29").next?.start, "07:30");
  assert.equal(lessonFocus(items, "2027-01-01", "09:00").current, undefined);
  assert.equal(todayVN(new Date("2026-12-27T17:00:00Z")), week);

  const empty = parse('<div id="weekly-timetable-container" data-reference-date="2026-12-28">'
    + '<p class="alert">Không có lịch học trong tuần này.</p></div>');
  assert.deepEqual(readWeek(empty, week), []);
  assert.throws(() => readWeek(doc, "2027-01-04"), { code: "load" });
  assert.throws(() => readWeek(parse("<p>Đang tải thời khóa biểu...</p>"), week), { code: "load" });
  assert.throws(() => assertFapPage(parse("<title>Just a moment...</title>"), new URL(FAP + FAP_WEEK)), { code: "load" });
  assert.throws(() => assertFapPage(parse(""), new URL(FAP + FAP_LOGIN)), { code: "login" });
});

test("lịch thi dùng tiêu đề cột, giữ buổi thiếu giờ và theo trang/kỳ GET", () => {
  const doc = parse(`
    <table><thead><tr><th>Môn thi</th><th>Phòng</th><th>Ngày</th><th>Thời gian</th>
      <th>Loại thi</th><th>Hình thức thi</th><th>Ghi chú</th></tr></thead><tbody>
      <tr><td>MAS291</td><td></td><td>01/12/2026</td><td></td><td></td><td></td><td></td></tr>
      <tr><td>SWT301</td><td>BE-301</td><td>01/12/2026</td><td>13h00-14h30</td>
        <td>FE</td><td>Trắc nghiệm</td><td>Mang thẻ sinh viên</td></tr>
      <tr><td>PRN212</td><td>BE-101</td><td>30/11/2026</td><td>07h30-09h00</td>
        <td>FE</td><td>Thực hành</td><td></td></tr>
    </tbody></table>
    <nav class="pagination"><a href="?page=2" rel="next">Kế tiếp</a></nav>
    <form method="get" action="/ExamSchedule">
      <select name="termId"><option value="1" selected>Fall</option><option value="2">Spring</option></select>
    </form>`);
  const items = readExams(doc, "2026-12-01");
  assert.deepEqual(items.map(item => item.subject), ["SWT301", "MAS291"]);
  assert.equal(items[0].note, "Mang thẻ sinh viên");
  assert.equal(items[0].format, "Trắc nghiệm");
  assert.equal(items[1].start, undefined);
  assert.equal(items[1].room, undefined);
  assert.deepEqual(otherExamPages(doc, examUrl(FAP_EXAMS)), [FAP + FAP_EXAMS + "?page=2", FAP + FAP_EXAMS + "?termId=2"]);
  assert.throws(() => examUrl("/Account"), { code: "load" });
  assert.throws(() => readExams(parse("<h1>Exam schedule</h1>"), "2026-12-01"), { code: "load" });
});

test("kế hoạch quét tiếp qua tuần trống và chỉ thử lại phạm vi còn thiếu", () => {
  const cache = { account: accountA, weeks: {} };
  const report = planSync(cache, "2026-12-01", undefined, "all");
  assert.equal(report.first, "2026-11-30");
  assert.equal(report.hasEnd, false);
  assert.equal(Object.keys(report.pending).length, 14);
  cache.report = { ...report, pending: { "2026-12-07": "Lỗi tải" } };
  assert.deepEqual(planSync(cache, "2026-12-01", undefined, "retry").pending, cache.report.pending);
  assert.equal(planSync(cache, "2026-12-01", undefined, "extend").last, addDays(report.last, 84));
  const bounded = planSync(cache, "2026-12-01", "2026-12-14", "all");
  assert.equal(bounded.hasEnd, true);
  assert.deepEqual(Object.keys(bounded.pending), ["2026-11-30", "2026-12-07", "2026-12-14", "exams"]);
});

test("đồng bộ từng phạm vi, thử lại, giữ cache khi hết phiên và loại kết quả đến muộn", async () => {
  const today = todayVN();
  const week = monday(today);
  const next = addDays(week, 7);
  const last = addDays(week, 14);
  const popupUrl = "chrome-extension://fap-test/index.html";
  const previousWeek = { updatedAt: "2026-01-01T00:00:00Z", items: [{ date: next, subject: "Lịch cũ", slot: 1 }] };
  const previousExams = { updatedAt: previousWeek.updatedAt, items: [{ date: today, subject: "Lịch thi cũ" }] };
  const ok = value => ({ ok: true, value });
  const failed = { ok: false, code: "load", message: "FAP đang hiển thị trang chờ." };
  const listeners = [];
  const tabUrls = [];
  const requests = [];
  let account = accountA;
  let expired = false;
  let failScopes = true;
  let holdWeek = false;
  let releaseWeek;
  let backendRequests = 0;

  function storage() {
    const data = {};
    return {
      data,
      setAccessLevel: async () => {},
      get: async keys => Object.fromEntries([keys].flat().map(key => [key, structuredClone(data[key])])),
      set: async values => { Object.assign(data, structuredClone(values)); },
      remove: async keys => { for (const key of [keys].flat()) delete data[key]; },
    };
  }
  const local = storage();
  const session = storage();
  await local.set({ [CACHE_KEY]: { account, weeks: { [next]: previousWeek }, exams: previousExams } });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "http://127.0.0.1:5163/api/v1/extension/config");
    assert.equal(options.credentials, "omit");
    assert.equal(options.body, undefined);
    backendRequests++;
    throw new TypeError("API offline");
  };
  globalThis.chrome = {
    storage: { local, session },
    scripting: { executeScript: async () => {} },
    runtime: {
      id: "fap-test", getURL: () => popupUrl, getManifest: () => ({ version: "0.3.0" }),
      onMessage: { addListener: handler => listeners.push(handler) },
    },
    tabs: {
      create: async ({ url }) => ({ id: tabUrls.push(url) }),
      get: async () => ({ status: "complete", url: FAP + FAP_WEEK }),
      update: async (_, { url }) => { tabUrls.push(url); },
      remove: async () => {},
      sendMessage: async (_, request) => {
        requests.push(request.type === "week" ? request.week : request.type);
        if (request.type === "inspect") {
          if (expired) return { ok: false, code: "login", message: "Phiên FAP đã hết hạn." };
          return ok({ account, last });
        }
        assert.equal(request.accountId, account.id);
        if (request.type === "exam") {
          const second = FAP + FAP_EXAMS + "?page=2";
          if (request.url === second && failScopes) return failed;
          return ok({
            url: request.url,
            links: request.url === second ? [] : [second],
            items: [{ date: today, subject: request.url === second ? "EXAM2" : "EXAM1" }],
          });
        }
        if (request.week === next && failScopes) return failed;
        const result = ok(request.week === next ? [] : [{ date: request.week, subject: account.id, slot: 1 }]);
        if (!holdWeek) return result;
        return new Promise(resolve => { releaseWeek = () => resolve(result); });
      },
    },
  };

  const idle = () => !session.data[STATUS_KEY];
  const saved = () => local.data[CACHE_KEY];
  const status = () => session.data[STATUS_KEY];
  const send = action => new Promise(resolve =>
    listeners[0](action, { id: "fap-test", url: popupUrl }, resolve));
  async function until(condition) {
    for (let i = 0; i < 100; i++) {
      if (condition()) return;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.fail("Đồng bộ không đạt trạng thái mong đợi.");
  }

  try {
    await import("../app/background.ts");
    assert.equal((await send({ type: "start", mode: "all" })).ok, true);
    await until(() => saved()?.weeks[last] && idle());
    assert.deepEqual(saved().weeks[next], previousWeek);
    assert.deepEqual(saved().exams, previousExams);
    assert.deepEqual(Object.keys(saved().report.pending).sort(), [next, "exams"]);
    assert.equal(backendRequests, 1);

    failScopes = false;
    requests.length = 0;
    assert.equal((await send({ type: "start", mode: "retry" })).ok, true);
    await until(() => saved()?.exams.items.length === 2 && idle());
    assert.deepEqual(requests, ["inspect", "exam", "exam", next]);
    assert.deepEqual(saved().weeks[next].items, []);
    assert.deepEqual(saved().report.pending, {});

    const beforeLogin = structuredClone(saved());
    expired = true;
    await send({ type: "start", mode: "all" });
    await until(() => status()?.kind === "login");
    assert.equal(tabUrls.at(-1), FAP + FAP_LOGIN);
    assert.deepEqual(saved(), beforeLogin);

    expired = false;
    account = accountB;
    await send({ type: "start", mode: "all" });
    await until(() => status()?.kind === "switch");
    assert.deepEqual(saved(), beforeLogin);
    assert.equal(status().account.id, accountB.id);
    holdWeek = true;
    await send({ type: "start", mode: "all", confirmId: accountB.id });
    await until(() => releaseWeek);
    assert.equal(saved().account.id, accountB.id);
    assert.deepEqual(saved().weeks, {});
    assert.equal((await send({ type: "start", mode: "all" })).ok, false);

    const clearing = send({ type: "clear" });
    await new Promise(resolve => setImmediate(resolve));
    releaseWeek();
    assert.equal((await clearing).ok, true);
    assert.equal(saved(), undefined);
    assert.equal(status(), undefined);
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.chrome;
  }
});
