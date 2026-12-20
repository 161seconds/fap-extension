# FAP Quick View

A Manifest V3 browser extension for viewing FAP class schedules, exams, attendance, grades, and transcripts offline.

## Project structure

```text
backend/
  FapQuickView.API/        ASP.NET Core configuration and Google OAuth endpoints
  FapQuickView.Service/    Configuration models and validation
  FapQuickView.Tests/      xUnit API integration and OAuth tests
  FapQuickView.sln
frontend/
  public/manifest.json     Extension manifest
  src/app/                 Popup entry point, service worker, and FAP content script
  src/features/schedule/   React popup, HTML parser, and sync rules
  src/features/calendar/   Google OAuth and calendar event reconciliation
  src/tests/               Parser, schedule sync, and Google Calendar tests
```

## Run the extension

Requires Node.js 22.12+ and Chrome 120+ or a compatible Chromium browser.

```powershell
cd frontend
npm ci
npm run build
```

1. Open `chrome://extensions` or `brave://extensions`. Enable **Developer mode**, choose **Load unpacked**, and select `frontend/dist`.
2. Sign in to FAP in the same browser profile. Open the popup and click **Đồng bộ toàn bộ** (Sync all). The extension opens a FAP tab and reads your schedule using the active session.
3. Choose **Hôm nay** (Today), **Lịch tuần** (Weekly schedule), **Lịch thi** (Exams), or **Báo cáo** (Academic reports). The latter shows attendance, detailed grades, and the transcript. Pick a term and course for attendance or detailed grades. Saved data remains available after you close the FAP tab or go offline.

When FAP provides a last week, the extension syncs through that week. Otherwise, the first sync requests the current week and the next 12 weeks, including any empty weeks in between. Use **Tải thêm 12 tuần** (Load 12 more weeks) to extend the range and **Thử tải phần còn thiếu** (Retry missing data) to retry incomplete requests.

The extension updates the exam schedule after loading all pages and terms available through links or GET filters. Academic reports replace the previous snapshot after all available terms and courses are loaded. Account details, schedules, and academic reports are stored in `chrome.storage.local`.

## Sync with Google Calendar

1. Enable the Google Calendar API in Google Cloud. Create an OAuth client of type **Web application** and register the redirect URI exactly as shown below. If the consent screen uses Testing mode, add the Google account as a test user.

   `http://127.0.0.1:5163/api/v1/extension/calendar/callback`

2. Copy FAP Quick View's ID from `chrome://extensions` or `brave://extensions`. Save the OAuth settings from the repository root and run the API in Development mode.

   ```powershell
   dotnet user-secrets set "GoogleCalendar:ClientId" "<client-id>" --project backend/FapQuickView.API
   dotnet user-secrets set "GoogleCalendar:ClientSecret" "<client-secret>" --project backend/FapQuickView.API
   dotnet user-secrets set "GoogleCalendar:ExtensionId" "<extension-id>" --project backend/FapQuickView.API
   dotnet run --project backend/FapQuickView.API -- --environment Development
   ```

3. Reload the extension, sync FAP, then open **Google Calendar** in the popup footer and choose **Kết nối Google** (Connect Google). Choose **Đồng bộ Calendar** (Sync Calendar) to retry using the saved schedule.

The extension creates a dedicated **FAP Quick View** calendar using the `calendar.app.created` scope. It syncs after connecting and again after each FAP sync. Changes apply to future events managed by the extension in successfully loaded weeks and exam schedules. Events with incomplete times are shown as free all-day entries with the available time in the description.

The API exchanges OAuth codes and refresh tokens. Calendar event requests go directly from the extension to Google. Choosing **Ngắt kết nối** (Disconnect) removes the saved Google credential from the browser.

## Run the configuration API

Run from the repository root with the .NET 10 SDK.

```powershell
dotnet run --project backend/FapQuickView.API
```

`GET http://127.0.0.1:5163/api/v1/extension/config` returns `requestTimeoutSeconds` and `minimumSupportedVersion` from `backend/FapQuickView.API/appsettings.json`. The extension uses built-in defaults if the API is unavailable.

## Run tests

```powershell
npm --prefix frontend test
dotnet test backend/FapQuickView.sln -c Release
```
