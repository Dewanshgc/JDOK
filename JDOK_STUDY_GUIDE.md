# JDOK Study Guide

## Purpose of this guide

This guide explains JDOK for knowledge transfer (KT) and reverse knowledge
transfer (reverse KT). It starts with the user experience, explains the
technology in plain language, then follows the work from one source file to
another and from the browser to the cloud.

You do not need to be a programmer to understand the main ideas. Code and
configuration names are included so that a developer can use this guide to
find the implementation.

## JDOK in one minute

JDOK is an installable website for signing in, creating conversations,
sending text, and sharing supported files with other JDOK accounts.

- The **browser app** displays the screens and responds to clicks and typing.
- A **theme picker** lets each user choose Light, Dark, Warm, or Blue; the
  choice is saved in that browser.
- **Firebase Authentication** checks who signed in.
- **Cloud Firestore** stores accounts, conversations, message text, and file
  descriptions, and tells open browsers when data changes.
- A **Cloudflare Worker** is the private server-side helper for creating
  conversations and moving files. It checks the signed-in user and
  conversation membership.
- **Google Drive** stores the actual shared file contents in one configured
  Drive folder. JDOK does not use Firebase Storage.
- **Firebase Hosting** serves the built website.

The important distinction is: Firestore stores the conversation and file
metadata; Drive stores the bytes of an image, video, or document.

## What this version does and does not do

Implemented:

- Create an account and sign in with email and password.
- See conversations that include the signed-in account.
- Create a conversation by entering a name and inviting existing JDOK
  accounts by email. Multiple invitees can be separated with commas, newlines,
  or semicolons.
- Send text messages and receive live updates while the conversation is open.
- Upload and download supported images, videos, and documents.
- Install the website like an app on supported browsers and devices.

Not implemented or not guaranteed:

- **Audio and video calls are not implemented.** A video-related icon in the
  interface is not a working call feature. Calling would need WebRTC,
  signaling, and likely a TURN relay.
- **Messages and files are not end-to-end encrypted (E2EE).** The service
  providers and authorized server components may process the data. Encryption
  at rest by a provider is not the same as E2EE. Use test data only until a
  reviewed E2EE design is added.
- The app is a Progressive Web App (PWA), not a separately built native
  Android or iOS application.
- A free plan has usage limits that can change. “Free to start” does not mean
  unlimited or guaranteed free as usage grows.

## The technology, using everyday comparisons

| Technology | What it does in JDOK | Everyday comparison | Why it is used |
|---|---|---|---|
| React | Builds the interactive screens from reusable interface pieces. | The screen designer that redraws only the parts that changed. | Makes the chat screen, forms, and message list interactive. |
| TypeScript | Adds data type checks to JavaScript code. | Labels on boxes that help catch putting the wrong thing in the wrong box. | Finds many mistakes while building, before users encounter them. |
| Vite | Runs the local development website and packages the finished frontend. | The workshop and packing machine for the browser app. | Fast local development and a production build in `dist/`. |
| Firebase Authentication | Creates accounts and signs users in. | The identity desk that issues a proof-of-sign-in token. | JDOK does not need to build password storage itself. |
| Cloud Firestore | Stores chat records and message records, and streams changes to browsers. | A shared, cloud-hosted filing cabinet with a live update bell. | Stores structured records and supports real-time listeners. |
| Firestore Security Rules | Decide which signed-in browser users can read or write documents. | The access policy on the filing cabinet. | Prevents a browser from reading another person's conversations. |
| Cloudflare Worker | Runs JDOK's small server-side API. | A trusted staff member who checks a badge before accessing restricted services. | Keeps privileged service credentials out of the browser and works with the Firebase Spark setup. |
| Google Drive API | Stores and retrieves the actual uploaded file contents. | The locked storage room for large items. | Uses the configured central Drive account and folder rather than Firebase Storage. |
| Firebase Hosting | Serves the built website files to visitors. | The public front door for the app. | Hosts the static frontend at the Firebase web address. |
| PWA tooling / Workbox | Produces the web-app manifest and service worker during the build. | The packaging that lets a website be installed and can cache app assets. | Provides an installable app-like experience without a separate app store build. |
| Lucide React | Supplies the interface icons. | A consistent set of small illustrations. | Keeps buttons and interface symbols visually consistent. |
| CSS custom properties | Hold shared colors used by interface components. | A central paint palette the whole app can switch at once. | Lets users change between Light, Dark, Warm, and Blue themes. |

