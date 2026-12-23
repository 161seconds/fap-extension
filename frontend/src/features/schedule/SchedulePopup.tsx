import { useEffect, useRef, useState, type ReactNode } from "react";
import { AcademicPanel } from "../academic/AcademicPanel.tsx";
import { ACADEMIC_KINDS, ACADEMIC_REPORTS, isAcademicKind, type AcademicKind } from "../academic/model.ts";
import { CALENDAR_ACTIVITY, CALENDAR_KEY, type CalendarActivity, type CalendarConnection } from "../calendar/calendar.ts";
import {
  addDays, CACHE_KEY, clockVN, EXTENSION_WEEKS, lessonFocus, monday, STATUS_KEY, todayVN, VN,
  type Action, type Cache, type Exam, type Lesson, type SyncStatus, type Timed,
} from "./model.ts";

const views = ["Hôm nay", "Lịch tuần", "Lịch thi", "Báo cáo"] as const;
type View = typeof views[number];
type CalendarView = Pick<CalendarConnection, "accountId" | "updatedAt" | "error"> & { connected: boolean };
const dayLabel = new Intl.DateTimeFormat("vi-VN", { weekday: "long", timeZone: "UTC" });
const shortDayLabel = new Intl.DateTimeFormat("vi-VN", { weekday: "short", timeZone: "UTC" });
const timestamp = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short", timeZone: VN });
const shortDate = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
const fullDate = (day: string) => `${shortDate(day)}/${day.slice(0, 4)}`;
const rangeLabel = (from: string, to: string) =>
  `${from.slice(0, 4) === to.slice(0, 4) ? shortDate(from) : fullDate(from)} – ${fullDate(to)}`;
const weekLabel = (week: string) => rangeLabel(week, addDays(week, 6));
function scopeLabel(scope: string) {
  if (scope === "exams") return "Lịch thi";
  return isAcademicKind(scope) ? ACADEMIC_REPORTS[scope].label : `Tuần ${weekLabel(scope)}`;
}

function weekRanges(cache: Cache) {
  const ranges: { first: string; last: string }[] = [];
  for (const week of Object.keys(cache.weeks).sort()) {
    const previous = ranges.at(-1);
    if (previous && addDays(previous.last, 7) === week) previous.last = week;
    else ranges.push({ first: week, last: week });
  }
  return ranges.map(({ first, last }) => rangeLabel(first, addDays(last, 6))).join(", ");
}

function ScheduleRow({ item, children, current }: {
  item: Timed & { subject: string };
  children: ReactNode;
  current?: boolean;
}) {
  return (
    <li className="schedule-row" aria-current={current ? "time" : undefined}>
      <div className="hours">
        {item.start ? <strong>{item.start}</strong> : <small>Chưa có giờ</small>}
        {item.end && <small>{item.end}</small>}
      </div>
      <div className="subject">
        <strong>{item.subject}</strong>
        {children}
      </div>
    </li>
  );
}

function Lessons({ items, current }: { items: Lesson[]; current?: Lesson }) {
  return (
    <ul className="schedule-list">
      {items.map((item, index) => (
        <ScheduleRow key={index} item={item} current={item === current}>
          <small>Slot {item.slot} · {item.room ? `Phòng ${item.room}` : "Chưa có phòng"}</small>
        </ScheduleRow>
      ))}
    </ul>
  );
}

function Exams({ items }: { items: Exam[] }) {
  return (
    <ul className="schedule-list">
      {items.map((item, index) => (
        <ScheduleRow key={index} item={item}>
          <small>
            <time dateTime={item.date}>{fullDate(item.date)}</time> · {item.room ? `Phòng ${item.room}` : "Chưa có phòng"}
          </small>
          {(item.format || item.kind) && (
            <div className="exam-tags">
              {item.format && <small title="Hình thức thi">{item.format}</small>}
              {item.kind && <small title="Loại thi">{item.kind}</small>}
            </div>
          )}
          {item.note && <small className="exam-note">{item.note}</small>}
        </ScheduleRow>
      ))}
    </ul>
  );
}

function ScopeNotice({ cache, scope, updatedAt, latest }: {
  cache?: Cache;
  scope: string;
  updatedAt?: string;
  latest?: string;
}) {
  const error = cache?.report?.pending[scope];
  return (
    <>
      {updatedAt && updatedAt !== latest && <p className="muted scope-note">Cập nhật {timestamp.format(new Date(updatedAt))}</p>}
      {error && <p className="notice warning">{error}{updatedAt && " Đang xem bản đã lưu."}</p>}
      {!updatedAt && !error && <p className="empty">Chưa đồng bộ.</p>}
    </>
  );
}

