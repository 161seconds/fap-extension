# FAP Quick View

A Manifest V3 browser extension for viewing FAP class and exam schedules offline.

## Project structure

```text
backend/
  FapQuickView.API/        ASP.NET Core configuration endpoint and app settings
  FapQuickView.Service/    Configuration model and validation
  FapQuickView.Tests/      xUnit API integration and configuration validation tests
  FapQuickView.sln
frontend/
  public/manifest.json     Extension manifest
  src/app/                 Popup entry point, service worker, and FAP content script
  src/features/schedule/   React popup, HTML parser, and sync rules
  src/tests/               Parser and sync tests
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
3. Choose **Hôm nay** (Today), **Lịch tuần** (Weekly schedule), or **Lịch thi** (Exams). Saved schedules remain available after you close the FAP tab or go offline.

When FAP provides a last week, the extension syncs through that week. Otherwise, the first sync requests the current week and the next 12 weeks, including any empty weeks in between. Use **Tải thêm 12 tuần** (Load 12 more weeks) to extend the range and **Thử tải phần còn thiếu** (Retry missing data) to retry incomplete requests.

The extension updates the exam schedule after loading all pages and terms available through links or GET filters. Account details and schedules are stored in `chrome.storage.local`.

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