### Why the Worker is used instead of putting everything in the browser

The browser is under the user's control. Anything built into browser code can
be inspected, so it must never contain a private Google refresh token or a
Firebase service-account private key.

The Worker receives a request from the browser, verifies the Firebase sign-in,
checks the user's conversation membership, and only then uses its server-side
credentials to contact Firestore or Drive. This is the secure boundary
between a user's browser and JDOK's shared Drive account.

## Architecture at a glance

```text
Person using browser or installed PWA
                 |
                 v
        JDOK React/TypeScript app
          |                 |
          |                 +---- Firebase Authentication
          |                        account + sign-in token
          |
          +---- Firestore SDK --------------------> Cloud Firestore
          |       live chat/message reads           chat and message records
          |       permitted message writes
          |
          +---- HTTPS API request ----------------> Cloudflare Worker
                  Firebase ID token                 |
                                                     +--> verifies user with
                                                     |    Firebase Identity Toolkit
                                                     |
                                                     +--> Firestore REST API
                                                     |    using service account
                                                     |
                                                     +--> Google Drive API
                                                          using Drive OAuth

Firebase Hosting serves the built frontend files from the dist/ folder.
```

The browser calls Firestore directly for permitted live chat reads and text
message writes. For privileged tasks such as creating a chat or accessing
Drive, it calls the Worker. The Worker does not render the user interface.

## Follow the files from the first page load

### 1. `index.html` - browser entry point

The browser opens `index.html`. It contains the page title, theme settings,
icon reference, and an empty element named `root`. It then loads
`src/main.tsx`.

### 2. `src/main.tsx` - start React

`src/main.tsx` finds the `root` element and mounts the React application into
it. It wraps the app in React `StrictMode` during development and imports the
global stylesheet `src/index.css`.

### 3. `src/App.tsx` - screens and user actions

This is the main interface and application coordinator. It:

- Displays account creation and sign-in forms.
- Watches Firebase Authentication for sign-in and sign-out changes.
- Displays the conversation list, active conversation, messages, and
  attachment controls.
- Opens account/privacy information and conversation details from their
  respective toolbar buttons.
- Provides separate photo, video, and document pickers in the conversation
  composer. Voice/video call controls explain that calls are not implemented
  yet; they do not initiate a call.
- Calls helper functions in `src/lib/chat.ts` when a user creates a
  conversation, sends a message, uploads a file, or downloads an attachment.
- Shows errors returned by Firebase or the Worker.
- Provides a theme picker and saves the selected theme in browser storage.

The screen's visual styles are primarily in `src/App.css`; shared page styles
are in `src/index.css`. `src/theme.css` defines the color tokens and theme
overrides for Light, Dark, Warm, and Blue modes.

### 4. `src/lib/firebase.ts` - connect the browser to Firebase

This file reads the browser-safe Firebase settings from environment variables
whose names start with `VITE_`. It initializes the Firebase app, Authentication,
and Firestore SDKs. It also optionally points those SDKs at local emulators
when `VITE_USE_FIREBASE_EMULATORS=true`.

`requireFirebase()` is a guard: if the required settings are missing, it stops
the operation with a clear configuration error rather than pretending Firebase
is available.

### 5. `src/lib/chat.ts` - chat and file data operations

