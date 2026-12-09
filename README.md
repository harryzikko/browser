# PersonalBrowser — iOS

Trình duyệt cá nhân dựng lại trải nghiệm Cốc Cốc trên iPhone: tab & ẩn danh, omnibox đáy,
trang mới speed dial, chặn quảng cáo EasyList + EasyPrivacy, dò – tải video/audio (kể cả HLS,
audio tách rời), phụ đề, lưu tiến độ xem, chế độ đọc, chế độ tối, khoá Face ID, cảnh báo trang
độc hại và kho mật khẩu nội bộ. Chạy trên **WKWebView** — đúng như mọi trình duyệt trên iOS.

Đây là bản dựng lại hành vi từ bản RE `CocCoc 162.0.116` (xem `../REPORT.md`).
Không có mã nguồn Cốc Cốc nào được dịch ngược — binary bị FairPlay mã hoá. Toàn bộ
native lẫn JS trong repo là code mới của dự án (`Resources/js/pb_*.js`); bản RE chỉ
dùng để hiểu hành vi và định hình giao thức JS ↔ native.

---

## 1. Tính năng

| Nhóm | Đã có |
|---|---|
| Tab | nhiều tab, tab grid, đóng/mở lại tab, tab ẩn danh, đóng tab khi thoát |
| Điều hướng | omnibox đáy, gợi ý lịch sử/dấu trang + Google suggest, tìm bằng giọng nói (vi-VN), tìm trong trang, trang chủ, URL scheme `personalbrowser://` |
| Trang mới | speed dial 8 ô (thêm/sửa/xoá, tối đa 12), lịch sử gần đây |
| Bảo vệ | EasyList 56.9k rule + EasyPrivacy 56.9k + 7.7k rule ẩn phần tử, khiên bật/tắt theo trang, allowlist, chặn popup (chỉ mở khi có chạm), chặn ảnh/script |
| An toàn | cảnh báo trang lừa đảo/độc hại trước khi mở, danh sách cục bộ, được phép "vẫn tiếp tục" cho phiên hiện tại |
| Lỗi | trang lỗi native theo từng nguyên nhân (mất mạng, DNS, timeout, chứng chỉ SSL…), thử lại / tìm trên web |
| Media | dò video/audio **mọi frame**, adapter YouTube (InnerTube IOS/ANDROID + HLS dự phòng) / TikTok / Facebook / Instagram / X / Vimeo, dò request mạng + JSON script, panel native, thumbnail, chọn chất lượng, tải MP4, tải HLS (ghép segment, giải mã AES-128), ghép audio+video bằng AVFoundation, phụ đề WebVTT/SRT, lưu & tiếp tục tiến độ xem |
| Đọc | chế độ đọc trích DOM, chỉnh cỡ chữ, chế độ tối có re-invert ảnh/video |
| Bảo mật | khoá app bằng Face ID / mật khẩu máy, tab ẩn danh `nonPersistent`, kho mật khẩu trong Keychain + tự điền form đăng nhập sau khi xác thực thiết bị |
| Dữ liệu | lịch sử, dấu trang, tải xuống, danh sách phát, tiến độ xem — JSON cục bộ; nhập dấu trang HTML từ Safari/Chrome |
| Cập nhật | manifest HTTPS cho script `pb_*.js`, bộ luật chặn và danh sách cảnh báo; SHA-256 bắt buộc với script |
| Chia sẻ | Share Extension: mở liên kết trong app hoặc thêm vào danh sách phát |

**Cố tình bỏ** (giống kế hoạch trong REPORT): login, news feed, quảng cáo, Firebase/Facebook SDK,
shopping, AI summarize, sync. Đây là phần monetization của bản gốc, không phải giá trị trình duyệt.

---

## 2. Cấu trúc

