# Weekly QR Code Attendance Management System

A production-ready full-stack web application for managing weekly attendance with cryptographically signed QR codes, real-time Socket.IO updates, server-enforced timing rules, and camera-based QR scanning.

## Tech Stack

- **Frontend:** HTML5, CSS3, Vanilla JavaScript, Lucide Icons, `html5-qrcode` (device camera QR scanner), Socket.IO client
- **Backend:** Node.js, Express.js, Socket.IO, `qrcode`, `bcrypt`, `jsonwebtoken`, `helmet`, `dotenv`
- **Database:** MongoDB Community Server + Mongoose ODM (Atlas-ready via `MONGODB_URI`)

## Attendance Rules (Server-Enforced)

All timestamps and attendance statuses are calculated strictly on the backend server:

| Elapsed Time Since Session Start | Status |
|---|---|
| `0 – 10 minutes` | **Present** |
| `After 10 – 20 minutes` | **Late** |
| `At 20 minutes` | **Session Auto-Closed** (remaining active participants marked **Absent**) |

- QR codes are cryptographically signed with HMAC-SHA256 and expire automatically after 20 minutes.
- A participant can only record attendance once per session (enforced via MongoDB compound unique index `{ session, participant }`).
- An independent server-side lifecycle timer and background sweeper automatically close expired sessions even if no browser is open.

## Prerequisites

- **Node.js** v18+ (tested with Node.js v24)
- **MongoDB Community Server** running locally on `mongodb://127.0.0.1:27017` (or a MongoDB Atlas connection URI)

## Local Installation & Startup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env` and set strong random secrets for `JWT_SECRET` and `QR_SIGNING_SECRET`:
   ```bash
   cp .env.example .env
   ```
   On Windows PowerShell:
   ```powershell
   Copy-Item .env.example .env
   ```

3. **Choose Storage Mode (Local File Storage or MongoDB):**
   By default, `.env` is configured with `STORAGE_MODE=local`, which persists all users, participants, sessions, attendance records, and settings to `data/attendance.db.json` with zero external database installation required.

   When you are ready to use MongoDB Community Server locally (or MongoDB Atlas):
   ```env
   STORAGE_MODE=mongodb
   MONGODB_URI=mongodb://127.0.0.1:27017/weekly_qr_attendance
   ```

4. **Start the application:**
   ```bash
   npm start
   ```
   For development auto-reload:
   ```bash
   npm run dev
   ```

5. **Open in browser:**
   Visit `http://localhost:3000`.
   - On first launch (when no administrator exists in the database), you will be presented with the **Create Administrator Account** screen to initialize your first admin user.
   - Alternatively, you can create an administrator from the CLI:
     ```bash
     npm run create-admin -- "Admin Name" "admin@example.com" "YourStrongPassword123"
     ```

## Running Automated Lifecycle Tests

Make sure local MongoDB is running, then execute:
```bash
npm test
```
The test suite uses an isolated `weekly_qr_attendance_test` database and cleans up after completion.

## Deploying to Vercel

This project includes [api/index.js](api/index.js) and [vercel.json](vercel.json) for Vercel serverless deployment:

1. Push this repository to GitHub.
2. Import the repository in the Vercel dashboard (Framework Preset: **Other**).
3. Add Environment Variables in Vercel (recommended):
   - `STORAGE_MODE=local` (or `mongodb` once you connect MongoDB Atlas)
   - `JWT_SECRET=<random 32+ char string>`
   - `QR_SIGNING_SECRET=<random 32+ char string>`
4. Note on `STORAGE_MODE=local` on Vercel:
   - Vercel serverless filesystems only allow writes to `/tmp`, so local JSON storage writes to `/tmp/weekly_qr_attendance.db.json`. That is great for testing and previewing on Vercel, though `/tmp` resets on cold starts. For permanent cloud persistence across serverless instances, switch to MongoDB Atlas (`STORAGE_MODE=mongodb` + `MONGODB_URI=...`).

## Switching to MongoDB Community Server or MongoDB Atlas Later

1. Create a MongoDB Atlas cluster and database user (or start local MongoDB Community Server).
2. Update `STORAGE_MODE` and `MONGODB_URI` in `.env` (or your hosting provider's environment variables):
   ```env
   STORAGE_MODE=mongodb
   MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/weekly_qr_attendance?retryWrites=true&w=majority
   ```
3. Set `NODE_ENV=production`, `COOKIE_SECURE=true` (when served over HTTPS), and strong 32+ character secrets for `JWT_SECRET` and `QR_SIGNING_SECRET`.

## Project Structure

```
├── server.js                     # Express + Socket.IO entry point & lifecycle startup
├── scripts/
│   └── createAdmin.js            # CLI utility to create an administrator
├── src/
│   ├── config/                   # Environment & MongoDB connection config
│   ├── controllers/              # REST API controllers (auth, participants, sessions, attendance, dashboard, settings)
│   ├── middleware/               # JWT auth, RBAC, and centralized error handling
│   ├── models/                   # Mongoose schemas & unique indexes
│   ├── routes/                   # Express route definitions
│   ├── services/                 # QR signing/generation & independent session expiration lifecycle
│   ├── sockets/                  # Socket.IO authentication & room management
│   └── utils/                    # Server time rules, CSV export, async handler
├── public/
│   ├── index.html                # Login & Initial Admin Setup portal
│   ├── admin.html                # Administrator Dashboard & Fullscreen QR Presentation Mode
│   ├── participant.html          # Participant Portal & Camera QR Scanner
│   ├── css/                      # Modular design tokens & stylesheets
│   └── js/                       # Vanilla JS frontend modules
└── tests/
    └── attendanceLifecycle.test.js
```