This module contains the reusable data functions and TypeScript descriptions
of a `Chat`, `ChatMessage`, and `ChatFile`. It:

- Subscribes to the current user's conversations and a selected conversation's
  messages using Firestore live listeners.
- Sends text and file-message records to Firestore.
- Calls the Worker API for chat/group management, chat creation, file upload,
  file download, and file deletion.
- Gets a Firebase ID token from the signed-in user and sends it as a Bearer
  token when calling protected Worker routes.

### 6. `worker/src/index.ts` - server-side API

This is the Cloudflare Worker entry point and the server-side API implementation.
It checks CORS origins, routes requests, verifies sign-in tokens, checks chat
membership, calls Firestore's REST API, and calls Google Drive's API.

The request paths currently handled are:

| HTTP request | Purpose |
|---|---|
| `PATCH /profile` | Update the signed-in user's display name and About details. |
| `POST /profile/photo` | Replace the signed-in user's profile photo in the shared Drive. |
| `GET /profile/photo?uid=...&photoFileId=...` | Authenticated download of a JDOK profile photo. |
| `DELETE /profile/photo` | Remove the signed-in user's profile photo. |
| `POST /chats` | Look up invitees and create a conversation. |
| `PATCH /chats/{chatId}` | Let a group creator/admin update the name and details. |
| `POST /chats/{chatId}/photo` | Let a group creator/admin replace the group photo. |
| `GET /chats/{chatId}/photo?photoFileId=...` | Authenticated download of the group's photo. |
| `DELETE /chats/{chatId}/photo` | Let a group creator/admin remove the group photo. |
| `POST /chats/{chatId}/members` | Let a group creator/admin add existing JDOK accounts. |
| `PATCH /chats/{chatId}/members/{uid}` | Let the creator promote or demote an admin. |
| `DELETE /chats/{chatId}/members/{uid}` | Let an admin remove a regular member, or any member leave. |
| `POST /chats/{chatId}/creator` | Let the current creator transfer group ownership. |
| `DELETE /chats/{chatId}` | Let the group creator close the group for everyone. |
| `POST /media/upload?chatId=...` | Check access and upload a file to Drive, then save its metadata. |
| `GET /media/download?chatId=...&fileId=...` | Check access and stream a file back from Drive. |
| `DELETE /media/delete?chatId=...&fileId=...` | Check access and remove a file and its metadata. |
| `OPTIONS` | Answer the browser's CORS preflight check. |

Group role checks happen in the Worker, not only in the user interface. The
creator can transfer ownership and manage admins. Admins can update the group
name/details/photo and add or remove regular members; only the creator can
remove admins or delete the group for everyone. When ownership is transferred,
the previous creator becomes an admin. If the creator leaves, an existing admin
becomes creator when possible. All members can view details, leave, and delete
their own messages or edit their own text messages. Group deletion hides the
chat from all members but does not purge messages or existing Drive attachments.
`@mentions` are stored as member IDs and shown in the chat; they do not send push
notifications when a person is offline.

Users can edit their display name, About text, and profile photo from the
account card. Group admins can edit the group name, details, and group photo
from the group details panel. Photos are limited to JPEG, PNG, or WebP up to
3 MB and are stored in the central Drive folder. The Worker checks permissions
and streams them only to signed-in users; image IDs alone do not make a Drive
file public.

Important Worker helpers include:

- `getCorsHeaders`: allows requests only from configured website origins.
- `authenticate`: sends the browser's Firebase ID token to Google's
  Identity Toolkit and obtains the verified user ID.
- `getFirebaseAccessToken`: uses the service-account credential to obtain a
  Google access token for Firestore REST calls.
- `firestoreRequest`: creates Firestore REST requests at the configured
  Firebase project's database.
- `requireChatMember`: reads a conversation and refuses requests from
  non-members.
- `getDriveAccessToken`: exchanges the OAuth refresh token for a short-lived
  Drive access token.