export function SchedulePopup() {
  const [cache, setCache] = useState<Cache>();
  const [status, setStatus] = useState<SyncStatus>();
  const [calendar, setCalendar] = useState<CalendarView>();
  const [calendarActivity, setCalendarActivity] = useState<CalendarActivity>();
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [view, setView] = useState<View>("Hôm nay");
  const [academicKind, setAcademicKind] = useState<AcademicKind>("attendance");
  const [tomorrow, setTomorrow] = useState(false);
  const [selectedWeek, setSelectedWeek] = useState<string>();
  const [now, setNow] = useState(() => new Date());
  const scroller = useRef<HTMLElement>(null);

  useEffect(() => {
    let revision = 0;
    let closed = false;
    async function refresh() {
      const requested = ++revision;
      try {
        const [local, session] = await Promise.all([
          chrome.storage.local.get<{ [CACHE_KEY]?: Cache; [CALENDAR_KEY]?: CalendarConnection }>([CACHE_KEY, CALENDAR_KEY]),
          chrome.storage.session.get<{ [STATUS_KEY]?: SyncStatus; [CALENDAR_ACTIVITY]?: CalendarActivity }>([STATUS_KEY, CALENDAR_ACTIVITY]),
        ]);
        if (closed || requested !== revision) return;
        setCache(local[CACHE_KEY]);
        setStatus(session[STATUS_KEY]);
        const link = local[CALENDAR_KEY];
        setCalendar(link && {
          accountId: link.accountId, connected: Boolean(link.refreshToken), updatedAt: link.updatedAt, error: link.error,
        });
        setCalendarActivity(session[CALENDAR_ACTIVITY]);
      } catch {
        if (!closed) setMessage("Không đọc được bộ nhớ Chrome.");
      } finally {
        if (!closed && requested === revision) setLoading(false);
      }
    }
    const changed: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (changes, area) => {
      if ((area === "local" && (CACHE_KEY in changes || CALENDAR_KEY in changes))
        || (area === "session" && (STATUS_KEY in changes || CALENDAR_ACTIVITY in changes))) void refresh();
    };
    chrome.storage.onChanged.addListener(changed);
    void refresh();
    void chrome.runtime.sendMessage({ type: "status" } satisfies Action).catch(() => {});
    const ticker = setInterval(() => setNow(new Date()), 15000);
    return () => {
      closed = true;
      chrome.storage.onChanged.removeListener(changed);
      clearInterval(ticker);
    };
  }, []);

  async function send(action: Action) {
    setSending(true);
    setMessage("");
    try {
      const result = await chrome.runtime.sendMessage(action);
      if (!result?.ok) setMessage(result?.message ?? "Không gửi được yêu cầu.");
      else if (action.type === "clear") setConfirmClear(false);
    } catch {
      setMessage("Không kết nối được với extension.");
    } finally {
      setSending(false);
    }
  }

  const today = todayVN(now);
  const thisWeek = monday(today);
  const day = tomorrow ? addDays(today, 1) : today;
  const week = selectedWeek ?? thisWeek;
  const busy = status?.kind === "running";
  const report = cache?.report;
  const pending = Object.entries(report?.pending ?? {});
  const failures = pending.filter(([, error]) => error);
  const ranges = cache && weekRanges(cache);
  const complete = report?.hasEnd && report.first === thisWeek && !pending.length
    && ACADEMIC_KINDS.every(kind => cache?.academic?.[kind]);
  const latest = cache && [
    ...Object.values(cache.weeks).map(value => value.updatedAt),
    ...Object.values(cache.academic ?? {}).map(value => value.updatedAt),
    cache.exams?.updatedAt ?? "",
  ].sort().at(-1);
  const syncDisabled = loading || sending || busy || Boolean(calendarActivity) || status?.kind === "switch";
  const google = calendar?.accountId === cache?.account.id ? calendar : undefined;

  const dayWeek = cache?.weeks[monday(day)];
  const dayItems = dayWeek?.items.filter(item => item.date === day) ?? [];
  const focus = lessonFocus(dayItems, day, clockVN(now));
  const weekData = cache?.weeks[week];
  const examItems = cache?.exams?.items.filter(item => item.date >= today) ?? [];
  const academic = cache?.academic?.[academicKind];
  const account = cache?.account;
  const accountLabel = account && (account.name === account.id ? account.id : `${account.name} · ${account.id}`);

  useEffect(() => { scroller.current?.scrollTo(0, 0); }, [view, day, week, academicKind]);

  return (
    <div className="shell">
      <header className="topbar">
        <div className="identity">
          <span className="calendar-mark" aria-hidden="true" />
          <div className="brand">
            <h1>FAP Quick View</h1>
            {accountLabel && <p className="account" title={accountLabel}>{accountLabel}</p>}
          </div>
        </div>
        <button className="primary sync-button" disabled={syncDisabled} onClick={() => void send({ type: "start", mode: "all" })}>
          {latest ? "Đồng bộ lại" : "Đồng bộ toàn bộ"}
        </button>
      </header>

      {status?.kind === "running" && (
        <div className="notice" role="status">
          {status.scope ? `Đang tải ${scopeLabel(status.scope).toLowerCase()}` : "Đang mở FAP"}
          {status.total > 0 && (
            <progress aria-label="Tiến độ đồng bộ" max={status.total} value={status.done} />
          )}
        </div>
      )}
      {(status?.kind === "login" || status?.kind === "error") && <p className="notice warning" role="status">{status.message}</p>}
      {message && <p className="notice warning" role="alert">{message}</p>}

      {status?.kind === "switch" && (
        <div className="notice warning" role="status">
          <p>Chuyển sang {status.account.name} · {status.account.id}? Dữ liệu đã lưu của tài khoản hiện tại sẽ bị xóa.</p>
          <div className="actions">
            <button className="primary" disabled={sending} onClick={() => void send({
              type: "start", mode: status.mode, confirmId: status.account.id,
            })}>Đổi tài khoản</button>
            <button disabled={sending} onClick={() => void send({ type: "dismiss" })}>Hủy</button>
          </div>
        </div>
      )}

      <nav aria-label="Chế độ xem FAP" className="navigation">
        {views.map(tab => (
          <button key={tab} aria-pressed={view === tab} onClick={() => {
            setView(tab);
            if (tab === "Hôm nay") setTomorrow(false);
          }}>{tab}</button>
        ))}
      </nav>

      <main ref={scroller}>
        {loading && <p className="empty">Đang đọc dữ liệu đã lưu…</p>}
        {!loading && view === "Hôm nay" && (
          <section aria-labelledby="day-heading">
            <div className="section-row">
              <h2 id="day-heading">{dayLabel.format(new Date(day))} <time className="date-label" dateTime={day}>{shortDate(day)}</time></h2>
              <button onClick={() => setTomorrow(!tomorrow)}>{tomorrow ? "Về hôm nay" : "Ngày mai"}</button>
            </div>
            <ScopeNotice cache={cache} scope={monday(day)} updatedAt={dayWeek?.updatedAt} latest={latest} />
            {!tomorrow && (focus.current || focus.next) && (
              <div className="focus">
                <div>
                  <small className={focus.current ? "live" : undefined}>Đang diễn ra</small>
                  <strong title={focus.current?.subject}>{focus.current?.subject ?? "Không có"}</strong>
                  {focus.current?.end && <small>Đến {focus.current.end}</small>}
                </div>
                <div>
                  <small>Tiết tiếp theo</small>
                  <strong title={focus.next?.subject}>{focus.next?.subject ?? "Không có"}</strong>
                  {focus.next?.start && <small>{focus.next.start}</small>}
                </div>
              </div>
            )}
            {dayWeek && (dayItems.length
              ? <Lessons items={dayItems} current={tomorrow ? undefined : focus.current} />
              : <p className="empty">Không có lịch.</p>)}
          </section>
        )}
        {!loading && view === "Lịch tuần" && (
          <section aria-labelledby="week-heading">
            <div className="section-row week-toolbar">
              <h2 id="week-heading">{weekLabel(week)}</h2>
              <div className="week-controls">
                {week !== thisWeek && <button onClick={() => setSelectedWeek(undefined)}>Tuần này</button>}
                <button className="arrow" aria-label="Tuần trước" onClick={() => setSelectedWeek(addDays(week, -7))}>‹</button>
                <button className="arrow" aria-label="Tuần sau" onClick={() => setSelectedWeek(addDays(week, 7))}>›</button>
              </div>
            </div>
            <ScopeNotice cache={cache} scope={week} updatedAt={weekData?.updatedAt} latest={latest} />
            {weekData && (
              <ol className="week-list">
                {Array.from({ length: 7 }, (_, index) => {
                  const date = addDays(week, index);
                  const day = new Date(date);
                  const items = weekData.items.filter(item => item.date === date);
                  return (
                    <li className="week-day" key={date}>
                      <h3 aria-current={date === today ? "date" : undefined} title={`${dayLabel.format(day)} ${fullDate(date)}`}>
                        <span>{shortDayLabel.format(day)}</span>
                        <time dateTime={date}>{shortDate(date)}</time>
                      </h3>
                      {items.length ? <Lessons items={items} /> : <p className="muted">Không có lịch.</p>}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        )}
        {!loading && view === "Lịch thi" && (
          <section aria-labelledby="exams-heading">
            <div className="section-row"><h2 id="exams-heading">Lịch thi sắp tới</h2></div>
            <ScopeNotice cache={cache} scope="exams" updatedAt={cache?.exams?.updatedAt} latest={latest} />
            {cache?.exams && (examItems.length ? <Exams items={examItems} /> : <p className="empty">Không có lịch thi.</p>)}
          </section>
        )}
        {!loading && view === "Báo cáo" && (
          <section aria-label="Báo cáo học tập">
            <label className="report-select">
              Báo cáo
              <select value={academicKind} onChange={event => {
                const kind = event.currentTarget.value;
                if (isAcademicKind(kind)) setAcademicKind(kind);
              }}>
                {ACADEMIC_KINDS.map(kind => <option key={kind} value={kind}>{ACADEMIC_REPORTS[kind].label}</option>)}
              </select>
            </label>
            <ScopeNotice cache={cache} scope={academicKind} updatedAt={academic?.updatedAt} latest={latest} />
            {academic && <AcademicPanel key={`${account?.id}/${academicKind}`} items={academic.items}
              reportName={ACADEMIC_REPORTS[academicKind].label} />}
          </section>
        )}
      </main>

      <footer className="footer">
        {(cache || busy || status?.kind === "switch") && (
          <div className="footer-meta">
            <div className="cache-info">
              {complete && !busy && <p className="complete">Đã đồng bộ toàn bộ</p>}
              {latest && <p className="muted">Cập nhật {timestamp.format(new Date(latest))}</p>}
              {ranges && <p className="muted">Tuần đã lưu {ranges}</p>}
              {report && !report.hasEnd && <p className="muted">FAP chưa cho biết tuần cuối.</p>}
              {Boolean(pending.length) && !busy && <p className="muted">Còn {pending.length} phạm vi chưa tải xong.</p>}
            </div>
            {!confirmClear && <button className="clear-button" disabled={sending} onClick={() => setConfirmClear(true)}>Xóa dữ liệu</button>}
          </div>
        )}
        {Boolean(failures.length) && !busy && (
          <details>
            <summary>Phạm vi tải lỗi</summary>
            <ul>{failures.map(([scope, error]) => <li key={scope}>{scopeLabel(scope)} · {error}</li>)}</ul>
          </details>
        )}
        <div className="actions">
          {Boolean(pending.length) && !busy &&
            <button disabled={syncDisabled} onClick={() => void send({ type: "start", mode: "retry" })}>Thử tải phần còn thiếu</button>}
          {report && !report.hasEnd && !busy &&
            <button disabled={syncDisabled} onClick={() => void send({ type: "start", mode: "extend" })}>Tải thêm {EXTENSION_WEEKS} tuần</button>}
        </div>
        {confirmClear && (
          <div className="notice warning">
            <p>Xóa dữ liệu FAP và tài khoản đã lưu trên thiết bị này?</p>
            <div className="actions">
              <button className="destructive" disabled={sending} onClick={() => void send({ type: "clear" })}>Xác nhận xóa</button>
              <button disabled={sending} onClick={() => setConfirmClear(false)}>Hủy</button>
            </div>
          </div>
        )}
        <details className="calendar-settings">
          <summary>
            Google Calendar
            {calendarActivity && <span>{calendarActivity.kind === "connecting" ? "Đang kết nối" : "Đang đồng bộ"}</span>}
            {!calendarActivity && google?.error && <span>Cần kiểm tra</span>}
            {!calendarActivity && google?.connected && !google.error && <span>Đã kết nối</span>}
          </summary>
          <div className="calendar-content">
            {!cache && <p>Đồng bộ FAP để kết nối lịch Google.</p>}
            {cache && !google?.connected && <p>Đưa lịch học và lịch thi vào một lịch Google riêng.</p>}
            {google?.connected && google.updatedAt && <p>Cập nhật {timestamp.format(new Date(google.updatedAt))}</p>}
            {calendarActivity?.kind === "syncing" && <p role="status">Đã xử lý {calendarActivity.changes} thay đổi.</p>}
            {google?.error && <p className="notice warning" role="status">{google.error}</p>}
            <div className="actions">
              {google?.connected ? (
                <>
                  <button disabled={syncDisabled} onClick={() => void send({ type: "calendar-sync" })}>Đồng bộ Calendar</button>
                  <button disabled={syncDisabled} onClick={() => void send({ type: "calendar-disconnect" })}>Ngắt kết nối</button>
                </>
              ) : (
                <button className="primary" disabled={!cache || syncDisabled} onClick={() => void send({ type: "calendar-connect" })}>
                  Kết nối Google
                </button>
              )}
            </div>
          </div>
        </details>
      </footer>
    </div>
  );
}
