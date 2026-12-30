<div align="center">

# 🎓 EduConnect

**پلتفرم یکپارچه مدیریت هوشمند مدرسه، کلاس آنلاین، تخته هوشمند و ارتباط لحظه‌ای**

*Comprehensive Smart School Management, Live Classroom, Smartboard & Real-Time Communication Platform (Web + Android)*

[![Backend Tests](https://github.com/rasoolostovari/school-app/actions/workflows/backend-tests.yml/badge.svg)](https://github.com/rasoolostovari/school-app/actions/workflows/backend-tests.yml)
![Release](https://img.shields.io/badge/android_release-v1.4.2_(code_6)-4f46e5)
![Frontend](https://img.shields.io/badge/frontend-Next.js_16.3_+_React_19-000000?logo=next.js)
![Backend](https://img.shields.io/badge/backend-Node.js_+_Express_+_Socket.IO-339933?logo=node.js)
![Mobile](https://img.shields.io/badge/mobile-Capacitor_8_(120Hz_/_Delta_OTA)-119EFF?logo=android)
![Database](https://img.shields.io/badge/database-SQLite_WAL_/_PostgreSQL-003B57?logo=sqlite)
![Migrations](https://img.shields.io/badge/migrations-31_(001–031)-0ea5e9)
![Tests](https://img.shields.io/badge/tests-214_passing-10b981)
![License](https://img.shields.io/badge/license-All_Rights_Reserved-dc2626)

[معرفی پروژه](#-معرفی-پروژه) • [معماری سیستم](#-معماری-سیستم) • [امکانات و پنل‌ها](#-امکانات-بر-اساس-نقش-کاربری) • [قابلیت‌های فنی شاخص](#-قابلیتهای-فنی-شاخص) • [ماژول‌های API](#-ساختار-api-و-ماژولها) • [راه‌اندازی محلی](#-راهاندازی-و-اجرا) • [امنیت و تست](#-امنیت-مقیاسپذیری-و-تست) • [لایسنس](#-حق-کپیرایت-و-لایسنس)

</div>

---

## 📖 معرفی پروژه

**EduConnect** یک سامانه جامع **مدیریت هوشمند مدرسه (LMS + SMS)** است که به‌عنوان **پروژه دانشجویی دانشگاهی** طراحی و پیاده‌سازی شده است. این پلتفرم به‌صورت **چندمدرسه‌ای (Multi-Tenant)** و **چندنقشی (RBAC)** روی **وب (Desktop/Mobile)** و **اپلیکیشن بومی اندروید (Capacitor 8)** اجرا می‌شود و تمام تعاملات مدرسه—از برگزاری کلاس آنلاین و تخته هوشمند گرفته تا پیام‌رسان لحظه‌ای، امور مالی، کارنامه رسمی و هوش مصنوعی—را در یک اکوسیستم واحد به هم متصل می‌کند.

> **آخرین نسخه اپلیکیشن اندروید:** `v1.4.2` (`versionCode: 6`) — مجهز به به‌روزرسانی خودکار **Native Delta OTA** بدون نیاز به نصب مجدد APK، پشتیبانی از نمایشگرهای **90/120/144Hz** و دانلود و نمایش بومی فایل‌ها.

---

## 🏗️ معماری سیستم

```mermaid
flowchart TB
    subgraph Clients["کلاینت‌ها (Web & Android)"]
        WEB["Next.js 16 (Static Export / 52 Pages)"]
        AND["Android APK (Capacitor 8)\n120Hz • Delta OTA • DownloadManager"]
    end

    subgraph Edge["درگاه امن (HTTPS / WSS)"]
        TUN["Reverse Proxy / Tunnel\n(مثلاً Tailscale Funnel با گواهی TLS)"]
    end

    subgraph Server["بک‌اند (Node.js + PM2)"]
        API["Express REST API (/api/v1/*)\n23 ماژول دامنه‌ای + Helmet + Rate Limit"]
        WS["Socket.IO Server\nچت، حضور آنلاین، وایت‌برد، WebRTC & PCM16"]
        OTA["OTA Bundle Engine\nFull ZIP + SHA-256 Delta Patch"]
        FF["ffmpeg (اختیاری)\nتبدیل ویدیوهای ضبط‌شده به MP4"]
    end

    subgraph Data["ذخیره‌سازی و سرویس‌های جانبی"]
        DB["SQLite (better-sqlite3 WAL)\nیا PostgreSQL (DB_CLIENT=pg)"]
        FS["فایل‌ها و ویدیوهای محافظت‌شده\n(/uploads + ?token= + HTTP 206 Range)"]
        AI["Google Gemini AI (@google/genai)\nتولید سوال/تمرین و OCR برگه به دیجیتال"]
    end

    WEB --> TUN
    AND --> TUN
    TUN --> API
    TUN --> WS
    API --> DB
    API --> FS
    API --> OTA
    API --> FF
    API --> AI
    WS --> DB
```

---

## ✨ امکانات بر اساس نقش کاربری

سامانه از **۸ برچسب نقش کاربری** در لایه رابط کاربری و کنترل دسترسی (RBAC) پشتیبانی می‌کند: `admin`، `manager`، `teacher`، `counselor`، `financial_officer`، `accountant`، `student` و `parent`.

| نقش | دسترسی‌ها و امکانات کلیدی |
| --- | --- |
| **مدیر و معاون (`admin` / `manager`)** | ستاد مدیریت مدرسه، تعریف و مدیریت معلمان/دانش‌آموزان/کلاس‌ها، وبینار و جلسات آنلاین کادر مدرسه (`/dashboard/school-meetings/`)، ارسال اطلاعیه هدفمند (دانش‌آموزان، اولیا، معلمان یا کل مدرسه)، دریافت و تایید زنده گزارش‌های حضور و غیاب معلمان، عملیات هوشمند (سیدا، OCR، شبا و لاگ پیامک)، مدیریت وب‌سایت مدرسه، گزارش‌های ممیزی (Audit Logs) و پشتیبان‌گیری دیتابیس |
| **معلم (`teacher`)** | ساخت کلاس و همگام‌سازی خودکار دانش‌آموزان، برگزاری کلاس آنلاین با تخته هوشمند و WebRTC، مدیریت مجوز صدا/دوربین/اشتراک‌صفحه/تخته برای دانش‌آموزان، تخته هوشمند مستقل با ضبط ویدیو و خروجی PDF/PNG، تکالیف و آزمون‌های آنلاین با پیوست فایل، حضور و غیاب و ارسال گزارش به مدیریت، دفتر نمره، کارنامه و آرشیو ویدیویی |
| **مشاور (`counselor`)** | پرونده انضباطی و هدایت تحصیلی، برنامه‌ریزی درسی، ارتباط مستقیم با دانش‌آموزان و اولیا، و دسترسی به ابزارهای هوش مصنوعی آموزشی |
| **مسئول مالی / حسابدار (`financial_officer` / `accountant`)** | صدور و مدیریت دفتر شهریه، تخفیف‌ها و اقساط، بررسی و تایید پرداخت‌ها، اعتبارسنجی شماره شبا و پیگیری امور مالی مدرسه |
| **دانش‌آموز (`student`)** | پیوستن آنی به کلاس‌ها و کلاس زنده، ثبت و مشاهده حضور و غیاب، تحویل تکالیف، شرکت در آزمون‌های زمان‌دار، مشاهده کارنامه، آرشیو ویدیو و جزوات PDF با کیفیت اصلی، دفتر برنامه‌ریزی تحصیلی، برنامه هفتگی، پیام‌رسان خصوصی/گروهی و تیکت پشتیبانی |
| **ولی دانش‌آموز (`parent`)** | پایش زنده حضور و غیاب فرزند، وضعیت تکالیف و آزمون‌ها، کارنامه و نمرات، پرونده انضباطی و مشاوره، پایش برنامه‌ریزی درسی، امور شهریه و پرداخت، اطلاعیه‌ها، تیکت و ارتباط مستقیم با دبیران *(گزینه «برنامه هفتگی فرزند» از پنل اولیا، جست‌وجوی سریع هدر و دسترسی مستقیم به مسیر آن حذف شده است)* |

---

## 🚀 قابلیت‌های فنی شاخص

### ۱. پیام‌رسان لحظه‌ای و چندرسانه‌ای (`/dashboard/messages/`)
- گفتگوی **خصوصی و گروهی** مبتنی بر **Socket.IO** با همگام‌سازی لحظه‌ای و واکشی صحیح آخرین ۲۰۰ پیام (مرتب‌سازی `DESC` + `reverse` برای جلوگیری از گم‌شدن پیام‌های جدید در چت‌های طولانی).
- **تیک دوم آبی خوانده‌شدن (`message:read`)**، **وضعیت آنلاین و آخرین بازدید (`presence:update` و `GET /api/v1/messages/presence/:userId`)** و **نشانگر درحال تایپ (`chat:typing`)**.
- **ریپلای پیام‌ها** با اسکرول و هایلایت پیام مرجع، **واکنش ایموجی (`message:reaction` و `group:message:reaction`)**، منوی زمینه با کلیک روی پیام (Telegram-style)، و دکمه شناور **پرش به آخرین پیام**.
- کامپوننت مشترک انتخاب ایموجی (`EmojiPicker`) در پیام‌ها، کلاس آنلاین و وبینار، و نوار ارسال تک‌ردیفه با منوی پیوست یکپارچه (`MessageComposer`).
- **پخش مستقیم ویدیو و فایل‌های محافظت‌شده** با افزودن `?token=` به آدرس‌های `/uploads/...` برای استریم **HTTP `206 Partial Content`** روی تگ `<video playsInline>` همراه با fallback ایمن `Blob` با تشخیص خودکار `MIME`.

### ۲. کلاس آنلاین و وبینار مدرسه (`/dashboard/classes/[id]/live/` و `/dashboard/school-meetings/`)
- سیگنال‌دهی **WebRTC (`webrtc_signal`)** برای تبادل صدا، تصویر و اشتراک صفحه با سرورهای STUN (`stun.l.google.com:19302` و `stun1.l.google.com:19302`).
- **مسیر پشتیبان صوتی (`audio_chunk`)** با نرخ نمونه‌برداری `16 kHz` مونو `PCM16` روی Socket.IO جهت انتقال صدا در شبکه‌هایی که اتصال مستقیم WebRTC برقرار نمی‌شود (در زمان برقراری WebRTC به‌طور خودکار غیرفعال می‌ماند).
- **وایت‌برد تعاملی چندصفحه‌ای** (`wb_draw`، `wb_undo`، `wb_clear`، `wb_change_bg`، `wb_page_change`)، کنترل دسترسی‌های تخته/میکروفون/دوربین/اشتراک‌صفحه با اعلان‌های کوتاه‌مدت قابل بستن، و **جعبه متن فارسی قابل جابه‌جایی و ویرایش** (`wb_text_upsert`، `wb_text_delete`).
- اشتراک جزوه (`PDF`، `PowerPoint`، `Word`، تصویر و ویدیو) با **کنترل زوم (`+` / درصد قابل کلیک برای بازنشانی به `۱۰۰٪` / `−`)**، **پینچ و جابه‌جایی عمودی دو انگشتی** در موبایل، و `Ctrl + Scroll` در دسکتاپ.

### ۳. تخته هوشمند مستقل و ضبط ویدیو (`/dashboard/record/`)
- انتخاب تخته **سفید** یا **شطرنجی**، پشتیبانی از **چند صفحه تخته** و **صفحه سفید نت‌برداری کناری (Split Pane)**.
- منوهای شناور (Portaled to `document.body`) مقاوم در برابر بریدگی اسکرول افقی موبایل و سازگار با حالت تاریک و روشن.
- باز کردن فایل‌های **PDF** (مجهز به `cmaps` و `standard_fonts` لوکال)، **Word (`.docx`/`.doc`/`.txt`)**، **PowerPoint (`.pptx`)**، **عکس** و **ویدیو**.
- **زوم هم‌زمان فایل و لایه نقاشی (`۵۰٪` تا `۳۰۰٪`)** با دکمه‌های `+` / `۱۰۰٪` / `−`، اسکرول چهارجهته، **پینچ و پن دو انگشتی** در موبایل و `Ctrl + Scroll` در دسکتاپ (با حفظ دقت مختصات قلم در همه سطوح زوم).
- ضبط ترکیبی تخته و میکروفون با اولویت `video/mp4`، تبدیل سمت سرور `.webm` به `.mp4` با `ffmpeg` (`POST /api/v1/videos/convert-to-mp4`)، ارسال مستقیم به **پیام‌ها** (با `File` و `MIME` واقعی ویدیو) و انتشار در **آرشیو ویدیوها**.

### ۴. اپلیکیشن اندروید بومی و Delta OTA
- **نمایشگر با نرخ تازه‌سازی بالا (`MainActivity.java`):** انتخاب خودکار بیشترین نرخ تازه‌سازی هم‌وضوح صفحه‌نمایش (`90Hz` / `120Hz` / `144Hz`).
- **به‌روزرسانی کم‌حجم بدون نصب مجدد (`EduConnectOtaPlugin.java`):** پشتیبانی از **Native Delta OTA** (`GET /api/v1/system/ota-manifest` + `POST /api/v1/system/ota-delta.zip` + fallback کامل `ota-bundle.zip`) با اعتبارسنجی `SHA-256` و Rollback خودکار در صورت خطا.
- **دانلود واقعی و نمایشگر PDF بومی (`EduConnectDownloadPlugin.java`):** ذخیره فایل‌ها در پوشه واقعی `Downloads/` از طریق `DownloadManager` / `MediaStore.Downloads` و باز کردن مستقیم فایل اصلی PDF در نمایشگر سیستم اندروید (`Intent.ACTION_VIEW` + `FileProvider`) بدون به‌هم‌ریختگی فونت‌های فارسی.

### ۵. هوش مصنوعی، سیدا و رابط کاربری
- **دستیار هوش مصنوعی (Google Gemini / `@google/genai`):** تولید سوال/تمرین/تحلیل آموزشی (`POST /api/v1/ai/generate`) و تبدیل برگه کاغذی به دیجیتال با OCR (`POST /api/v1/ai/paper-to-digital` و `/commit`).
- **عملیات هوشمند مدرسه (`/dashboard/smart-operations/`):** پیش‌نمایش و ورود داده‌های **سیدا**، خروجی نمرات برای سیدا، اعتبارسنجی **شبا** و ثبت لاگ پیامک.
- **تجربه کاربری مدرن و بومی‌سازی‌شده:** کامپوننت مشترک `CustomSelect` (با جست‌وجوی خودکار برای فهرست‌های بلند و پشتیبانی از دکمه بازگشت اندروید)، اعداد فارسی، تم روشن/تاریک، `ToastAutoDismisser` برای جلوگیری از قفل‌شدن پیام‌ها در WebView اندروید، و بازنشانی تک‌مسیره (Single-Flight Mutex) توکن در `api.js` جهت جلوگیری از خروج ناخواسته کاربر.

---

## 🛠️ پشته فناوری (Tech Stack)

| لایه | فناوری‌ها و کتابخانه‌ها |
| --- | --- |
| **Frontend (Web)** | Next.js `16.3.6` (App Router, Static Export — `52` صفحه استاتیک روی `36` مسیر), React `19`, Zustand `5`, Tailwind CSS `4`, Axios, Socket.IO Client, PDF.js (`pdfjs-dist`), jsPDF, JSZip, Motion, React Icons, Lucide |
| **Mobile (Android)** | Capacitor `8` (`@capacitor/android` `8.5.3`, `@capacitor/app`) + پلاگین‌های بومی Java (`MainActivity`, `EduConnectOtaPlugin`, `EduConnectDownloadPlugin`), Gradle + JDK 17 |
| **Backend (API & RT)** | Node.js, Express `4.21`, Socket.IO `4.7`, Knex.js `3.1`, Joi `17`, JWT (`jsonwebtoken`), `bcryptjs`, Helmet, Compression, Multer, Sharp, JSZip, `@google/genai`, `express-rate-limit`, Morgan |
| **Database** | SQLite3 (`better-sqlite3` با `WAL`، `synchronous=NORMAL`، `mmap_size=256MB`، `cache_size=64MB`، `temp_store=MEMORY`، `busy_timeout=15s`، `foreign_keys=ON`) — **۳۱ Migration (`001` تا `031`)** — آماده مهاجرت به PostgreSQL (`DB_CLIENT=pg`) |
| **Operations & CI** | PM2 (`backend/ecosystem.config.js`), `ffmpeg` (اختیاری برای تبدیل MP4), GitHub Actions (`backend-tests.yml` روی Node.js `24`) |

---

## 📁 ساختار پروژه

```text
school-app/
├── backend/                          # سرویس REST API، Socket.IO، سیگنال‌دهی WebRTC و OTA
│   ├── src/
│   │   ├── app.js                    # نقطه ورود Express و مانت تمام اندپوینت‌ها
│   │   ├── socket.js                 # مدیریت رویدادهای لحظه‌ای، حضور، چت، تخته، WebRTC و PCM16
│   │   ├── config/                   # تنظیمات محیطی، database.js و knexfile.js
│   │   ├── database/                 # ۳۱ فایل migration (001..031) و seedها
│   │   ├── middleware/               # auth (JWT/RBAC)، errorHandler، persianNormalizer، upload
│   │   ├── modules/                  # ۲۳ ماژول دامنه‌ای (ai, auth, classes, messages, videos, ...)
│   │   └── utils/                    # otaBundle، corsOrigins، auditLogger، realtime، helpers
│   ├── tests/                        # تست‌های smoke، regression و security (node:test)
│   ├── ecosystem.config.js           # پیکربندی PM2 برای اجرای پروداکشن
│   └── .env.example                  # الگوی متغیرهای محیطی بک‌اند
├── frontend/                         # اپلیکیشن وب Next.js و پروژه اندروید Capacitor
│   ├── android/                      # پروژه Gradle اندروید (v1.4.2 / versionCode 6)
│   │   └── app/src/main/java/.../    # MainActivity، EduConnectOtaPlugin، EduConnectDownloadPlugin
│   ├── public/                       # PDF.js worker، cmaps، standard_fonts، آیکون‌ها و مانیفست
│   └── src/
│       ├── app/                      # مسیرهای App Router (۳۶ route / ۵۲ صفحه استاتیک)
│       ├── components/               # common (CustomSelect/EmojiPicker)، communication، smartboard، layout، ...
│       ├── lib/                      # api.js (single-flight refresh)، socket، docxRenderer، pptxRenderer
│       ├── stores/                   # مدیریت وضعیت با Zustand (authStore و ...)
│       └── utils/                    # mobileDownload، formatGrade، gradebookPdfExporter
├── .github/workflows/
│   └── backend-tests.yml             # پایپلاین CI گیت‌هاب اکشنز
├── dev-server.js                     # اجرای یکپارچه محیط توسعه
├── LICENSE                           # مجوز انحصاری (All Rights Reserved)
└── README.md
```

---

## 🔌 ساختار API و ماژول‌ها

تمام اندپوینت‌های اصلی زیر پیشوند `/api/v1` قرار دارند (همراه با `/api/health` برای پایش سلامت):

| دسته | مسیر پایه |
| --- | --- |
| **احراز هویت و نشست** | `/api/v1/auth` |
| **مدیریت مدرسه، سیدا و پیامک** | `/api/v1/school` |
| **کلاس‌ها و جلسات** | `/api/v1/classes` |
| **تکالیف** | `/api/v1/assignments` و `/api/v1/classes/:classId/assignments` |
| **آزمون‌ها** | `/api/v1/quizzes` و `/api/v1/classes/:classId/quizzes` |
| **حضور و غیاب و گزارش‌ها** | `/api/v1/classes/:classId/attendance` و `/api/v1/attendance-reports` |
| **دروس، دفتر نمره و برنامه هفتگی** | `/api/v1/courses`، `/api/v1/gradebook`، `/api/v1/schedules` |
| **دفتر برنامه‌ریزی و انضباطی** | `/api/v1/study-planner`، `/api/v1/discipline` |
| **پیام‌رسان و اعلان‌ها** | `/api/v1/messages`، `/api/v1/notifications`، `/api/v1/announcements` |
| **وبینار و جلسات کادر مدرسه** | `/api/v1/school-meetings` |
| **آرشیو ویدیو و آپلود** | `/api/v1/videos`، `/api/v1/upload`، `/api/v1/temp-downloads/:ticket` |
| **امور مالی، تیکت و بازخورد** | `/api/v1/finance`، `/api/v1/tickets`، `/api/v1/feedback`، `/api/v1/analytics` |
| **هوش مصنوعی و OCR** | `/api/v1/ai` (`/generate`، `/paper-to-digital`، `/paper-to-digital/commit`) |
| **سیستم، OTA، بکاپ و ممیزی** | `/api/v1/system/app-version`، `/ota-manifest`، `/ota-delta.zip`، `/ota-bundle.zip`، `/download-apk`، `/sync-status`، `/backups`، `/backup-now`، `/audit-logs` |

---

## ⚙️ متغیرهای محیطی (Environment Variables)

از `backend/.env.example` کپی بگیرید (`cp backend/.env.example backend/.env`) و مقادیر لازم را تنظیم کنید:

| متغیر | الزامی | پیش‌فرض / توضیح |
| --- | --- | --- |
| `NODE_ENV` | بله | `development` یا `production` (سرور در صورت خالی‌بودن اجرا نمی‌شود) |
| `PORT` | خیر | `5000` |
| `JWT_SECRET` | بله | کلید تصادفی قوی برای امضای Access Token (`openssl rand -hex 48`) |
| `JWT_REFRESH_SECRET` | بله | کلید تصادفی قوی برای امضای Refresh Token |
| `JWT_EXPIRES_IN` | خیر | `15m` در کد (`1h` در `.env.example`؛ برای تجربه کاربری موبایل می‌توان مثلاً `12h` گذاشت) |
| `JWT_REFRESH_EXPIRES_IN` | خیر | `7d` |
| `UPLOAD_DIR` | خیر | `./uploads` |
| `MAX_FILE_SIZE` | خیر | پیش‌فرض کد: `262144000` بایت (۲۵۰ مگابایت) |
| `FRONTEND_URL` | خیر | `http://localhost:3000` |
| `DB_CLIENT` | خیر | در حالت پیش‌فرض `SQLite`؛ برای PostgreSQL مقدار `pg` بگذارید (`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`) |
| `GEMINI_API_KEY` | اختیاری | برای فعال‌سازی دستیار هوش مصنوعی و OCR (`GEMINI_MODEL` و `GEMINI_BASE_URL` اختیاری) |
| `SMS_API_KEY` / `SMS_SENDER` | اختیاری | تنظیمات سرویس پیامک |
| `NEXT_PUBLIC_API_URL` | فرانت‌اند | آدرس API در زمان بیلد فرانت‌اند (مثلاً `https://<your-host>/api/v1`) |

---

## 🚀 راه‌اندازی و اجرا

### پیش‌نیازها
- **Node.js** نسخه `18+` (برای اجرای مجموعه تست‌های `node:test` با `expectFailure`: نسخه **`24.14+`**)
- **Java JDK 17** و **Android SDK** (فقط برای بیلد APK اندروید)
- **ffmpeg** (اختیاری — برای تبدیل سمت سرور ویدیوهای `.webm` به `.mp4`)
- **PostgreSQL 14+** (اختیاری — در محیط پیش‌فرض از `SQLite` استفاده می‌شود)

### ۱. راه‌اندازی بک‌اند
```bash
cd backend
cp .env.example .env
# در فایل .env مقادیر NODE_ENV و JWT_SECRET / JWT_REFRESH_SECRET را تنظیم کنید
npm install
npm run migrate
npm run dev
# Health Check: http://localhost:5000/api/health
```

برای اجرای پایدار روی سرور با **PM2**:
```bash
cd backend
pm2 start ecosystem.config.js --env production
pm2 save
```

### ۲. راه‌اندازی فرانت‌اند
```bash
cd frontend
npm install
npm run dev
# آدرس پیش‌فرض: http://localhost:3000
```

### ۳. بیلد استاتیک وب، تولید Delta OTA و APK اندروید
```bash
# بیلد خروجی استاتیک (به‌صورت خودکار در frontend/out و backend/public همگام می‌شود)
cd frontend
npm run build

# همگام‌سازی وب‌اپ با پروژه اندروید و تولید APK
npx cap sync android
cd android
./gradlew assembleDebug    # در ویندوز: .\gradlew.bat assembleDebug
```

> پس از جایگزینی پوشه `backend/public` روی سرور و پاک‌کردن کش `backend/ota/*`، اولین درخواست به `GET /api/v1/system/app-version` مانیفست و بسته **Native Delta OTA** را به‌صورت خودکار بازسازی می‌کند و کاربران بدون نصب مجدد APK فقط فایل‌های تغییریافته را دریافت می‌کنند.

---

## 🛡️ امنیت، مقیاس‌پذیری و تست

### اجرای تست‌های خودکار و لینتر امنیتی
```bash
cd backend
npm test
```
این دستور ابتدا لینتر پرس‌وجوهای بدون اسکوپ (`npm run lint:unscoped`) و سپس تمام **۲۱۴ تست** واحد، Smoke و Security Regression را با `node:test` روی یک دیتابیس آزمایشی مجزا (`.tmp/educonnect.test.db`) اجرا می‌کند.

### تمهیدات امنیتی و بهینه‌سازی
- **جداسازی چندمدرسه‌ای (`school_id`) و کنترل نقش (RBAC):** بررسی اسکوپ و دسترسی در روت‌های HTTP و اتاق‌های Socket.IO.
- **مدیریت امن نشست‌ها:** JWT Access/Refresh با محافظت در برابر استفاده مجدد (Replay/Revocation) در بک‌اند و mutex تک‌مسیره (Single-Flight) در کلاینت، به‌همراه محدودسازی نرخ درخواست مجزا برای مسیرهای `auth` و `finance`.
- **محافظت فایل‌ها:** اعتبارسنجی نوع فایل آپلودی و دسترسی احرازشده به فایل‌های `/uploads/...` همراه با پشتیبانی `Range / 206` برای استریم روان ویدیو.
- **بهینه‌سازی عملکرد:** فشرده‌سازی HTTP با `compression`، فعال‌سازی `WAL` و `mmap` و ۳۱ مایگریشن به‌همراه ایندکس‌های ترکیبی روی جداول پرترافیک (`029_add_hot_path_indexes.js`).
- **مقیاس‌پذیری برای بار بسیار بالا:** برای استقرار چندسروره یا بیش از ۱۰۰۰ نویسنده هم‌زمان، تغییر `DB_CLIENT=pg` (PostgreSQL) و افزودن Redis Adapter برای Socket.IO توصیه می‌شود.

---

## © حق کپی‌رایت و لایسنس

تمام حقوق مادی و معنوی این نرم‌افزار (شامل کد منبع، طراحی رابط کاربری، ساختار دیتابیس، مستندات و فایل‌های اجرایی) متعلق به **Rasool Ostovari (رسول استواری)** و **Maryam Nazemolsadat (مریم ناظم‌السادات)** است و **تمامی حقوق محفوظ است (All Rights Reserved)**.

- **Copyright © 2026 [Rasool Ostovari](https://github.com/rasoolostovari) & Maryam Nazemolsadat — All Rights Reserved.**
- مشاهده این مخزن صرفاً جهت **بررسی و ارزیابی آموزشی و دانشگاهی** مجاز است. هرگونه کپی‌برداری، بازنشر، تغییر برای توزیع مجدد، ارائه به‌نام خود یا استفاده تجاری بدون **اجازه کتبی** صاحبان امتیاز ممنوع است.
- جزئیات کامل شرایط استفاده در فایل [LICENSE](LICENSE) درج شده است.

<div align="center">

ساخته‌شده با ❤️ توسط **رسول استواری (Rasool Ostovari)** و **مریم ناظم‌السادات (Maryam Nazemolsadat)**

</div>
