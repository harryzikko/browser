# PersonalBrowser — iOS

Trình duyệt cá nhân dựng lại trải nghiệm Cốc Cốc trên iPhone: tab & ẩn danh, omnibox đáy,
trang mới speed dial, chặn quảng cáo, dò – tải video/audio (kể cả HLS), chế độ đọc,
chế độ tối, khoá Face ID. Chạy trên **WKWebView** — đúng như mọi trình duyệt trên iOS.

Đây là bản dựng lại hành vi từ bản RE `CocCoc 162.0.116` (xem `../REPORT.md`).
Không có mã nguồn Cốc Cốc nào được dịch ngược — binary bị FairPlay mã hoá. Toàn bộ
native lẫn JS trong repo là code mới của dự án (`Resources/js/pb_*.js`); bản RE chỉ
dùng để hiểu hành vi và định hình giao thức JS ↔ native. Không có script hay asset
nào của Cốc Cốc nằm trong repo.

---

## 1. Tính năng

| Nhóm | Đã có trong v1 |
|---|---|
| Tab | nhiều tab, tab grid, đóng/mở lại tab, tab ẩn danh, đóng tab khi thoát |
| Điều hướng | omnibox đáy, gợi ý lịch sử/dấu trang + Google suggest, tìm bằng giọng nói (vi-VN), tìm trong trang (native find), trang chủ |
| Trang mới | speed dial 8 ô (thêm/sửa/xoá, tối đa 12), lịch sử gần đây |
| Bảo vệ | chặn quảng cáo bằng `WKContentRuleList`, chặn popup (chỉ cho phép khi có thao tác chạm), chặn ảnh, chặn script, allowlist theo tên miền (khiên trong menu) |
| Media | dò video/audio mọi frame, panel phương tiện, chọn nguồn/chất lượng, tải MP4 trực tiếp, tải HLS (ghép segment, giải mã AES-128), phát bằng AVPlayer, thêm vào danh sách phát, **ghép audio+video tách rời bằng AVFoundation** |
| Đọc | chế độ đọc trích DOM, chỉnh cỡ chữ, chế độ tối có re-invert ảnh/video |
| Bảo mật | khoá app bằng Face ID / mật khẩu máy, tab ẩn danh dùng `nonPersistent` store |
| Dữ liệu | lịch sử, dấu trang, tải xuống, danh sách phát — lưu JSON cục bộ |

**Cố tình bỏ** (giống kế hoạch trong REPORT): login, news feed, quảng cáo, Firebase/Facebook SDK,
shopping, AI summarize, sync. Đây là phần monetization của bản gốc, không phải giá trị trình duyệt.

---

## 2. Cấu trúc

```
PersonalBrowser/
├── PersonalBrowser.xcodeproj/        # sinh tự động bởi tools/gen_project.py
├── PersonalBrowser/
│   ├── App/                          # entry, RootView, theme, AppServices
│   ├── Browser/                      # Tab, TabController, WebView, omnibox, tab grid, NTP, menu
│   ├── Data/                         # models, AppDatabase (JSON), SettingsStore
│   ├── Privacy/                      # AdBlockManager, PinLockManager
│   ├── Page/                         # reader, find-in-page, voice search, share
│   ├── Media/                        # MediaStore, MediaPanel, DownloadCenter, HLSDownloader, MediaMuxer
│   ├── Settings/                     # settings, history/bookmarks/downloads/playlist
│   └── Resources/
│       ├── js/                       # script pb_* tự viết
│       ├── rules/                    # ads_core.json, no_images.json, no_scripts.json
│       ├── Assets.xcassets
│       └── Info.plist
├── tools/
│   ├── gen_project.py                # sinh .xcodeproj (chạy lại sau khi thêm file)
│   ├── gen_icon.py                   # sinh icon 1024
│   └── abp2wkrules.py                # đổi EasyList (ABP) -> WKContentRuleList JSON
└── .github/workflows/build-ipa.yml   # build IPA không ký trên macOS runner
```

---

## 3. Build

### 3a. Trên Mac (nhanh nhất)

```bash
python3 tools/gen_project.py   # sinh PersonalBrowser.xcodeproj (chạy lại sau khi thêm file Swift)
open PersonalBrowser.xcodeproj
```

Chọn team ký của bạn → chạy trên máy thật (iOS 17+). Nếu chỉ build simulator, không cần team.

### 3b. Không có Mac — GitHub Actions

1. Đưa thư mục `PersonalBrowser/` lên một repo GitHub (workflow nằm ở `.github/workflows/`).
2. Tab **Actions → Build IPA → Run workflow**.
3. Tải artifact `PersonalBrowser-unsigned-ipa` về.
4. Ký bằng **Sideloadly** (Windows, dùng Apple ID free — 7 ngày) hoặc **AltStore**, hoặc cert
   developer trả phí (1 năm). TrollStore chỉ dùng được trên iOS đủ điều kiện.
5. Cài lên máy: iOS 16+ cần bật **Developer Mode** (Cài đặt → Quyền riêng tư & bảo mật).

> Artifact là **unsigned**, không cài trực tiếp bằng cách nhấn đúp. Sideloadly sẽ ký lại
> với Apple ID của bạn, sau đó app chạy được tối đa 7 ngày rồi phải ký lại (nếu dùng ID free).

### 3c. Đổi bundle id / tên

- Bundle id: sửa `BUNDLE_ID` trong `tools/gen_project.py`, chạy lại.
- Tên hiển thị: `CFBundleDisplayName` trong `Resources/Info.plist`.
- Icon: sửa `tools/gen_icon.py` rồi chạy, hoặc thay `AppIcon-1024.png`.

