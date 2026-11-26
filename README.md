# Invoice Maker

A single-user invoice and payment receipt app built with Vue 3, TypeScript,
and Vite, which also ships as a Tauri 2 desktop/mobile app.
No login, backend, cloud sync, analytics, or automatic payment detection.
Document data stays on your device; PDF generation uses bundled libraries and
fonts, not a remote service.

## Start the app

```sh
npm install
npm run dev
```

Open **http://127.0.0.1:5174** in a modern browser. Serve the app over HTTPS or
localhost, rather than opening its files directly.

Stop the development server with Ctrl+C. `npm run preview` serves a production
build on the same local URL after `npm run build`. The port is fixed so an
occupied port produces an explicit error rather than opening a different
browser-storage origin.

For deployment, run `npm run build` and serve the generated `dist` directory on
an HTTPS static host. Keep the same origin (scheme, hostname, and port) to retain
access to your browser's existing records. Changing the origin or browser
profile requires exporting and restoring a backup.

## Desktop and mobile (Tauri 2)

The same frontend runs inside a Tauri 2 shell. Inside Tauri, records are stored
in a **SQLite database** in the per-user app data directory (via Rust commands
in [src-tauri/src/storage.rs](src-tauri/src/storage.rs)) instead of IndexedDB,
and PDF/backup exports use native save dialogs. On first launch, an empty
database automatically imports any records the embedded webview previously
stored in IndexedDB. The plain browser build keeps using IndexedDB; both
backends implement the same `DocumentStorage` interface and share all
validation logic.

```sh
npm run tauri dev     # desktop window against the Vite dev server
npm run tauri build   # release executable + MSI/NSIS installers
```

Requires a Rust toolchain (stable MSVC on Windows) and the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). Rust storage
tests run with `cargo test` inside `src-tauri`.

### Android

Requires JDK 17, the Android SDK with platform-tools/platform/build-tools/NDK,
the `JAVA_HOME`, `ANDROID_HOME`, and `NDK_HOME` environment variables, and the
Android Rust targets
(`rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android`).

```sh
npm run tauri android init                           # once; regenerates gen/android
npm run tauri android build -- --debug --apk --target aarch64
```

On Windows, `tauri android build` creates symbolic links and therefore needs
**Developer Mode** enabled (Settings → System → For developers). Without it,
build the Rust library first, copy it, and let Gradle skip the Rust task:

```powershell
# after the tauri build fails at the symlink step, the .so is already compiled
Copy-Item src-tauri\target\aarch64-linux-android\debug\libapp_lib.so `
  src-tauri\gen\android\app\src\main\jniLibs\arm64-v8a\