- `uploadFile`, `downloadFile`, and `deleteFile`: implement the file lifecycle.

The service-account JSON, Drive OAuth client secret, and Drive refresh token
are private credentials. They belong in Cloudflare's secret storage or
ignored local development settings, never in the frontend or this guide.

## Data stored by JDOK

Firestore records are structured pieces of information, not folders of files.
The current data layout is:

| Firestore path | What it represents | Example contents (conceptually) |
|---|---|---|
| `users/{uid}` | A JDOK account profile. | User ID, display name, email, creation time. |
| `chats/{chatId}` | A conversation and its participant list. | Title, creator, member user IDs, most recent message preview and time. |
| `chats/{chatId}/messages/{messageId}` | One text or file message. | Sender, type, text or Drive file ID and display metadata, creation time. |
| `chats/{chatId}/files/{fileId}` | Private metadata for one Drive file. | File name, type, size, uploader, Drive file ID. |

`{uid}`, `{chatId}`, and `{messageId}` are placeholders for generated IDs; they
are not literal path names.

The actual file bytes live in the configured Drive folder. The chat message
contains a reference to that file and enough metadata to display it. This
separation keeps large file contents out of the chat records.

## End-to-end user workflows

### A. Create an account or sign in

1. The person enters an email and password in the form in `src/App.tsx`.
2. The app calls Firebase Authentication through the Firebase SDK.
3. When creating an account, JDOK sets a display name and writes a profile at
   `users/{uid}` in Firestore.
4. Firebase reports the signed-in user to the app through
   `onAuthStateChanged`.
5. The app uses that user's unique Firebase ID (`uid`) to load only their
   conversations.

The password is handled by Firebase Authentication, not written into the
JDOK `users` document.

### B. Open the conversation list and messages

1. `App.tsx` receives the signed-in user's `uid`.
2. `subscribeToChats()` in `src/lib/chat.ts` queries conversations whose
   `memberUids` contains that ID, sorted by most recently updated.
3. Firestore Security Rules require the user to be signed in and a member of
   each conversation being read.
4. When a conversation is selected, `subscribeToMessages()` watches its
   `messages` subcollection in chronological order.
5. Firestore sends updates to the open app when new matching records arrive.
   The person does not need to reload the page to see new messages.

The index in `firestore.indexes.json` supports the membership-plus-sort
conversation query. Firebase Hosting configuration and Firestore configuration
are in `firebase.json`.

### C. Create a conversation and invite people

1. The new-conversation dialog loads existing profiles with
   `listAvailableUsers()` from `src/lib/chat.ts`.
2. The signed-in person searches the directory by display name or email and
   selects one or more accounts. The creator is not offered as an invitee.
3. The person enters a conversation name and submits. `startChat()` passes the
   selected email addresses to `createChat()` in `src/lib/chat.ts`.
4. The browser asks Firebase Authentication for a current ID token and sends
   the title, selected email list, and token to `POST /chats`.
5. `worker/src/index.ts` checks that the website origin is allowed and verifies
   the token with Firebase Identity Toolkit. It gets the verified user's ID.
6. The Worker validates the title and invite list, normalizes email casing,
   removes duplicates, enforces the participant limit, and confirms the
   invitees already have JDOK accounts.
7. The Worker creates a `chats/{chatId}` record containing the creator, member
   IDs, title, and timestamps.
8. The browser's live conversation-list subscription receives the new record.
   The app selects and opens the new conversation.

Chat creation goes through the Worker because normal browser rules do not allow
the browser to create arbitrary conversations. The server verifies the
invitation list and writes the initial membership record.

### D. Send a text message

1. The person writes text and presses Send.
2. `sendMessage()` in `App.tsx` calls `sendTextMessage()` in
   `src/lib/chat.ts`.
3. `sendTextMessage()` creates a message record and updates the conversation's
   recent-message preview and timestamps in one Firestore batch.
