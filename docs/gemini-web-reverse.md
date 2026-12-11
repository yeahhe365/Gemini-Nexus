# Gemini Web Reverse Contract

Last verified: 2026-11-27 (Picker lists 4 Hydrogen as the default, plus 4 Neon, 4 Carbon, 3.1 Pro, and 4 Argon. 3.5 Flash-Lite and 3.8 Flash are no longer offered. Hydrogen still uses mode `1` / `56fdd199312815e2`.)

This document records the Gemini Web assumptions used by the reverse provider. Gemini Web is not a public API, so these details should be treated as a contract that can drift.

## Current Scope

Supported:

- Reuse the logged-in Gemini Web session.
- Send text prompts through `StreamGenerate`.
- Select Gemini Web thinking depth through the native `x-goog-ext-525001261-jspb` side-channel.
- Send Gemini Web temporary-chat requests so native Gemini does not add them to Recent chats.
- Upload image attachments through the current push upload endpoint before `StreamGenerate`.
- Parse streamed text, thoughts, continuation ids, and hosted generated-image URLs.
- Expose the current Gemini Web chat modes:
    - `56fdd199312815e2` -> `4 Hydrogen` (default, former 3.8 Flash slot, mode `1`)
    - `e6fa609c3fa255c0` -> `3.1 Pro` and `4 Neon` (mode `3`)
    - `95a4c0abcba24364` -> `4 Argon` and `4 Carbon` (header index 14 mode `8`, index 11 `1`)

`3.5 Flash-Lite` (`8c46e95b1a07cecc`) and the `3.8 Flash` label are not in the picker.
Saved Flash-Lite hashes still resolve for older sessions, but the UI falls back to
4 Hydrogen when that model is no longer listed. Neon is mode `3` and Carbon is
mode `8`. Accounts that do not have Neon or Carbon are silently downgraded by
Gemini Web.

Not claimed as complete:

- Native Gemini Web `ProcessFile` flow. The live app still registers `ProcessFile` (`LbusCb`) and may use it for PDF/text/document paths, but Gemini Nexus currently uploads image attachments through `https://push.clients6.google.com/upload/` and rejects non-image attachments for the Web provider.
- Removed image-preview model routing. `gemini-3.1-flash-image-preview` and `gemini-3-pro-image-preview-11-2025` are intentionally rejected by the Web provider until their current Web request contract is revalidated.
- Native three-id Web conversation continuation. Local history is folded into the prompt because the live Web client rejects the old three-id continuation payload without extra UI-only context.

## Page Tokens

`services/auth.js` extracts these values from the Gemini Web HTML:

| Field              | HTML key | Purpose                       |
| :----------------- | :------- | :---------------------------- |
| `atValue`          | `SNlM0e` | POST body `at` token          |
| `blValue`          | `cfb2h`  | `bl` query value              |
| `fSid`             | `FdrFJe` | `f.sid` query value           |
| `uploadPushId`     | `qKIAYe` | upload `Push-ID` header       |
| `uploadClientPctx` | `Ylro7b` | upload `X-Client-Pctx` header |

The page currently exposes `cfb2h` values like `boq_assistant-bard-web-server_20260521.02_p1`.

## Browser Account Discovery

The Gemini Web account picker obtains account identity metadata from the browser session via
`POST https://accounts.google.com/ListAccounts` using included cookies. Because `accounts.google.com`
rejects `GET` requests (HTTP 400) and rejects extension `Origin` headers on `POST` (HTTP 403),
`services/auth.js` executes `POST https://accounts.google.com/ListAccounts?gpsia=1&source=ogb&json=standard`
from an open Google tab (`world: 'MAIN'`) when available, and falls back to probing sequential
`https://gemini.google.com/u/<index>/app` pages (extracting `oPEP7c` email and `S06Grb` Gaia ID)
when no Google tab is open. `services/auth.js` supports both Base64-encoded `ListAccountsResponse`
protobuf (`laf=b64bin`) and `json=standard` array responses.

The raw response order is the only available mapping to Gemini's `/u/<index>/` selector, so
records must never be sorted, deduplicated, or filtered before assigning the numeric index.
The numeric selector is session-relative: account additions, removals, sign-outs, and Google-side
reordering can change it. Refresh the picker after those changes. Account identities are kept only
in the running settings UI and are never saved to exportable extension settings.