cd src-tauri\gen\android
.\gradlew.bat assembleArm64Debug -x rustBuildArm64Debug
```

iOS requires macOS and is not set up yet. Release APK/AAB signing is not
configured; debug builds use the Android debug keystore.

### Transfer data from the original Astro app

In the original app, open **Backup & restore** and **Download JSON backup**.
In this Vue app, upload that file through **Backup & restore**, then choose
**Merge** or **Replace all records**. The version-1 JSON format is unchanged:
invoices, receipts, historical snapshots, defaults, and logos transfer together.
Both apps can import each other's backups.

The original project is independent and unchanged. A different localhost port
is a different origin, so this app cannot automatically read the original app's
IndexedDB records. Keep the original export until you have verified the import.

### Vue structure

[App.vue](src/App.vue) owns reactive drafts, saved records, dialogs, and async
workflows. [InvoiceEditor.vue](src/components/InvoiceEditor.vue) uses `v-model`
and `defineModel` for two-way form binding; computed state drives totals, dirty
status, search results, balances, and [InvoicePreview.vue](src/components/InvoicePreview.vue).
[AppDialog.vue](src/components/AppDialog.vue) binds dialog visibility to Vue
state while retaining native focus trapping and Escape handling.

The framework-independent modules in [src/lib](src/lib) retain the original
calculation, transactional storage, logo, and PDF behavior. Saved records use
shallow reactive containers; editable models are copied to plain snapshots at
IndexedDB boundaries so Vue proxies are never persisted.

## Invoices and receipts

1. Enter an invoice number, dates, multiline From/Bill to details, and line
   items. Add a subtotal tax percentage, optional payment method, and memo.
2. **Save invoice** explicitly. Unsaved changes are marked, and PDF export and
   payment recording are disabled until the invoice is saved.
3. **Download PDF** creates a selectable-text, CAD, US Letter document. Long
   content wraps and paginates; table headings repeat on subsequent pages.
4. For a saved invoice, manually enter a receipt number, payment date, positive
   amount received, and payment method, then **Record payment**. Download its
   PDF from the receipt history.

Invoice numbers and receipt numbers are manually entered, trimmed, and unique
within each type (case-sensitive). Internal immutable IDs associate receipts
with invoices, so changing a displayed invoice number does not break that link.

Partial payments and multiple receipts are supported. Current balance is the
latest invoice total minus its saved payments; overpayment is shown as credit.
Editing an invoice can change the current balance, but **never changes existing
receipt snapshots**. Receipt PDFs preserve the invoice details and payment-time
balance recorded when that payment was saved.

Receipts cannot be edited. Correct a mistake through confirmed deletion and
creation of a new receipt. Deletion does not invalidate previously downloaded
PDFs. Invoices cannot be deleted while linked receipts exist. This is a simple
document tool, not a tamper-proof accounting ledger or a tax-compliance system.

**Business defaults** remembers From details, a default tax rate, multiline
payment instructions, a memo, and an optional business logo for new invoices.
Existing invoices and receipt snapshots are not rewritten when defaults change.

Upload a PNG or JPEG logo (up to 2 MB) in Business defaults, then **Save defaults**.
The app preserves its aspect ratio, resizes it to at most 1024 pixels per side,
and stores it locally as PNG (up to 512 KB). The logo appears at the top right, opposite the title,
in the invoice preview and invoice/receipt PDFs. **Remove logo** followed by
**Save defaults** removes it from future invoices, not existing documents.
Logos are included in JSON backups and immutable receipt snapshots. Older
backups without branding or the new defaults fields remain supported.

Both invoice payment instructions and receipt payment details are multiline.
Receipt payment details are still entered manually, not inferred from business
defaults.

### Calculation rules

- CAD only, stored as integer cents after decimal-safe calculation.
- Positive fractional quantities and nonnegative unit prices support up to six
  decimal places. Each line extension is rounded half up to cents.
- Rounded line totals are summed. One subtotal tax rate (0–100%) is applied and
  rounded half up to cents, then added to the subtotal.
- Payments require at most two decimal places and must be at least one cent.
- Up to 500 line items; text fields are limited to 10,000 characters.
  Monetary totals and total payments are bounded to CAD 1,000,000,000.
- Dates are calendar dates without timezone conversion. Due date cannot precede
  invoice date.

## Local storage and backups

IndexedDB saves transactionally and survives normal reloads/browser restarts.
It is **not a guaranteed permanent archive**. Clearing site data, losing the
browser profile/device, private browsing, or browser eviction can remove data.
There is no automatic cross-device sync or app-level encryption/access control.

**Protect local storage** requests persistent storage where supported. The app
shows whether the browser granted it; permission may be denied. Even persistent
storage does not replace backups.

Use **Backup & restore → Download JSON backup** regularly. Backups preserve
editable invoices, immutable receipt snapshots, IDs, links, and business
defaults. PDFs alone cannot restore editable records. JSON backups contain
readable document data: store them securely outside the browser.

Upload a version-1 backup (maximum 25 MB). All records, dates, amounts, numbers,
snapshot totals, and invoice links are validated before any writes.

- **Merge:** add new records and skip identical ones. Any conflicting ID,
  displayed number, or saved defaults blocks the entire merge; nothing changes.
- **Replace all records:** request a pre-restore JSON backup download, confirm
  that you have saved it, then confirm replacement. Replacement is atomic and
  rejects concurrent changes made after the pre-restore snapshot.

Save errors retain your draft. Stale invoice writes are rejected; reselect the
invoice from the list to reload its saved version (confirming any discarded
edits). Other open tabs do not automatically update their displayed records.

## PDF font

Lato Regular and Bold are bundled in `public/fonts` under the
[SIL Open Font License](public/fonts/OFL.txt), sourced from
[Google Fonts](https://github.com/google/fonts/tree/main/ofl/lato).
They support common accented Canadian names and addresses. The exporter checks
glyph coverage and reports unsupported characters, such as emoji, rather than
silently rendering missing text. No third-party runtime font request is made.

## Validation

```sh
npm test
npm run check
npm run build
npm audit --audit-level=high
```

For isolated browser tests, start `npm run dev` (or `npm run preview` after
building) in another terminal, then run:

```sh
npm run test:e2e
```

These tests use an installed Microsoft Edge browser and isolated profiles.
`TEST_BASE_URL` overrides the server URL; `TEST_BROWSER_CHANNEL` can select
another installed Playwright browser channel, such as `chrome`. Tests cover
actual PDF file downloads and parsed content, local persistence, partial
payments/credit, receipt snapshots/corrections, atomic backup workflows, and
responsive layout. Stop the development server when finished.
They also cover Vue-bound row removal and live totals, reverted draft edits,
failed-save draft retention, native dialog reopening after Escape, and importing
original version-1 backups with legacy defaults.

Unit tests additionally inspect multipage Letter PDFs, accented selectable
text, cent rounding, invalid data, uniqueness, stale writes, and transaction
failures.

## First-version boundaries

One PDF layout; no discounts, standalone receipts, cloud storage, login,
or payment integration. An offline-reopening service worker/installable PWA and
hosting setup are not included.