4. Firestore Security Rules check that the user is a conversation member and
   that the sender ID is their own ID. They also limit message length and
   accepted fields.
5. Other members' message listeners receive the new record and render it.

The text message does not need to pass through the Worker. Firestore rules
protect this direct browser write.

### D.1 Manage a group and ping members

1. Select the member count or details button in the chat header to open the
   member list.
2. The group creator can rename the group, search the existing JDOK user list,
   add members, or remove a member. These changes go through the Worker, which
   checks the caller's Firebase token and creator role before updating Firestore.
3. Any member can leave. The Worker removes that user's ID from the membership
   list. If the creator leaves, the next remaining member becomes creator.
4. The creator can delete the group for everyone after confirming. This closes
   access to the chat but does not delete already uploaded Drive files.
5. To ping someone in the conversation, press `@`, choose a member, and send
   the message. Firestore rules ensure mentioned IDs belong to that chat.
   Mentions show a "You were pinged" marker for the intended recipient while
   viewing the conversation; this beta does not send push notifications.

Users may delete only their own message. For an attachment message, the record
is removed first and the Worker then removes its Drive file and metadata. If
Drive cleanup fails, the app reports the error because the file may need
separate cleanup.

Users may edit only their own text messages. An edit is marked in the chat and
updates the conversation preview when the edited message is the latest one.
If a conversation action reports that the API route is missing, deploy the
latest Worker with the `Deploy JDOK` GitHub Actions workflow before retrying;
the browser and Worker must use matching versions.

### E. Upload and share a file

1. The person selects a file in the attachment control in `App.tsx`.
2. The browser checks the allowed type and the 20 MB maximum before sending.
   The Worker independently checks the type and size; browser checks alone
   cannot be trusted for security.
3. `uploadFile()` in `src/lib/chat.ts` sends the file bytes to
   `POST /media/upload`, with the conversation ID, file name, content type,
   and Firebase ID token.
4. The Worker verifies the sign-in and checks that the user belongs to the
   conversation.
5. The Worker obtains a short-lived Drive token from the stored OAuth refresh
   token and streams the file into the configured central Drive folder.
6. After Drive returns a file ID, the Worker writes private file metadata to
   `chats/{chatId}/files/{fileId}` in Firestore.
7. The Worker returns the file ID and metadata to the browser.
8. The browser calls `sendFileMessage()` to create a file-type message record
   in `chats/{chatId}/messages`.
9. Other members' message listeners show the shared file.
10. If the Drive upload succeeded but writing the chat message failed, the
    app tries to delete the just-uploaded file to avoid leaving an unreferenced
    file behind. If cleanup also fails, it reports both failures.

Currently accepted types are JPEG, PNG, WebP, GIF, MP4, WebM, PDF, TXT, DOCX,
and XLSX. The per-file limit is 20 MB. This is not a total storage quota or an
abuse-prevention limit. Files use the central Drive account's storage quota.

### F. Download or preview a file

1. A member clicks Download, or an image/video message asks for a preview.
2. `downloadFile()` in `src/lib/chat.ts` sends the conversation ID, file ID,
   and current Firebase ID token to the Worker.
3. The Worker verifies the user, checks conversation membership, and reads
   file metadata from Firestore.
4. The Worker downloads the bytes from Drive using its server-side Drive token.
   It does not expose a public Drive link.
5. The browser receives the file bytes. For an image or video preview,
   `AttachmentPreview` creates a temporary browser object URL. For a download,
   the app triggers a browser download using the original filename.

Only the Worker has the credentials needed to fetch the private Drive file.
Knowing a file ID alone is not intended to grant access.

### G. Delete a file

The Worker has a `DELETE /media/delete` route. It checks membership and only
allows the uploader or conversation creator to delete the file. It deletes the
Drive content and then its Firestore metadata. The current interface does not
show a normal file-deletion control, so this API capability should not be
mistaken for a visible user feature.

