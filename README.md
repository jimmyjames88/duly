# Duly

Duly uses the supplied logo in the app header and its mascot for the favicon
and platform icons. With a local Tauri shell, regenerate its icons with
`npx tauri icon public/duly-icon.png`.
The existing application identifier and storage names are retained so updates
continue to access saved invoices. Business logos on documents are independent
of Duly's app branding.

A single-user invoice and payment receipt app built with Vue 3, TypeScript,
and Vite, which also ships as a Tauri 2 desktop/mobile app.
No login, backend, cloud sync, analytics, or automatic payment detection.
Document data stays on your device. Invoices and receipts print from the same
HTML used in the preview; the print dialog can save a PDF where supported.

## Start the app

```sh
npm install
npm run dev
```

Open **http://127.0.0.1:5174** in a browser that supports Tailwind CSS v4:
Chrome/Chromium 111+, Safari 16.4+, or Firefox 128+. Serve the app over HTTPS
or localhost, rather than opening its files directly.

Stop the development server with Ctrl+C. `npm run preview` serves a production
build on the same local URL after `npm run build`. The port is fixed so an
occupied port produces an explicit error rather than opening a different
browser-storage origin.

For deployment, run `npm run build` and serve the generated `dist` directory on
an HTTPS static host. Keep the same origin (scheme, hostname, and port) to retain
access to your browser's existing records. Changing the origin or browser
profile requires exporting and restoring a backup.

On opening the browser app, acknowledge the storage warning before using Duly.
The acknowledgment is remembered in that browser for 24 hours. Download regular
JSON backups from **Backup & restore**; browser storage is not a permanent archive.

## Desktop and mobile (Tauri 2)

The native `src-tauri` directory is local-only and is not included in new
clones. Restore a copy of the Duly Tauri shell before running native builds
or Rust tests. Browser development and builds do not need it.

The same frontend runs inside a Tauri 2 shell. Inside Tauri, records are stored
in a **SQLite database** in the per-user app data directory instead of IndexedDB,
and JSON backups use a native save dialog. Printing and PDF destinations depend
on the platform's webview and print dialog. On first launch, an empty
database automatically imports any records the embedded webview previously
stored in IndexedDB. The plain browser build keeps using IndexedDB; both
backends implement the same `DocumentStorage` interface and share all
validation logic.

```sh
npm run tauri dev                       # desktop window against the Vite dev server
npm run tauri build -- --bundles nsis    # Windows NSIS setup executable only
```

Requires a Rust toolchain (stable MSVC on Windows) and the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). The Windows
app needs an up-to-date Microsoft Edge WebView2 Runtime (Chromium 111 or newer
for Tailwind v4). Find the setup executable under `src-tauri/target/release/bundle/nsis`.
Rust storage tests run with `cargo test` inside `src-tauri`.

### Android

Android packaging and device verification are on hold. The following notes
are retained for future use.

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
The Android app's WebView cannot open a print dialog from the preview. To
print Android app records, export a JSON backup and import it into Duly in a
browser that supports printing.

### Transfer data from the original Astro app

In the original app, open **Backup & restore** and **Download JSON backup**.
In this Vue app, upload that file through **Backup & restore**, then choose
**Merge** or **Replace all records**. Version-1 backups from the original app
still import, including invoices, receipts, historical snapshots, defaults, and
logos. Backups containing expense rows require a version of Duly that supports
expenses.

The original project is independent and unchanged. A different localhost port
is a different origin, so this app cannot automatically read the original app's
IndexedDB records. Keep the original export until you have verified the import.

### Vue structure

[App.vue](src/App.vue) owns reactive drafts, saved records, dialogs, and async
workflows. [InvoiceEditor.vue](src/components/InvoiceEditor.vue) uses `v-model`
and `defineModel` for two-way form binding; computed state drives totals, dirty
status, search results, balances, and [DocumentPreview.vue](src/components/DocumentPreview.vue),
which renders both the live preview and the printable document.
[AppDialog.vue](src/components/AppDialog.vue) binds dialog visibility to Vue
state while retaining native focus trapping and Escape handling.