```
PersonalBrowser/
├── PersonalBrowser.xcodeproj/        # sinh tự động bởi tools/gen_project.py
├── PersonalBrowser/
│   ├── App/                          # entry, RootView, theme, AppServices
│   ├── Browser/                      # Tab, TabController, WebView, omnibox,
│   │                                 # tab grid, NTP, menu, error/safety page
│   ├── Data/                         # models, AppDatabase, SettingsStore,
│   │                                 # ResourceStore, ResourceUpdater, BookmarkImporter
│   ├── Privacy/                      # AdBlockManager, SafeBrowsing, PinLockManager,
│   │                                 # PasswordManager
│   ├── Page/                         # reader, find-in-page, voice search, share
│   ├── Media/                        # MediaStore, MediaPanel, DownloadCenter,
│   │                                 # HLSDownloader, MediaMuxer, SubtitlePlayer
│   ├── Settings/                     # settings, history/bookmarks/downloads/playlist
│   └── Resources/
│       ├── js/                       # pb_media_detect, pb_youtube_background,
│       │                             # pb_readability, pb_night_mode,
│       │                             # pb_popup_gesture, pb_password
│       ├── rules/                    # EasyList, EasyPrivacy, element hiding,
│       │                             # no_images, no_scripts, unsafe_domains,
│       │                             # manifest.json, LICENSE-EASYLIST.txt
│       ├── Assets.xcassets
│       └── Info.plist
├── ShareExtension/                   # target appex (share / open / playlist)
├── tools/
│   ├── gen_project.py                # sinh .xcodeproj (chạy lại sau khi thêm file)
│   ├── gen_icon.py                   # sinh icon 1024
│   └── abp2wkrules.py                # EasyList (ABP) -> WKContentRuleList JSON
└── .github/workflows/build-ipa.yml   # build IPA không ký trên macOS runner
```

---

## 3. Build

### 3a. Trên Mac (nhanh nhất)

```bash
python3 tools/gen_project.py   # sinh PersonalBrowser.xcodeproj
open PersonalBrowser.xcodeproj
```

Chọn team ký → chạy trên máy thật (iOS 17+). Nếu chỉ build simulator, không cần team.
Project có hai target: app và `ShareExtension` (embed tự động).

### 3b. Không có Mac — GitHub Actions

1. Đưa thư mục `PersonalBrowser/` lên repo GitHub (workflow nằm ở `.github/workflows/`).
2. Tab **Actions → Build IPA → Run workflow**.
3. Tải artifact `PersonalBrowser-unsigned-ipa` về.
4. Ký bằng **Sideloadly** hoặc **AltStore**, hoặc cert developer trả phí.
5. Cài lên máy: iOS 16+ cần bật **Developer Mode**.

> Artifact là **unsigned**. Với Apple ID free, app chạy tối đa 7 ngày rồi phải ký lại.
> Share Extension cần một bundle id riêng (`…​.ShareExtension`) trong provisioning profile;
> Sideloadly thường tự đăng ký, nhưng nếu không cài được extension thì app chính vẫn chạy.
> Credential provider extension của Cốc Cốc **không** dựng lại được: entitlement
> `com.apple.developer.authentication-services.autofill-credential-provider` do Apple cấp riêng.
> Autofill nội bộ trong trình duyệt thì dùng được (mục 7).

### 3c. Đổi bundle id / tên

- Bundle id: sửa `BUNDLE_ID` trong `tools/gen_project.py`, chạy lại (extension tự theo).
- Tên hiển thị: `CFBundleDisplayName` trong `Resources/Info.plist`.
- Icon: sửa `tools/gen_icon.py` rồi chạy, hoặc thay `AppIcon-1024.png`.

---

## 4. Script media hoạt động thế nào

1. `ScriptInjection` inject `pb_media_detect.js` vào **mọi frame** tại
   `atDocumentStart`.
2. Nguồn candidate:
   - `<video>/<audio>` kể cả `<source>` và thuộc tính lazy `data-*`;
   - request `fetch`/XHR/`PerformanceObserver` (kể cả URL không có đuôi trên
     `googlevideo.com`, `fbcdn.net`, `tiktokcdn.com`, `twimg.com`…);
   - **adapter theo site**: YouTube (`ytInitialPlayerResponse` /
     `movie_player.getPlayerResponse()`: `formats`, `adaptiveFormats`,
     `hlsManifestUrl`, `captions`), TikTok (`SIGI_STATE`,
     `__UNIVERSAL_DATA_FOR_REHYDRATION__`), Facebook
     (`playable_url`, `browser_native_*`, `hd_src`/`sd_src`), Instagram
     (`video_versions`), X/Twitter (`video.twimg.com` variants), Vimeo
     (`playerConfig.request.files`); fallback quét JSON/script cho mọi URL media.
3. **YouTube**: trang web hiện dùng SABR — `adaptiveFormats` không có `url`, còn
   itag 18 chỉ có `signatureCipher`. Vì vậy `adapterYouTube` báo video id về native;
   `YouTubeResolver` gọi InnerTube (`/youtubei/v1/player`) bằng client **IOS**, fallback
   **ANDROID**, nhận URL googlevideo trực tiếp (không cipher, không `n`) cho tới 4K và
   `hlsManifestUrl` làm dự phòng. Đây là lý do bản trước không tải được YouTube.
