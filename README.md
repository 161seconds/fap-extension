# FAP Quick View

A Chrome and Brave extension for students using the [FPT Academic Portal](https://fap.fpt.edu.vn/). Sync your timetable, exam schedule, attendance, grades, and transcript from your signed-in FAP session, then view them offline.

[Chrome Web Store](https://chromewebstore.google.com/detail/fap-quick-view/gbilbaffjnhgegldpklhneljhknbhdjd) · [Privacy policy](https://161seconds.github.io/fap-extension/privacy-policy.html)

![FAP Quick View daily timetable and detailed grades with sample data](frontend/screenshots/overview.png)

*Version 0.4.1 preview with sample data.*

## Features

- See today's classes, the weekly timetable, and upcoming exams from the popup.
- Filter attendance and detailed grades by term and course, or open the cumulative transcript.
- Sync upcoming classes and exams to a dedicated **FAP Quick View** calendar.
- Starting with version 0.4.1, back up saved FAP data to Supabase with Google sign-in. Use the backup panel to delete your cloud copy.

## Getting started

1. Install the [public release](https://chromewebstore.google.com/detail/fap-quick-view/gbilbaffjnhgegldpklhneljhknbhdjd) or [build from source](#build-from-source).
2. Sign in to FAP in the same browser profile, then open the popup and run the first sync.
3. Switch between the daily timetable, weekly timetable, exams, and academic reports. Saved data stays available offline.

If FAP omits the final week, the initial sync covers the current week and the next 12 weeks. Use the popup footer to load more weeks or retry failed requests. When Google Calendar is connected, the extension syncs upcoming events after each FAP sync. The backup panel saves data when you request a backup.

## Build from source

Use Node.js 22.12 or later and Chrome 120 or later, or a compatible Brave version.

```bash
npm --prefix frontend ci
npm --prefix frontend run build
```

Open `chrome://extensions` or `brave://extensions`, enable **Developer mode**, select **Load unpacked**, and choose `frontend/dist`. Reload the extension from this page after rebuilding.

## How it works

```mermaid
flowchart LR
    FAP["FPT Academic Portal"] -->|"Active FAP session"| Extension["FAP Quick View"]
    Extension -->|"Offline cache"| Browser["Browser storage"]
    Extension -->|"Backup in v0.4.1"| Supabase["Supabase"]
    Extension -->|"Optional calendar sync"| Calendar["Google Calendar"]
    Extension -->|"Configuration and OAuth exchange"| API[".NET API"]
```

The extension reads FAP pages in the browser and caches data in `chrome.storage.local`. Supabase row-level security isolates cloud backups by account. The API exchanges Google Calendar OAuth codes and refresh tokens. Calendar event requests go directly from the extension to Google.

## Run the API

The 0.4.1 cloud build uses the [production API](https://fap-quick-view-api.vercel.app/api/v1/extension/config). For a custom cloud deployment, update `frontend/src/shared/api.ts` and its host permission in [`frontend/public/manifest.json`](frontend/public/manifest.json).

Run the API locally with the .NET 10 SDK from the repository root.

```bash
dotnet run --project backend/FapQuickView.API
```

Cloud source builds include `backend/Dockerfile` for running the API on the local port.

```bash
docker build -t fap-quick-view-api ./backend
docker run --rm -p 127.0.0.1:5163:8080 fap-quick-view-api
```

Open [the local configuration endpoint](http://127.0.0.1:5163/api/v1/extension/config) to verify the request timeout and minimum extension version.

### Supabase backup

1. Apply the migration under `supabase/migrations/` from the 0.4.1 cloud source to your Supabase project.
2. Enable Google sign-in in Supabase Auth. Register `https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback` with the Google OAuth web client.
3. Add `https://YOUR_EXTENSION_ID.chromiumapp.org/fap-backup` to the Supabase redirect allow list for each extension ID you use.
4. Set `Extension__Supabase__Url` and `Extension__Supabase__PublishableKey` on the API deployment. In a fork, update the optional host permission in the manifest to match the Supabase URL.

### Google Calendar

1. Enable the Google Calendar API and create a Google OAuth client of type **Web application**. Register `https://fap-quick-view-api.vercel.app/api/v1/extension/calendar/callback`, or the equivalent callback on your API deployment. The extension requests the `https://www.googleapis.com/auth/calendar.app.created` scope. Add your Google account to the OAuth test users if the consent screen is in Testing mode.
2. For the cloud build, configure the Supabase project URL and publishable key as described above. Create the `fap_google_calendar_oauth` secret in Supabase Vault with `clientId` and `clientSecret` as JSON fields.
3. Set `GoogleCalendar__SupabaseSecretKey`, `GoogleCalendar__CallbackUrl`, and `GoogleCalendar__ExtensionId` on the cloud API deployment. Use `GoogleCalendar__AdditionalExtensionIds__0` for a trusted unpacked build alongside the Store build.

Local OAuth testing uses `http://127.0.0.1:5163/api/v1/extension/calendar/callback`. Supply `GoogleCalendar__ClientId`, `GoogleCalendar__ClientSecret`, and `GoogleCalendar__ExtensionId` through environment variables or a Docker environment file kept outside the repository.

## Project layout

| Path | Contents |
| --- | --- |
| [`frontend/`](frontend/) | React popup, FAP reader, service worker, and extension tests |
| [`backend/`](backend/) | ASP.NET Core configuration API, Google OAuth endpoints, and API tests |
| [`store/`](store/) | [English Store description](store/description.txt), screenshots, and privacy policy |

## Tests

```bash
npm --prefix frontend test
dotnet test backend/FapQuickView.sln -c Release
```