Each refresh also requests the Gemini page tokens for every discovered account. This marks
accounts without usable Gemini Web page tokens as unavailable while retaining their raw index so
that the remaining accounts do not shift.

## StreamGenerate

The live `BardChatUi` script registers:

- `/assistant.lamda.BardFrontendService/StreamGenerate` -> `RxAFq`
- `/assistant.lamda.BardFrontendService/ProcessFile` -> `LbusCb`

Gemini Nexus posts to:

```text
https://gemini.google.com/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate
```

The Web provider sends these side-channel headers:

- `x-goog-ext-525001261-jspb`
- `x-goog-ext-525005358-jspb`
- `x-goog-ext-73010989-jspb`
- `x-goog-ext-73010990-jspb`

`x-goog-ext-525001261-jspb` carries the selected model hash plus mode and thinking fields. The model catalog lives in `shared/models/web_model_catalog.js` and is the single source for background, sandbox UI, and content toolbar model options.

Current field observations from `BardChatUi`:

| Zero-based index | Meaning                                                            |
| :--------------- | :----------------------------------------------------------------- |
| `4`              | Selected model hash                                                |
| `7`              | Temporary-chat flag                                                |
| `8`              | Client capabilities; 4 Hydrogen currently uses `[4,5,6,8,4,5,6,8]` |
| `11`             | Legacy model/mode value retained by Nexus                          |
| `14`             | Native mode category                                               |
| `15`             | Native thinking level                                              |
| `16`             | Request UUID                                                       |

The native Gemini Web thinking enum is:

| Native value | Live script name            | Nexus level mapping         |
| :----------- | :-------------------------- | :-------------------------- |
| `1`          | `THINKING_LEVEL_STANDARD`   | `minimal`, `low`            |
| `2`          | `THINKING_LEVEL_EXTENDED`   | `medium`, `high`            |
| `3`          | `THINKING_LEVEL_DEEP_THINK` | Reserved; not used by Nexus |

Gemini Nexus does not prepend hidden thinking instructions to user prompts. The prompt body is sent as authored by the user; thinking depth is controlled by the native side-channel above.

## Temporary Chat

When the Gemini Web temporary-chat switch is enabled, Nexus mirrors the native page behavior in two places:

- `f.req` inner request payload: zero-based index `45` is set to `true` (proto field 46).
- `x-goog-ext-525001261-jspb`: zero-based index `7` is set to `true`.

The live page script also exposes UI markers such as `gemini_chat_temp`, `is-temporary-chat`, `temporary-chat-header`, and `disable_temp_chat_soft_badge`. These strings are included in the manual drift checker so future Gemini Web changes flag the feature for revalidation.

## Uploads

Current upload flow:

```text
POST https://push.clients6.google.com/upload/
Push-ID: <qKIAYe>
X-Tenant-Id: bard-storage
X-Client-Pctx: <Ylro7b>
X-Goog-Upload-Protocol: resumable
X-Goog-Upload-Command: start
```

Then:

```text
POST <X-Goog-Upload-URL>
X-Goog-Upload-Command: upload, finalize
X-Goog-Upload-Offset: 0
```

The returned `/contrib_service/ttl_1d/...` identifier is inserted into the `StreamGenerate` payload.

## Drift Check

Use the manual drift checker after a Gemini Web update or js-reverse session:

```bash
npm run check:gemini-web -- --html /path/to/gemini-app.html --script /path/to/bard-chat-ui.js
```

For a quick network fetch of the page HTML:

```bash
npm run check:gemini-web -- --url https://gemini.google.com/app
```

Node does not automatically share your interactive Chrome cookies. Use saved js-reverse HTML and script artifacts for logged-in token and script validation. The script intentionally is not part of `npm run check`, because it can require network access, a logged-in browser session, or saved js-reverse artifacts.

## Update Checklist

When Gemini Web drifts:

1. Re-run js-reverse on `https://gemini.google.com/app`.
2. Verify the page tokens above still exist.
3. Verify `StreamGenerate`, `ProcessFile`, upload endpoint, side-channel headers, native thinking markers, temporary-chat markers, and visible model menu entries.
4. Update `shared/models/web_model_catalog.js` if model hashes or labels changed.
5. Update `services/providers/web.js`, `services/upload.js`, or `services/parser.js` only after capturing the new request/response shape.
6. Update this document's verification date and run the relevant tests.
