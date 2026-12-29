<div align="center">

# 🎓 EduConnect

**پلتفرم یکپارچه مدیریت مدرسه، کلاس آنلاین و ارتباط هوشمند مدیران، معلمان، دانش‌آموزان و اولیا**

*Smart School Management, Real-Time Communication & Live Classroom Platform (Web + Android)*

[![Backend Tests](https://github.com/rasoolostovari/school-app/actions/workflows/backend-tests.yml/badge.svg)](https://github.com/rasoolostovari/school-app/actions/workflows/backend-tests.yml)
![Version](https://img.shields.io/badge/version-1.4.0-4f46e5)
![Frontend](https://img.shields.io/badge/frontend-Next.js_16-000000?logo=next.js)
![Backend](https://img.shields.io/badge/backend-Node.js_%2B_Express_%2B_Socket.IO-339933?logo=node.js)
![Mobile](https://img.shields.io/badge/android-Capacitor_8_(120Hz)-119EFF?logo=android)
![Tests](https://img.shields.io/badge/tests-214%2F214_passing-10b981)
![License](https://img.shields.io/badge/license-All_Rights_Reserved-dc2626)

</div>

---

## 📖 معرفی پروژه

**EduConnect** یک سامانه جامع مدیریت هوشمند مدرسه است که به‌صورت **پروژه دانشجویی دانشگاهی** طراحی و توسعه داده شده است. این پروژه هم‌زمان روی **وب (Desktop/Mobile PWA)** و **اپلیکیشن اندروید (Capacitor)** اجرا می‌شود و تمام پنل‌های مدرسه را به‌صورت لحظه‌ای (Real-Time) با **Socket.IO** و **WebRTC** به هم متصل می‌کند.

---

## ✨ امکانات کلیدی

### 👥 پنل‌های چندنقشی (Multi-Role RBAC)
- **مدیر مدرسه / معاون:** مدیریت معلمان، دانش‌آموزان، کلاس‌ها، دریافت زنده گزارش‌های حضور و غیاب معلمان، ارسال اطلاعیه هدفمند (دانش‌آموزان، اولیا، معلمان یا کل مدرسه)، جلسات آنلاین و وبینار کادر مدرسه.
- **معلم:** ساخت کلاس با ثبت‌نام خودکار دانش‌آموزان هم‌پایه، کلاس آنلاین با تخته هوشمند و WebRTC، ارسال تکلیف و آزمون با پیوست فایل، حضور و غیاب ۱۵ دقیقه‌ای و اشتراک‌گذاری رسمی با مدیریت، دفتر نمرات و آرشیو ویدیو.
- **دانش‌آموز:** عضویت آنی در کلاس‌ها، ثبت حضور با یک کلیک، تحویل تکالیف و شرکت در آزمون آنلاین زمان‌دار، مشاهده ویدیوها و جزوات PDF با کیفیت اصلی، پیام‌رسان خصوصی/گروهی و برنامه‌ریزی درسی.
- **اولیا:** مشاهده زنده حضور و غیاب فرزند (همراه با کارت‌های آماری و تاریخچه جلسات مشابه پنل معلم)، وضعیت تکالیف و نمرات آزمون‌ها، کارنامه و ارتباط مستقیم با دبیران.

### 🚀 قابلیت‌های فنی شاخص
- **کلاس آنلاین و وبینار زنده (`WebRTC`):** تبادل واقعی صدا و تصویر در کلاس آنلاین و اتاق وبینار مدیر/معلمان با صف ICE Candidate، ادغام ترک‌های صدا/تصویر، مدیریت collision و دکمه فعال‌سازی پخش صدا در وب‌ویو اندروید.
- **تخته هوشمند و نمایش فایل:** طراحی چندصفحه‌ای، اشکال هندسی، هایلایتر، آپلود جزوه PDF (با `cmaps` و `standard_fonts` کامل و ناوبری مستقیم بین صفحات) و تبدیل اسلایدهای PowerPoint.
- **نمایشگر بومی PDF و دانلود واقعی اندروید (`EduConnectDownloadPlugin`):**
  - باز کردن مستقیم فایل اصلی PDF در نمایشگر سیستم اندروید (`Intent.ACTION_VIEW` + `FileProvider`) و موتور برداری مرورگر در دسکتاپ بدون بهم‌ریختگی فونت فارسی.
  - دانلود مستقیم فایل‌ها در پوشه واقعی `Downloads/` از طریق `DownloadManager` و `MediaStore.Downloads`.
- **ضبط و تبدیل ویدیو به MP4:** اولویت ضبط با `video/mp4` (`H.264/AAC`) و اندپوینت تبدیل سمت سرور (`POST /api/v1/videos/convert-to-mp4`) با `ffmpeg` برای خروجی استاندارد MP4.
- **آپدیت خودکار بدون نصب مجدد (`Native ZIP OTA`):** پلاگین اختصاصی اندروید (`EduConnectOtaPlugin`) با اعتبارسنجی `SHA-256` و Rollback خودکار در صورت خطای اجرا.
- **پشتیبانی از نمایشگر ۱۲۰ هرتز اندروید:** تنظیم نرخ تازه‌سازی حداکثری (`90Hz / 120Hz / 144Hz`) در `MainActivity.java` همراه با بهینه‌سازی شتاب‌دهی GPU و CSS موبایل.

---

## 🛠️ پشته فناوری (Tech Stack)

| لایه | فناوری‌ها |
| --- | --- |
| **Frontend (Web)** | Next.js 16 (App Router, Static Export), React 19, Zustand, Axios, Socket.IO Client, PDF.js, jsPDF, Motion |
| **Mobile (Android)** | Capacitor 8 + پلاگین‌های بومی Java (`EduConnectOtaPlugin`, `EduConnectDownloadPlugin`, `120Hz Display Mode`) |
| **Backend (API)** | Node.js (24+ for tests), Express, Socket.IO, Knex.js, Joi, JWT (Access/Refresh + Revocation), Helmet, Compression, Multer |
| **Database** | SQLite3 (`better-sqlite3` با `WAL`، `mmap_size=256MB`، `busy_timeout=15s` و ایندکس‌های ترکیبی) — آماده مهاجرت به PostgreSQL (`DB_CLIENT=pg`) |
| **Process & CI** | PM2 (`ecosystem.config.js`), GitHub Actions (`backend-tests.yml` — `214/214` test + static unscoped-query lint) |

---

## 📁 ساختار پروژه

```text
school-app/
├── backend/                 # Express API, Socket.IO, WebRTC signaling, migrations (001..029), tests
│   ├── src/
│   │   ├── config/          # env config, knexfile (SQLite WAL / PostgreSQL)
│   │   ├── database/        # migrations & seeds
│   │   ├── middleware/      # auth, RBAC, upload, rate limiting, error handling
│   │   ├── modules/         # auth, classes, attendance, assignments, quizzes, messages, videos, schoolMeetings, ...
│   │   └── utils/           # CORS, realtime rooms, OTA bundle builder
│   ├── tests/               # smoke & security regression test suites (node:test)
│   └── ecosystem.config.js  # PM2 production process configuration
├── frontend/                # Next.js 16 static web app + Capacitor Android wrapper
│   ├── android/             # Android Gradle project (v1.4.0, versionCode 4)
│   ├── public/              # PDF.js worker, CMaps, standard fonts, PWA manifest & icons
│   └── src/                 # 52 app routes, stores, components, mobileDownload & OTA utils
├── .github/workflows/       # GitHub Actions CI pipeline
├── LICENSE                  # Copyright & All Rights Reserved license
└── README.md
```

---

## 🚀 راه‌اندازی محلی (Local Setup)

### پیش‌نیازها
- **Node.js** نسخه `18+` (برای اجرای تست‌های `node:test` با `expectFailure`: نسخه **`24.14+`**)
- **Java JDK 17** و **Android SDK** (فقط برای بیلد APK اندروید)
- **ffmpeg** (اختیاری — برای تبدیل ویدیوهای `.webm` ضبط‌شده به `.mp4` روی سرور)
- **PostgreSQL 14+** (اختیاری — پیش‌فرض محلی `SQLite` است)

### ۱. بک‌اند
```bash
cd backend
cp .env.example .env
# در .env حداقل NODE_ENV=development (یا production) و JWT_SECRET را تنظیم کنید
npm install
npm run migrate
npm run dev
# → http://localhost:3000  (Health: /api/health)
```

### ۲. فرانت‌اند
```bash
cd frontend
npm install
npm run dev
# → http://localhost:3000 (در محیط توسعه NEXT_PUBLIC_API_URL را تنظیم کنید)
```

### ۳. بیلد وب، OTA و APK اندروید
```bash
# بیلد استاتیک Next.js (خروجی به‌صورت خودکار در frontend/out و backend/public همگام می‌شود)
cd frontend
npm run build

# همگام‌سازی با پروژه اندروید و بیلد APK
npx cap sync android
cd android
./gradlew assembleDebug   # ویندوز: .\gradlew.bat assembleDebug
```

### ۴. اجرای تست‌ها و لینتر امنیتی
```bash
cd backend
npm test
```
این دستور ابتدا لینتر پرس‌وجوهای بدون اسکوپ (`lint:unscoped`) و سپس کل مجموعه تست‌های Smoke و Security (`214` تست) را روی دیتابیس آزمایشی مجزا اجرا می‌کند.

---

## ⚙️ نکات امنیتی، عملکرد و استقرار

- **امنیت:** جداسازی کامل چندمدرسه‌ای (`school_id`)، کنترل دسترسی مبتنی بر نقش (RBAC)، بررسی اسکوپ در تمام روت‌ها، احراز هویت JWT روی HTTP و Socket.IO، فیلتر CORS مشترک، اعتبارسنجی پسوند و امضای فایل‌های آپلودی، و محدودسازی نرخ درخواست سازگار با `cf-connecting-ip`.
- **بهینه‌سازی بار بالا:** فشرده‌سازی `gzip`، کش یک‌ساله `immutable` برای فایل‌های `/_next/static/*`، غیرفعال‌سازی `perMessageDeflate` در Socket.IO، کش بررسی نشست، `WAL + mmap + temp_store=MEMORY` در SQLite و ایندکس‌های ترکیبی روی جداول پرترافیک.
- **تماس/وبینار بین `4G/5G` و `Wi-Fi`:** در متغیرهای محیطی `.env` امکان تعریف سرور اختصاصی `TURN` (`TURN_URL`، `TURN_USERNAME`، `TURN_CREDENTIAL` یا `ICE_SERVERS_JSON`) وجود دارد.
- **مقیاس‌پذیری بسیار بالا:** برای `1000+` نویسنده همزمان یا چند سرور، `DB_CLIENT=pg` (PostgreSQL) به همراه Redis Adapter برای Socket.IO توصیه می‌شود.

---

## © حق کپی‌رایت و لایسنس (Copyright & License)

تمام حقوق مادی و معنوی این نرم‌افزار (شامل کد منبع، طراحی رابط کاربری، ساختار دیتابیس، مستندات و فایل‌های اجرایی) متعلق به **Rasool Ostovari (رسول استواری)** و **Maryam Nazemolsadat (مریم ناظم‌السادات)** است و **تمامی حقوق محفوظ می‌باشد (All Rights Reserved)**.

- **Copyright © 2026 [Rasool Ostovari](https://github.com/rasoolostovari) & Maryam Nazemolsadat — All Rights Reserved.**
- مشاهده این مخزن صرفاً جهت **بررسی و ارزیابی آموزشی و دانشگاهی** مجاز است. هرگونه کپی‌برداری، بازنشر، ویرایش برای توزیع مجدد، ارائه به‌نام خود یا استفاده تجاری بدون **اجازه کتبی** صاحبان امتیاز ممنوع است.
- برای مطالعه متن کامل شرایط استفاده، فایل [LICENSE](LICENSE) را ببینید.

<div align="center">

ساخته‌شده با ❤️ توسط **رسول استواری (Rasool Ostovari)** و **مریم ناظم‌السادات (Maryam Nazemolsadat)**

</div>
