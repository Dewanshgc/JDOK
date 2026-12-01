# JDOK

JDOK is a chat-only web app/PWA built with React, TypeScript, Vite, Firebase, and a Cloudflare Worker. Firebase Spark provides account auth and chat data. The frontend can be hosted on Firebase Hosting or GitHub Pages; the Worker securely connects chat members to one central Google Drive account for shared file storage.

## What this version does and does not do

- Email/password accounts, one-to-one and group chats, text messages, and private attachments.
- One-to-one chats use the other member's profile name automatically; only groups ask for a custom name.
- Four selectable themes (Light, Dark, Warm, and Blue), saved in the current browser.
- Group controls for viewing members, editable names/details and photos, admin roles, creator handoff, member management, @mentions, and group deletion.
- Edit/delete your own text messages and update your own display name, profile details, and profile photo.
- Insert emojis from the message composer; press Enter to send, Shift+Enter for a new line on desktop, or use the mobile new-line button.
- JPEG, PNG, and WebP profile/group photos up to 3 MB are stored in the shared Google Drive and served only through authenticated Worker routes.
- JPEG, PNG, WebP, GIF, MP4, WebM, PDF, TXT, DOCX, and XLSX uploads up to 20 MB per file.
- The Worker checks Firebase sign-in and chat membership before it uses the central Drive account. Drive credentials are never sent to the browser and Drive files are not made public.
- **This release is not end-to-end encrypted (E2EE).** Firebase/Drive encryption at rest does not mean only chat participants can read message contents. Use test data until a maintained E2EE design is implemented and independently reviewed.
- Audio/video calls are not implemented. They need WebRTC signaling and, for dependable calls across networks, a TURN relay.
- Shared files consume the central owner’s Google Drive quota, which is also shared with that Google account’s Gmail and Photos storage. Monitor quota and keep backups.

## Why the backend is Cloudflare, not Firebase Functions

The app is configured for **Firebase Spark**. Firebase’s current pricing table marks Cloud Functions as unavailable on Spark, so the file API and secure chat-creation endpoint run on a Cloudflare Worker instead. Firebase still provides Authentication, Firestore, and Hosting. Cloudflare’s published Workers Free limits currently include 100,000 requests/day and a 100 MB incoming request limit; JDOK limits each file to 20 MB. Limits and pricing can change, so check the provider pages before launch:

