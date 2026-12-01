# FAP Quick View

Chrome Extension MV3 xem thời khóa biểu và lịch thi FAP từ cache trên trình duyệt.

## Cấu trúc

```text
backend/
  FapQuickView.API/        ASP.NET Core Web API, controller và appsettings.json
  FapQuickView.Service/    Cấu hình và validation
  FapQuickView.sln
frontend/
  public/manifest.json     Manifest V3
  src/app/                Entry point popup, service worker và script đọc FAP
  src/features/schedule/  Popup React, bộ phân tích HTML và quy tắc đồng bộ
  src/tests/              Test parser và luồng đồng bộ
```

## Chạy extension

Yêu cầu Node.js 22.12+ và Chrome 120+.

```powershell
cd frontend
npm ci
npm run build
```

1. Mở `chrome://extensions`, bật **Developer mode**, chọn **Load unpacked** và trỏ đến `frontend/dist`.
2. Đăng nhập FAP trong cùng hồ sơ Chrome, mở popup và bấm **Đồng bộ toàn bộ**. Extension mở một tab FAP để đọc lịch bằng phiên sẵn có.
3. Mở **Hôm nay**, **Lịch tuần** hoặc **Lịch thi**. Lịch đã tải vẫn xem được khi tắt tab FAP hoặc mất mạng.

Extension đọc mốc cuối từ bộ chọn tuần của FAP khi có. Nếu thiếu mốc, lần đầu tải tuần hiện tại và 12 tuần kế tiếp, kể cả tuần trống nằm giữa hai tuần có lịch. Dùng **Tải thêm 12 tuần** để mở rộng phạm vi. **Thử tải phần còn thiếu** tải lại các phạm vi còn lỗi hoặc chưa hoàn thành.

Lịch thi được cập nhật sau khi tải đủ các trang và kỳ truy cập qua liên kết hoặc bộ chọn GET. Tài khoản, lịch học và lịch thi lưu trong `chrome.storage.local`.

## Chạy API cấu hình

Từ thư mục gốc, với .NET 10 SDK.

```powershell
dotnet run --project backend/FapQuickView.API
```

`GET http://127.0.0.1:5163/api/v1/extension/config` trả `requestTimeoutSeconds` và `minimumSupportedVersion` từ `backend/FapQuickView.API/appsettings.json`. Extension dùng mặc định khi API lỗi hoặc tắt.

## Kiểm tra

```powershell
npm --prefix frontend test
dotnet build backend/FapQuickView.sln
```
