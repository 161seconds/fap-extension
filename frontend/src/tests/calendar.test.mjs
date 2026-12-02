import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { CALENDAR_KEY, runCalendar } from "../features/calendar/calendar.ts";
import { planCalendar } from "../features/calendar/events.ts";
import { addDays, monday, todayVN } from "../features/schedule/model.ts";

const account = { id: "SE000101", name: "Sinh viên mẫu" };
const updatedAt = "2026-12-01T00:00:00.000Z";
const lesson = date => ({ subject: "PRN212", date, slot: 1, start: "07:30", end: "09:00", room: "BE-301" });

test("Google Calendar dùng giờ Việt Nam, giữ sự kiện thiếu giờ và bỏ phạm vi chưa tải hết", async () => {
  const today = "2026-12-01";
  const week = monday(today);
  const next = addDays(week, 7);
  const cache = {
    account,
    weeks: {
      [week]: { updatedAt, items: [lesson(week), lesson(today)] },
      [next]: { updatedAt, items: [lesson(next)] },
    },
    exams: { updatedAt, items: [{ date: "2026-12-08", subject: "SWT301", start: "13:00", note: "<Mang thẻ>" }] },
    report: { first: week, last: next, hasEnd: true, pending: { [next]: "Lỗi tải" } },
  };
  const initial = await planCalendar(cache, today);
  assert.deepEqual([...initial.scopes], [week, "exams"]);
  assert.deepEqual(initial.desired.map(event => event.summary), ["PRN212", "SWT301"]);
  assert.deepEqual(initial.desired[0].start, { dateTime: today + "T07:30:00+07:00", timeZone: "Asia/Ho_Chi_Minh" });
  assert.deepEqual(initial.desired[1].start, { date: "2026-12-08" });
  assert.deepEqual(initial.desired[1].end, { date: "2026-12-09" });
  assert.equal(initial.desired[1].transparency, "transparent");
  assert.match(initial.desired[1].description, /&lt;Mang thẻ&gt;.*\nGiờ FAP 13:00/);

  cache.weeks[week].items[1].room = "BE-402";
  const changed = (await planCalendar(cache, today)).desired[0];
  assert.equal(changed.id, initial.desired[0].id);
  assert.notEqual(changed.extendedProperties.private.fapVersion, initial.desired[0].extendedProperties.private.fapVersion);
});

test("kết nối OAuth PKCE, đồng bộ lại không trùng và cập nhật đúng sự kiện do extension tạo", async () => {
  const today = todayVN();
  const week = monday(today);
  const cache = {
    account, weeks: { [week]: { updatedAt, items: [lesson(today)] } },
    exams: { updatedAt, items: [{ date: today, subject: "SWT301" }] },
  };
  const calendar = "fap-test@group.calendar.google.com";
  const redirectUrl = "https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/google-calendar";
  const records = new Map([["foreign", { id: "foreign", summary: "User event" }]]);
  const writes = [];
  const local = {};
  let state;
  let challenge;
  let refresh = 0;
  let createCalendar = 0;
  let rejectRefresh = false;
  const originalFetch = globalThis.fetch;

  globalThis.chrome = {
    storage: {
      local: {
        get: async () => structuredClone(local),
        set: async values => Object.assign(local, structuredClone(values)),
      },
      session: { set: async () => {}, remove: async () => {} },
    },
    identity: {
      launchWebAuthFlow: async ({ url, interactive }) => {
        assert.equal(interactive, true);
        assert.equal(new URL(url).origin, "https://accounts.google.com");
        return redirectUrl + "?" + new URLSearchParams({ code: "test-code", state });
      },
      getRedirectURL: () => redirectUrl,
    },
  };
  globalThis.fetch = async (url, request) => {
    const target = new URL(url);
    const body = request.body && JSON.parse(request.body);
    if (target.origin === "http://127.0.0.1:5163") {
      if (target.pathname.endsWith("/authorize")) {
        ({ state, challenge } = body);
        assert.match(state, /^[A-Za-z0-9_-]{43}$/);
        return Response.json({ url: "https://accounts.google.com/o/oauth2/v2/auth" });
      }
      assert.equal(target.pathname, "/api/v1/extension/calendar/token");
      if (body.code) {
        assert.equal(body.code, "test-code");
        assert.equal(createHash("sha256").update(body.verifier).digest("base64url"), challenge);
        return Response.json({ accessToken: "test-access", refreshToken: "test-refresh" });
      }
      refresh++;
      assert.deepEqual(body, { refreshToken: "test-refresh" });
      return rejectRefresh ? new Response(null, { status: 401 }) : Response.json({ accessToken: "test-access" });
    }
    assert.equal(target.origin, "https://www.googleapis.com");
    assert.equal(request.headers.Authorization, "Bearer test-access");
    if (target.pathname === "/calendar/v3/calendars") {
      createCalendar++;
      assert.deepEqual(body, { summary: "FAP Quick View", timeZone: "Asia/Ho_Chi_Minh" });
      return Response.json({ id: calendar });
    }

    const id = target.pathname.split("/events/")[1];
    if (request.method === "GET") {
      if (id) return Response.json(records.get(id));
      assert.equal(target.searchParams.get("privateExtendedProperty"), "fapQuickView=1");
      return Response.json({ kind: "calendar#events", items: [...records.values()] });
    }
    writes.push(request.method);
    assert.equal(target.searchParams.get("sendUpdates"), "none");
    if (request.method === "POST") {
      assert.match(body.id, /^fap[0-9a-f]{64}$/);
      assert.equal(records.has(body.id), false);
      records.set(body.id, body);
      // Simulate a committed first insert whose response conflicted.
      return body.summary === "PRN212" ? new Response(null, { status: 409 }) : Response.json(body);
    }
    assert.ok(id && id !== "foreign");
    if (request.method === "PUT") {
      records.set(id, { id, ...body });
      return Response.json(body);
    }
    assert.equal(request.method, "DELETE");
    records.delete(id);
    return new Response(null, { status: 204 });
  };

  const signal = new AbortController().signal;
  try {
    await runCalendar(cache, "calendar-connect", signal);
    assert.equal(local[CALENDAR_KEY].error, undefined);
    assert.ok(local[CALENDAR_KEY].updatedAt);
    assert.equal(local[CALENDAR_KEY].calendarId, calendar);
    assert.equal(createCalendar, 1);
    assert.deepEqual(writes, ["POST", "POST"]);

    await runCalendar(cache, "after-fap", signal);
    assert.equal(refresh, 1);
    assert.equal(createCalendar, 1);
    assert.deepEqual(writes, ["POST", "POST"]);

    cache.weeks[week].items[0].room = "BE-402";
    cache.exams.items = [];
    await runCalendar(cache, "after-fap", signal);
    assert.deepEqual(writes, ["POST", "POST", "PUT", "DELETE"]);
    assert.deepEqual([...records.values()].map(event => event.summary), ["User event", "PRN212"]);

    await runCalendar({ ...cache, account: { id: "SE000102", name: "Other" } }, "after-fap", signal);
    assert.equal(refresh, 2);
    rejectRefresh = true;
    await runCalendar(cache, "calendar-sync", signal);
    assert.equal(local[CALENDAR_KEY].refreshToken, undefined);
    assert.match(local[CALENDAR_KEY].error, /Kết nối lại/);
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.chrome;
  }
});