## Security and privacy boundaries

- **Browser-safe settings:** Firebase web app settings are required by the
  browser. They identify the project; they are not substitutes for access
  control. Access is enforced by Firebase Authentication and Firestore rules.
- **Firebase ID token:** proves which Firebase user is making a Worker request.
  It is sent in an Authorization Bearer header and should not be logged or
  shared.
- **Firestore Security Rules:** protect direct browser reads and writes.
  `firestore.rules` restricts chat and message access to signed-in members.
  To support the user picker, signed-in accounts can list the basic user
  profiles (display name and email); do not add sensitive profile fields to
  this collection without revisiting that access policy.
- **Worker credentials:** the service-account JSON grants server-side
  Firestore access. Drive OAuth secrets grant access to the configured Drive
  owner. These are privileged and must remain secret.
- **Worker checks:** because server credentials use Google IAM, the Worker
  must enforce its own user and membership checks before using them.
- **CORS:** limits which browser origins may call the Worker. CORS is not a
  replacement for authentication or membership checks.
- **E2EE:** is not present. Do not describe JDOK as end-to-end encrypted or
  suitable for confidential conversations.
- **Backups and retention:** this implementation does not by itself provide a
  full backup, deletion/retention policy, abuse system, or production incident
  response. Plan these before inviting a large or public audience.

## Important configuration and deployment files

| File | Purpose |
|---|---|
| `package.json` / `package-lock.json` | Frontend dependencies and commands. |
| `worker/package.json` | Worker dependencies and Worker build/deploy commands. |
| `.env.example` | Names of browser build settings. Copy to ignored `.env.local` for local development; never put private server credentials here. |
| `worker/.dev.vars.example` | Names and placeholders for local Worker settings. Use a private ignored `worker/.dev.vars` for local values. |
| `worker/wrangler.jsonc` | Worker name, entry point, public runtime variables, and observability setting. Secret values are configured separately in Cloudflare. |
| `firebase.json` | Firebase Hosting output directory, security headers, Firestore rules/index paths, and local emulator ports. |
| `.firebaserc.example` | Template for selecting a Firebase project with Firebase CLI. |
| `firestore.rules` | Browser data-access rules. |
| `firestore.indexes.json` | Required Firestore query indexes. |
| `vite.config.ts` | React build plugin and PWA manifest/service-worker build settings. |
| `.github/workflows/ci.yml` | Automated frontend and Worker checks on supported GitHub events. |
| `.github/workflows/deploy.yml` | Manually triggered deployment workflow, if its GitHub variables and secrets are configured. |

Never put passwords, a service-account private key, Drive OAuth client secret,
or Drive refresh token in a committed file, frontend variable, screenshot, or
chat message. Values beginning `VITE_` are included in browser-built code and
must be treated as public.

## Local development and deployment

From the project root in PowerShell, install dependencies and run the
frontend:

```powershell
npm.cmd ci
npm.cmd run dev
```

In another PowerShell terminal, run the Worker locally:

```powershell
Set-Location worker
npm.cmd ci
npx.cmd wrangler dev
```

Use `.env.local` for browser settings and `worker/.dev.vars` for local Worker
settings. Use a dedicated test Firebase project for API integration tests; do
not use production credentials or a production Drive folder for tests.

To build the frontend and check the Worker types:

```powershell
# From the project root
npm.cmd run build

# From the worker folder
npm.cmd run build
```

To deploy, Firebase Hosting serves the Vite output in `dist/`, while Wrangler
deploys the Worker separately:

```powershell
# From the project root; deploy hosting and Firestore configuration
firebase deploy --only hosting,firestore:rules,firestore:indexes

# From the worker folder
npx.cmd wrangler deploy
```

Always check Wrangler's configuration-difference warnings before deployment.
Deploying a local config can replace variables previously configured only in
the Cloudflare dashboard. Keep non-secret Worker variables in the agreed
Wrangler configuration, and manage secret values through Cloudflare's secret
storage.