- [Firebase pricing plans](https://firebase.google.com/pricing)
- [Cloudflare Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/)

The Worker uses a Google Cloud service account to access Firestore through its REST API, and a separate OAuth client authorized as the central Drive owner to write Drive files. Keep both credentials in Cloudflare secrets. Firebase Spark remains the Firebase plan; do not deploy Cloud Functions or enable Blaze just for JDOK.

## Stack

- **Frontend/PWA:** React, TypeScript, Vite.
- **Accounts and live chat data:** Firebase Authentication and Cloud Firestore.
- **Static hosting:** Firebase Hosting or GitHub Pages.
- **Private API and central Drive access:** Cloudflare Worker, Google Identity Toolkit, Firestore REST API, and Google Drive API.

## Set up Firebase Spark

1. Create a Firebase project and Web App. Keep the project on **Spark**.
2. In Firebase Console, enable **Authentication → Email/Password** and create a **Cloud Firestore** database.
3. Add your local and deployed web domains to **Authentication → Settings → Authorized domains**, including `dewanshgc.github.io` if using GitHub Pages.
4. Copy `.env.example` to `.env.local`, then fill in the Web App values from Firebase Project settings. Set `VITE_API_BASE_URL` to your Worker URL after deploying the Worker.
5. Copy `.firebaserc.example` to `.firebaserc` and replace the example project ID.
6. Deploy the Firestore rules and indexes with the Firebase CLI (commands below).

Firebase Spark includes no-cost quotas for Auth and Firestore, subject to current product limits. JDOK does not use Firebase Storage. See the Firebase pricing page for the current quotas.

## Set up the Cloudflare Worker

1. Create a free Cloudflare account and install Wrangler:

   ```sh
   cd worker
   npm ci
   npx wrangler login
   ```

2. Copy `worker/.dev.vars.example` to `worker/.dev.vars` for local use. Fill the Firebase project ID/API key, central Drive folder ID, and allowed website origins. Never commit `.dev.vars`.
3. Create a Google Cloud service account in the Firebase project and grant it the minimum Firestore access required (the Firestore/Datastore user role). Create a key for local and Cloudflare Worker use. Keep the JSON key private.
4. Enable the Google Drive API. Create a server-side OAuth client and authorize the central Drive owner with the Drive scope needed to write to the existing folder (typically `https://www.googleapis.com/auth/drive`). This is a sensitive/restricted scope; check Google's verification and security-assessment requirements before public release. Create a private Drive folder and record its folder ID.
5. The Worker configuration in `worker/wrangler.jsonc` contains the nonsecret variables `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY`, `DRIVE_FOLDER_ID`, and `ALLOWED_ORIGINS`. Update their values there for deployment, and in `worker/.dev.vars` for local use. The allowed origins must include both the Firebase Hosting and GitHub Pages origins. Deploy the Worker, then add its private credentials using Wrangler. Use the local one-line JSON service-account key for `FIREBASE_SERVICE_ACCOUNT_JSON`:

   ```sh
   npx wrangler deploy
   npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_JSON
   npx wrangler secret put DRIVE_OAUTH_CLIENT_ID
   npx wrangler secret put DRIVE_OAUTH_CLIENT_SECRET
   npx wrangler secret put DRIVE_OAUTH_REFRESH_TOKEN
   ```

   The Worker is not ready to serve requests until these variables and secrets are configured. Never paste the service-account JSON, OAuth client secret, or refresh token into chat, GitHub, or tracked files.

6. Copy the resulting Worker URL (for example `https://jdok-api.YOUR_SUBDOMAIN.workers.dev`) into `VITE_API_BASE_URL` in `.env.local`.

The Worker verifies Firebase ID tokens through Google's Identity Toolkit API, checks chat membership in Firestore, and stores private Drive file metadata in Firestore. Restrict the service account to this project and keep its key only in Cloudflare secrets/local ignored files.

## Run locally

Install the frontend dependencies from the repository root and start Vite:

```sh
npm ci
npm run dev
```

In another terminal, run the Worker locally:

```sh
cd worker
npm ci
npx wrangler dev
```

Set `VITE_API_BASE_URL=http://127.0.0.1:8787` in the root `.env.local`; set the Worker values in `worker/.dev.vars`. For Worker API integration tests, use a dedicated Firebase test project so its real ID tokens can be verified by the Worker. Firebase Auth Emulator tokens are not accepted by the production Identity Toolkit verification endpoint. Do not use a production Drive folder when testing uploads.

On Windows PowerShell, use `npm.cmd`/`npx.cmd` if your execution policy blocks the `.ps1` shims.

## Deploy Firebase Hosting and the Worker

Install Firebase CLI and authenticate locally:

```sh
npm install --global firebase-tools
firebase login
```

Deploy Firestore rules/indexes and the static PWA while staying on Spark:

```sh
firebase deploy --only hosting,firestore:rules,firestore:indexes
```

Deploy the Worker from its folder:

```sh
cd worker
npx wrangler deploy
```

### GitHub Actions and public access

GitHub is the source repository and automation runner; Firebase Hosting or GitHub Pages serves the frontend, and the Cloudflare Worker serves its API. GitHub Pages does not run the Worker or provide Firebase/Drive backend services.

- **CI:** `.github/workflows/ci.yml` runs linting, frontend and Worker builds, and a production-output smoke check on pull requests and pushes to `master`.
- **Deploy:** `.github/workflows/deploy.yml` deploys Firebase Hosting, Firestore rules/indexes, and the Worker automatically on pushes to `master`. It can also be started manually from the GitHub Actions tab.
- **GitHub Pages:** `.github/workflows/pages.yml` builds the frontend with the correct `/JDOK/` asset base and deploys it to GitHub Pages on pushes to `master`.

To use GitHub Pages, open repository **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**. Add the repository variables below under **Settings → Secrets and variables → Actions**. These variables are used by both the Firebase and GitHub Pages builds.

- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_APP_ID`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_API_BASE_URL`

GitHub Actions does not read your local `.env.local` file. If the hosted page says Firebase settings are missing, one or more of these repository variables is absent or empty; the Pages and Firebase deploy workflows now stop with an error instead of publishing a frontend with disabled sign-in.

Add these repository secrets:

- `FIREBASE_SERVICE_ACCOUNT`: the complete JSON key for a dedicated deployment service account with Firebase Admin permissions for Hosting and Firestore rules/indexes deployment.
- `CLOUDFLARE_API_TOKEN`: a token scoped to the JDOK account with permission to deploy Workers.
- `CLOUDFLARE_ACCOUNT_ID`: the Cloudflare account ID used by Wrangler.

If `Deploy JDOK` reports that Google auth received neither a workload identity provider nor credentials JSON, verify that the complete service-account JSON is stored under the exact secret name `FIREBASE_SERVICE_ACCOUNT`.

The application build variables are embedded in public browser code; they identify the Firebase web app and are not private credentials. Never put a private key, OAuth client secret, or refresh token in a `VITE_` variable. Add `dewanshgc.github.io` to Firebase Authentication's **Authorized domains** and to the Worker `ALLOWED_ORIGINS` if it is not already present. Configure the Worker runtime secrets (Firebase server credential and Drive OAuth secrets) in Cloudflare separately; the GitHub workflow does not transfer or print them. Avoid committing `.env.local`, `worker/.dev.vars`, service-account JSON, or OAuth credentials.

The Firebase Hosting URL is already publicly reachable. To let others use it, keep Email/Password sign-in enabled and share the Hosting URL. Users must create JDOK accounts before they can be invited. The user picker intentionally shows signed-in users the basic profile name and email directory. JDOK is still a beta: it is not end-to-end encrypted and does not provide audio/video calls. Review the “Before inviting real users” checklist before sharing sensitive data or inviting a broad audience.

The Firebase production dependency audit is clean and the Worker dependency audit is clean. The full frontend audit still reports four moderate findings in the `vite-plugin-pwa`/Workbox build-time dependency chain; npm's suggested plugin downgrade is incompatible with this Vite 8 setup, so recheck for an upstream fix before public release.

## Firestore layout and access

- `users/{uid}`: account display name and email.
- `chats/{chatId}`: title, member UIDs, and recent-message preview.
- `chats/{chatId}/messages/{messageId}`: text or attachment message metadata.
- `chats/{chatId}/files/{fileId}`: private Drive file reference and metadata.

Signed-in users can list the basic `users` profiles (display name and email) so the new-conversation dialog can search and select existing JDOK accounts. Keep sensitive data out of this collection. Firestore rules allow chat reads/writes only to members. Chat creation and file metadata writes are performed by the Worker using its server credential; the Worker independently checks the Firebase user and chat membership before each operation.

## Before inviting real users

1. Choose and implement a maintained E2EE protocol/library, then test device/key lifecycle, backup/recovery, and encrypted attachment handling. Do not implement custom cryptography.
2. Add email verification, abuse controls, registration policy, rate limiting/App Check, account recovery, observability, backups, privacy/retention policies, and a tested incident response.
3. Set per-user and total storage limits; the current per-file limit is not a storage quota or abuse-prevention system.
4. Review Firebase, Cloudflare, Google Drive API, OAuth, and legal requirements for your intended audience and region.