Tailwind CSS v4 compiles through the Vite plugin. Keep shared tokens and the
US Letter `@page` setup in [app.css](src/styles/app.css); put screen and print
utilities in Vue templates. Reuse [UiButton.vue](src/components/UiButton.vue),
[UiTextField.vue](src/components/UiTextField.vue), and
[UiTextarea.vue](src/components/UiTextarea.vue) for native-backed controls.
[PanelHeading.vue](src/components/PanelHeading.vue) and
[DocumentTotals.vue](src/components/DocumentTotals.vue) share repeated
presentation without taking over application state.

The framework-independent modules in [src/lib](src/lib) retain the original
calculation, transactional storage, and logo behavior. Saved records use
shallow reactive containers; editable models are copied to plain snapshots at
IndexedDB boundaries so Vue proxies are never persisted.

## Invoices and receipts

1. Enter an invoice number, dates, multiline From/Bill to details, and line
   items as needed. You can save an invoice with no items or expenses; its
   total is $0.00 until you add charges. Use **Add expense** to enter a description, subtotal, and the actual
   expense tax (enter `0` if none); the row total is calculated for you. The
   invoice tax rate applies only to regular items. Unit prices and expense
   amounts display as CAD when you leave the field and in previews and printouts.
   Unit prices retain any fractional-cent precision you enter. Add optional
   payment instructions and a memo.
2. **Save invoice** explicitly. Unsaved changes are marked, and printing and
   payment recording are disabled until the invoice is saved.