## Where to start when changing something

| Desired change | Start here | Also review |
|---|---|---|
| Change layout, button labels, or screen behavior | `src/App.tsx` | `src/App.css` |
| Change theme colors or add a theme | `src/theme.css` | `src/App.tsx` |
| Change global font, page background, or shared styles | `src/index.css` | `index.html` |
| Change how a conversation or message is queried or written | `src/lib/chat.ts` | `firestore.rules`, `firestore.indexes.json` |
| Change group membership, creator checks, or group deletion | `worker/src/index.ts` | `src/lib/chat.ts`, `firestore.rules` |
| Change Firebase initialization or emulator connection | `src/lib/firebase.ts` | `.env.example`, `firebase.json` |
| Change chat creation or server-side authorization | `worker/src/index.ts` | `worker/wrangler.jsonc`, Firestore IAM/rules |
| Change accepted file types or maximum size | `src/App.tsx` and `worker/src/index.ts` | Firestore message constraints in `firestore.rules` |
| Change Firebase Hosting headers or output folder | `firebase.json` | `vite.config.ts` |
| Change PWA name, icon, or install behavior | `vite.config.ts` | `public/jdok-icon.svg`, `index.html` |

When changing a security-sensitive rule, update and test both sides where
appropriate: the browser's early validation helps the user, but the Worker or
Firestore rule must still enforce the limit.

## Plain-language glossary

- **API:** A defined way for two programs to ask each other to do work.
- **Authentication:** Checking who a person is.
- **Authorization:** Checking what that signed-in person is allowed to do.
- **Bearer token / ID token:** A temporary proof attached to a request to show
  who is making it.
- **CORS:** A browser rule about which websites may make requests to another
  web service.
- **CRUD:** Create, Read, Update, Delete - common operations on stored data.
- **Document/database:** A structured record, such as a chat title or message.
- **Environment variable:** A setting supplied to an app when it builds or
  runs.
- **Firestore listener:** A subscription that tells the app when matching
  cloud data changes.
- **Metadata:** Details about a file, such as its name and size, not the file
  contents themselves.
- **PWA:** A website that can be installed and launched in an app-like window.
- **REST API:** A common style for making web requests to read or change data.
- **Service account:** A non-human Google identity used by the Worker to access
  Google services.
- **Subcollection:** A group of records nested under a parent record, such as
  messages inside a chat.
- **E2EE:** End-to-end encryption, where only the communicating participants
  hold the keys to read message content. JDOK does not currently provide it.

## KT and reverse-KT checklist

At the end of a KT, the receiving person should be able to explain, without
reading code:

1. What the browser app does, and what Firebase Authentication does.
2. Why chat messages are in Firestore but file bytes are in Drive.
3. Why some actions go directly from the browser to Firestore while chat
   creation and file operations go through the Worker.
4. How the Worker knows the user and checks that they belong to the chat.
5. Where private credentials live and why they must never be in `VITE_`
   variables or committed source files.
6. Which files to inspect for a UI change, a chat-data change, a file change,
   and a deployment change.
7. What the current product does not support: calls and E2EE.

Suggested reverse-KT questions:

- A user presses Send. Which frontend function runs, where is the message
  stored, and how does another user's screen update?
- A user uploads an image. Which system stores the image bytes, which system
  stores the file description, and what does the Worker verify first?
- A new chat fails during invite lookup. Which request path and Worker logs
  would you inspect before changing Firestore rules?
- Why is it unsafe to put the Drive refresh token in `src/lib/firebase.ts`?
- If the app should support audio calls, what major missing components would
  need to be designed and tested?
- How would you change the file-size limit without allowing the browser to
  bypass it?

If the receiving person can answer those questions and locate the relevant
files in the tables above, they have the core JDOK architecture and workflow.