---

## 4. Script media hoạt động thế nào

1. `ScriptInjection` inject `pb_media_detect.js` vào **mọi frame** tại
   `atDocumentStart`. Script gom candidate từ ba nguồn: phần tử `<video>/<audio>`
   (kể cả `<source>` và `data-*` lazy), request `fetch`/XHR/`PerformanceObserver`,
   và metadata trang (Open Graph, Twitter card, JSON-LD). Kết quả gửi dạng JSON
   string qua handler `PBMediaBridge`.
2. `MediaStore` nhận, dedupe theo `elementId` (hoặc hash URL), sắp xếp, publish.
   Phần tử bị gỡ khỏi DOM được báo lại bằng `media_item_removed`.
3. Nút nổi hiện số nguồn → mở `MediaPanel`. Mỗi item có nhiều `sources` (chất lượng).
4. Tải:
   - MP4 trực tiếp → `URLSession` với header `Referer`, `User-Agent` và cookie đồng bộ từ `WKWebsiteDataStore`.
   - `m3u8` → `HLSDownloader`: chọn variant theo `hlsMaxHeight`, tải segment tuần tự,
     giải mã `AES-128` (CommonCrypto), ghép thành `.ts` hoặc `.mp4` (fMP4).
   - Trang tách hình và tiếng (video track + audio rendition, hoặc `audioUrl` riêng):
     `MediaMuxer` tải đủ hai luồng rồi ghép bằng `AVMutableComposition` + `AVAssetExportSession`
     — passthrough (remux, không mất chất) trước, re-encode `AVAssetExportPresetHighestQuality`
     nếu codec không hợp MP4. Tắt bằng "Ghép âm thanh và hình khi tải" trong Cài đặt.
5. YouTube phát nền: `pb_youtube_background.js` giả lập Page Visibility
   (`hidden=false`, `visibilityState="visible"`) trong mọi frame YouTube, kèm
   `AVAudioSession` + `UIBackgroundModes: audio` khi app ra nền.

Giới hạn thực tế:
- **DRM** (Netflix, Spotify, TV360, FPT Play gói DRM) — không tải được, đúng như mọi trình duyệt.
- Video có **âm thanh tách rời** (HLS audio rendition, hoặc `audioUrl` riêng) được ghép
  tự động bằng AVFoundation.
  Codec mà MP4 không chứa được (một số codec AV1/Opus lạ) sẽ re-encode; nếu vẫn không xuất được,
  app giữ phần hình và ghi cảnh báo thay vì báo lỗi chung.
- HLS mã hoá `SAMPLE-AES` chưa hỗ trợ; `AES-128` thì có.
- Script dò media là heuristic tự viết (đuôi file, content-type, metadata): URL không
  có đuôi và không lộ content-type sẽ bị bỏ sót; video phát bằng MSE (`blob:`) như
  YouTube không đưa ra link tải được. Site đổi cấu trúc thì cập nhật script trong
  `Resources/js` rồi build lại.

---

## 5. Chặn quảng cáo

- `Resources/rules/ads_core.json` — danh sách khởi điểm (~107 rule tên miền mạng quảng cáo/tracker
  + vài mẫu đường dẫn). Đủ dùng hằng ngày, không thay thế EasyList đầy đủ.
- Muốn mạnh hơn: tải EasyList, chuyển đổi:

```bash
curl -L https://easylist.to/easylist/easylist.txt -o easylist.txt
python3 tools/abp2wkrules.py easylist.txt PersonalBrowser/Resources/rules/ads_core.json
```

- Đổi file rule → **tăng identifier** trong `Privacy/AdBlockManager.swift`
  (`pb.ads.v1` → `pb.ads.v2`) để WebKit biên dịch lại, rồi build lại app.
- Tắt chặn cho một trang: menu → "Tắt chặn quảng cáo cho trang này" (lưu allowlist).

---

## 6. Bảo mật & riêng tư

- Tab ẩn danh: `WKWebsiteDataStore.nonPersistent()`, không ghi lịch sử.
- Khoá app: `LocalAuthentication` (`.deviceOwnerAuthentication` = Face ID/Touch ID hoặc mật khẩu máy).
  Máy chưa đặt mật khẩu → app báo và không khoá để tránh tự khoá mình.
- Mọi dữ liệu (lịch sử, dấu trang, tải xuống) nằm trong container app, không gửi đi đâu.
- App **không** có analytics, không có SDK bên thứ ba.

---

## 7. Việc còn lại (P1/P2)

- Ghép A/V đã có bằng AVFoundation (`Media/MediaMuxer.swift`). Nếu cần codec ngoài MP4
  (AV1/Opus/AC-3, hoặc ghép có chọn khoảng thời gian) thì mới phải nhúng `ffmpeg-kit` fork.
- Extension "Mở bằng", credential provider, share extension.
- Đồng bộ tiến độ video và phụ đề — chưa có, sẽ viết script `pb_*` mới.
- Import dữ liệu Safari (HTML bookmarks).
- Cập nhật script/rule từ URL riêng như Cốc Cốc (`ios_resources_info.json`) — hiện chỉ bundle.

---

## 8. Ghi chú pháp lý

- Repo chỉ chứa code của dự án này: Swift, script `pb_*` và rule list tự soạn. Không
  script/asset Cốc Cốc nào được phân phối; bản RE chỉ dùng để hiểu hành vi.
- Tên tính năng và bố cục UX lấy cảm hứng từ Cốc Cốc; phần code thì không.