3. **Print invoice** opens the print dialog for the US Letter document. Choose
   **Save as PDF** (or your platform's PDF printer) for a digital copy. Turn off
   browser headers and footers in the dialog if you don't want them. Long
   content paginates with repeating table headings.
4. For a saved invoice, manually enter a receipt number, payment date, positive
   amount received, and payment method, then **Record payment**. Select
   **View receipt** in the receipt history, then **Print receipt**.
5. To request the unpaid portion, select **View current balance** beside
   **Print invoice**, then **Print / Save PDF**. This copy keeps the saved
   invoice number and due date and lists each recorded payment, the total paid,
   and what remains due. It shows **Paid in full** or **Credit balance** when
   nothing is owed. No new invoice is created. **Back to invoice** returns to
   the standard invoice without payment history.

Invoice numbers and receipt numbers are manually entered, trimmed, and unique
within each type (case-sensitive). Internal immutable IDs associate receipts
with invoices, so changing a displayed invoice number does not break that link.

Partial payments and multiple receipts are supported. Current balance is the
latest invoice total minus its saved payments; overpayment is shown as credit.
The **Previous payments** line appears on a receipt only if the invoice had
already received a payment when that receipt was recorded.
Editing an invoice can change the current balance, but **never changes existing
receipt snapshots**. Printed receipts preserve the invoice details and payment-time
balance recorded when that payment was saved.

Receipts cannot be edited. Correct a mistake through confirmed deletion and
creation of a new receipt. Deletion does not change existing printed or saved
copies. Invoices cannot be deleted while linked receipts exist. This is a simple
document tool, not a tamper-proof accounting ledger or a tax-compliance system.

**Settings → Business defaults** remembers From details, a default tax rate,
multiline payment instructions, and a memo for new invoices.
Existing invoices and receipt snapshots are not rewritten when defaults change.

Choose **Classic** (the original layout), **Modern** (a split header with a
separate details panel), or **Minimal** (a monochrome metadata strip with
right-aligned totals) under **Document template** in **Settings → General**.
Click a template card, then **Save settings** to apply it to all invoices and
receipts, including existing ones, in previews and future prints or PDFs. It
does not edit document details or change copies already printed or downloaded.

Upload a PNG or JPEG logo (up to 2 MB) in **Settings → General**, then **Save settings**.
The app preserves its aspect ratio, resizes it to at most 1024 pixels per side,
and stores it locally as PNG (up to 512 KB). The logo appears in the header
of every invoice and receipt preview and printout, including existing documents.
To remove it from all documents, choose **Remove logo** and **Save settings**.
Neither action changes previously exported PDFs or printed copies. Backups
include the current business logo. Older backups use their default logo as the
business logo; logos embedded in individual documents are no longer displayed.

Both invoice payment instructions and receipt payment details are multiline.
Receipt payment details are still entered manually, not inferred from business
defaults.

When entering line items with the keyboard, press **Tab** from the last row's
remove button to add a regular item and focus its description. If the last
regular item has a blank description and a zero price, **Tab** removes it and
moves to the tax rate. If it is the only row, it stays in place.

### Calculation rules

- CAD only, stored as integer cents after decimal-safe calculation.
- Positive fractional quantities and nonnegative unit prices support up to six
  decimal places. Each line extension is rounded half up to cents.
- Line-item decimals like `.5` calculate as you type and become `0.5` when
  you leave the field.
- The invoice subtotal adds rounded regular line amounts and expense subtotals.
  The invoice tax rate (0–100%) applies only to the regular item subtotal and is
  rounded half up to cents. Entered expense tax is added separately, never
  taxed again. Expense subtotals and taxes are nonnegative and allow up to two
  decimal places.
- Payments require at most two decimal places and must be at least one cent.
- Up to 500 line items, including expenses; text fields are limited to 10,000 characters.
  Monetary totals and total payments are bounded to CAD 1,000,000,000.
- Dates are calendar dates without timezone conversion. Due date cannot precede
  invoice date. When the dates match, the invoice displays **Due on Receipt**.

## Local storage and backups

IndexedDB saves transactionally and survives normal reloads/browser restarts.
It is **not a guaranteed permanent archive**. Clearing site data, losing the
browser profile/device, private browsing, or browser eviction can remove data.
There is no automatic cross-device sync or app-level encryption/access control.

**Protect local storage** requests persistent storage where supported. The app
shows whether the browser granted it; permission may be denied. Even persistent
storage does not replace backups.

Use **Backup & restore → Download JSON backup** regularly. Backups preserve
editable invoices, immutable receipt snapshots, IDs, links, business defaults,
the business logo, and the active document template. PDFs alone cannot restore editable records. JSON backups contain
readable document data: store them securely outside the browser.

Upload a version-1 backup (maximum 25 MB). All records, dates, amounts, numbers,
snapshot totals, and invoice links are validated before any writes.

- **Merge:** add new records and skip identical ones. Any conflicting ID,
  or displayed number blocks the entire merge; nothing changes.
- **Replace all records:** request a pre-restore JSON backup download, confirm
  that you have saved it, then confirm replacement. Replacement is atomic and
  rejects concurrent changes made after the pre-restore snapshot.
- If business defaults or the document template differ, compare the two sets
  and choose **Keep current defaults** or **Use backup defaults** before merging
  or replacing records. Business defaults still apply only to new invoices;
  the template applies to all documents. Older backups without a template
  leave the current template unchanged.
- If business logos differ, choose the current or backup logo independently of
  business defaults. The chosen logo applies to all documents.

Save errors retain your draft. Stale invoice writes are rejected; reselect the
invoice from the list to reload its saved version (confirming any discarded
edits). Other open tabs do not automatically update their displayed records.

## Validation

### Seed development data

Run `npm run seed` to generate `duly-demo-backup.json` with 50 Faker-generated
invoices and 0–3 payment receipts per invoice. The fixed seed makes the same
data reproducible across runs.
The script doesn't write to your browser or Tauri database. In Duly, open
**Backup & restore**, upload the file, and choose **Merge**. If prompted,
choose **Keep current defaults** to leave your business settings unchanged.
Merging the same unchanged demo records again skips duplicates.

The default output file is Git-ignored. To write to a different path, run
`npm run seed -- <output-path>`. To replace the existing demo backup, run
`npm run seed -- --overwrite`. This replaces only the output file, not any
records already imported into Duly.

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
the print actions and parsed browser-generated PDFs, local persistence, partial
payments/credit, receipt snapshots/corrections, atomic backup workflows, and
responsive layout. Stop the development server when finished.
They also cover Vue-bound row removal and live totals, reverted draft edits,
failed-save draft retention, native dialog reopening after Escape, and importing
original version-1 backups with legacy defaults.

Unit tests cover cent rounding, invalid data, uniqueness, stale writes, and
transaction failures.

## First-version boundaries

One document layout; no discounts, standalone receipts, cloud storage, login,
or payment integration. An offline-reopening service worker/installable PWA and
hosting setup are not included.