4. `MediaStore` nhận JSON, dedupe, sắp xếp, thêm thumbnail và phụ đề.
5. Tải:
   - MP4 trực tiếp → `URLSession` với `Referer`, `User-Agent`, cookie từ `WKWebsiteDataStore`.
   - `m3u8` → `HLSDownloader`: chọn variant, tải segment, giải mã AES-128 (CommonCrypto),
     ghép `.ts`/`.mp4`; đọc thêm audio rendition nếu tách rời.
   - Video có `audioUrl` riêng (YouTube adaptive) → `MediaMuxer` ghép bằng
     `AVMutableComposition` + `AVAssetExportSession` (passthrough trước, re-encode sau).
6. YouTube phát nền: `pb_youtube_background.js` giả lập Page Visibility + `AVAudioSession`
   + `UIBackgroundModes: audio`.
7. Tiến độ: script báo `{type:"progress"}` mỗi ~4 s; app lưu theo URL/trang và gọi
   `window.__pbResumeVideo(seconds)` khi mở lại. Player native cũng lưu vị trí.
8. Phụ đề: `<track>` + request `.vtt`/`.srt` + caption track của YouTube; player phủ
   phụ đề lên video, tải sidecar `.vtt`/`.srt` về thư mục Downloads.

Giới hạn thực tế:
- **DRM** (Netflix, Spotify, TV360, FPT Play…) — không tải được, đúng như mọi trình duyệt.
- URL ký sẵn của YouTube/Facebook/TikTok **hết hạn sau vài giờ**; tải ngay thì được.
- Site chỉ phát bằng MSE `blob:` mà JSON của trang không lộ URL (một số site ngoài
  YouTube) vẫn không tải được. YouTube được xử lý riêng qua InnerTube.
- Client IOS/ANDROID của YouTube là API không chính thức; YouTube đổi version/bot-check
  là resolver có thể hỏng và phải cập nhật app (script JS không cứu được phần này).
- HLS `SAMPLE-AES` chưa hỗ trợ; `AES-128` thì có.
- Video chỉ có track hình + track tiếng tách rời sẽ phát im tiếng khi bấm "Phát" trực tiếp
  trong panel (AVPlayer không tự ghép); tải xuống thì được ghép. Âm thanh trong trang vẫn đủ.

---

## 5. Chặn quảng cáo

- `Resources/rules/easylist.json` — 56.925 rule mạng từ **EasyList** (gồm `@@` exception,
  `$domain=` → `if-domain`/`unless-domain`, `$third-party`).
- `Resources/rules/easyprivacy.json` — 56.915 rule từ **EasyPrivacy** (tracker).
- `Resources/rules/easylist_cosmetic.json` — 7.716 rule `##` ẩn phần tử, chỉ giữ rule
  theo tên miền (generic hiding bị bỏ vì WebKit không biểu diễn được `#@#`).
- `ads_core.json` (107 rule) là fallback nếu list lớn biên dịch lỗi.
- Mỗi list biên dịch riêng trong `AdBlockManager`; identifier chứa hash nội dung nên
  cập nhật file là WebKit biên dịch lại, không dùng cache cũ.
- Khiên trên thanh công cụ bật/tắt theo trang; danh sách tin cậy quản lý trong Cài đặt.

Chuyển lại từ EasyList:

```bash
curl -L https://easylist.to/easylist/easylist.txt -o easylist.txt
curl -L https://easylist.to/easylist/easyprivacy.txt -o easyprivacy.txt
python3 tools/abp2wkrules.py network  easylist.txt   PersonalBrowser/Resources/rules/easylist.json
python3 tools/abp2wkrules.py cosmetic easylist.txt   PersonalBrowser/Resources/rules/easylist_cosmetic.json
python3 tools/abp2wkrules.py network  easyprivacy.txt PersonalBrowser/Resources/rules/easyprivacy.json
```

Cập nhật `manifest.json` (số rule) sau khi đổi list. EasyList/EasyPrivacy là
CC BY-SA 3.0 / GPLv3 — xem `rules/LICENSE-EASYLIST.txt`.

---

## 6. An toàn & trang lỗi

- `SafeBrowsing` đối chiếu host với `unsafe_domains.txt` (3.000 tên miền mẫu từ
  **Phishing Army**, có ghi ngày). Trang trùng sẽ hiện cảnh báo trước khi tải; người dùng
  có thể "vẫn tiếp tục" cho phiên hiện tại.
