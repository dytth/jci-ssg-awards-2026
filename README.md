# JCI South Saigon Awards 2026

Website giới thiệu dự án, ứng viên và bảng quản trị kết quả cho **JCI South Saigon Awards 2026** (*One Member · One Impact*).

> **Lưu ý dữ liệu công khai**: Repository này đã loại bỏ toàn bộ thông tin nhạy cảm (`.env`, database SQLite, các bản sao lưu, email, số điện thoại và cơ chế OTP). File `data/members.private.json` đi kèm chỉ chứa dữ liệu hội viên mẫu ẩn danh phục vụ chạy thử và kiểm thử.

## Tính năng chính

- **Landing page sự kiện**: Bộ đếm thời gian bình chọn (đã đóng sau 23:59 ngày 25.12.2026 GMT+7), quy định bình chọn, mô tả 05 hạng mục giải thưởng và lộ trình xét giải (*The Road to Excellence*).
- **Showcase 05 hạng mục**:
  - `Best Project` (9 dự án kèm chỉ số nổi bật và phóng to ảnh).
  - `Best Member`, `Best New Member`, `Best Volunteer`, `Best Junior Member` (danh sách đề cử và popup/liên kết xem hồ sơ ứng viên).
- **Trang quản trị `/admin`**:
  - Bảo vệ bằng mật khẩu quản trị (`ADMIN_PASSWORD` trong `.env` hoặc Cloudflare Secret).
  - Xem kết quả bình chọn tổng hợp theo 5 hạng mục, tải CSV kết quả / danh sách, quản lý hồ sơ & ảnh ứng viên, quản lý danh sách hội viên hiển thị và reset dữ liệu với xác nhận 2 bước.
- **Hỗ trợ 2 môi trường triển khai**:
  - Node.js 24+ (không dùng dependency runtime ngoài) + SQLite (`node:sqlite`).
  - Cloudflare Worker + Cloudflare D1 + Static Assets.

## Cấu trúc thư mục

```text
public/                 HTML, CSS, JavaScript và tài nguyên ảnh công khai
src/
  server.mjs            HTTP server Node.js + API quản trị
  db.mjs                Lớp truy cập SQLite local
  env.mjs               Đọc cấu hình từ .env
  worker.template.mjs   Template cho Cloudflare Worker
data/
  categories.json       Danh sách 4 hạng mục cá nhân và ứng viên
  projects.json         Danh sách 9 dự án Best Project
  candidate_details.json Thông tin bổ sung của ứng viên
  profiles.json         Đường dẫn hồ sơ mặc định
  members.private.json  Dữ liệu hội viên mẫu ẩn danh
migrations/             Các file migration cho Cloudflare D1
scripts/
  build-worker.mjs      Build Worker bundle ra dist/worker.mjs
tests/                  Kiểm thử Node/SQLite và Cloudflare Worker/D1
```

## Chạy local

### 1. Tạo file môi trường

Sao chép `.env.example` thành `.env` và đặt mật khẩu quản trị:

```bash
cp .env.example .env
```

```env
PORT=3001
NODE_ENV=production
COOKIE_SECURE=true
ADMIN_PASSWORD=CHANGE_ME_ADMIN_PASSWORD
```

### 2. Khởi động server

```bash
npm start
```

- Trang công khai: `http://localhost:3001`
- Trang quản trị: `http://localhost:3001/admin`

### 3. Chạy kiểm thử

```bash
npm test
```

Lệnh này build lại `dist/worker.mjs` và chạy toàn bộ test trong `tests/app.test.mjs` và `tests/worker.test.mjs`.

## Triển khai lên Cloudflare Worker + D1

1. Tạo database D1 và điền `database_id` của bạn vào `wrangler.jsonc`.
2. Áp dụng các file migration trong `migrations/` lên D1:
   ```bash
   npx wrangler d1 migrations apply jci-ssg-2026-award-db --remote
   ```
3. Khai báo secret mật khẩu quản trị:
   ```bash
   npx wrangler secret put ADMIN_PASSWORD
   ```
4. Build và deploy Worker:
   ```bash
   npm run build:worker
   npx wrangler deploy
   ```