- Danh sách chạy cục bộ, không gửi URL đi đâu; tắt trong Cài đặt.
- `ErrorPageView` thay cho thẻ lỗi chung: phân biệt mất mạng, DNS, timeout, chứng chỉ SSL,
  từ chối kết nối; có thử lại, trang chủ, tìm trên web, chép địa chỉ.

---

## 7. Mật khẩu

- `pb_password.js` phát hiện form đăng nhập, báo native để hiện nút chìa khoá; khi submit
  gửi `{type:"credentials"}` để app hỏi "Lưu mật khẩu?".
- Kho lưu trong **Keychain** (`kSecAttrAccessibleWhenUnlockedThisDeviceOnly`), mở bằng
  Face ID / mật khẩu máy; xem, xoá, xoá tất cả trong Cài đặt → Kho mật khẩu.
- Điền tự động: chọn tài khoản trong kho khi trang có form; giá trị được set qua native
  setter + `input`/`change` event để React/Vue nhận.
- Đây là autofill **trong trình duyệt**. Autofill toàn hệ thống (AutoFill Passwords trong
  Settings) cần credential provider extension + entitlement Apple cấp riêng, không tự ký được.

---

## 8. Cập nhật từ xa

Cài đặt → "Cập nhật từ xa" → dán URL manifest HTTPS:

```json
{
  "version": 3,
  "resources": [
    { "name": "pb_media_detect", "type": "js", "version": 2,
      "url": "https://example.com/pb_media_detect.js", "sha256": "…" },
    { "name": "easylist", "type": "rule", "version": 5,
      "url": "https://example.com/easylist.json", "sha256": "…" },
    { "name": "unsafe_domains", "type": "list", "version": 2,
      "url": "https://example.com/unsafe_domains.txt", "sha256": "…" }
  ]
}
```

- Chỉ nhận `pb_media_detect`, `pb_youtube_background`, `pb_readability`, `pb_night_mode`,
  `pb_popup_gesture`, `pb_password` (type `js`); `easylist`, `easylist_cosmetic`,
  `easyprivacy`, `ads_core` (type `rule`); `unsafe_domains` (type `list`).
- Script **bắt buộc** có SHA-256 khớp; file ghi atomic, lưu ở Application Support,
  ưu tiên hơn bản bundle. Script mới áp dụng cho tab mở sau; rule list được biên dịch lại ngay.
- Manifest sai/không HTTPS → báo lỗi, không ghi gì.

---

## 9. Chia sẻ và URL scheme

- `personalbrowser://open?url=…` — mở liên kết trong tab mới.
- `personalbrowser://search?q=…` — tìm trong tab hiện tại.
- `personalbrowser://playlist?url=…&title=…` — thêm vào danh sách phát.
- Share Extension (`ShareExtension/`) nhận URL từ share sheet, có hai nút "Mở trong Trình Duyệt"
  và "Thêm vào danh sách phát". Handoff qua URL scheme nên không cần App Group.

---

## 10. Bảo mật & riêng tư

- Tab ẩn danh: `WKWebsiteDataStore.nonPersistent()`, không ghi lịch sử/tiến độ.
- Khoá app: `LocalAuthentication` (`.deviceOwnerAuthentication`).
- Mật khẩu: Keychain; không nằm trong JSON database.
- Mọi dữ liệu (lịch sử, dấu trang, tải xuống) nằm trong container app.
- App **không** có analytics, không có SDK bên thứ ba.

---

## 11. Việc còn lại

- Extension credential provider toàn hệ thống (cần entitlement Apple cấp).
- Notification service extension (dự án không có push backend).
- Nhập thêm lịch sử Safari (chỉ file bookmark HTML có sẵn).
- Adapter cho thêm site khi cấu trúc thay đổi (TikTok/Facebook hay đổi; cập nhật qua manifest).
- YouTube InnerTube client version nằm trong `Media/YouTubeResolver.swift`; khi YouTube
  chặn client cũ thì phải sửa version và build lại.
- ffmpeg fork chỉ cần nếu muốn ghép codec ngoài MP4 (AV1/Opus/AC-3).

---

## 12. Ghi chú pháp lý

- Repo chỉ chứa code của dự án này: Swift, script `pb_*`, rule list chuyển từ EasyList/
  EasyPrivacy (CC BY-SA 3.0 / GPLv3, có attribution) và danh sách cảnh báo từ Phishing Army.
- Không script/asset Cốc Cốc nào được phân phối; bản RE chỉ dùng để hiểu hành vi.
- Tên tính năng và bố cục UX lấy cảm hứng từ Cốc Cốc; phần code thì không.
