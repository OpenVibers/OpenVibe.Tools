# openvibe-tools-shared (apps/_shared)

The Tools apps' shared runtime. Each app declares the range it needs as `"openvibeToolsShared"` in
its `package.json`, and refuses to boot when this checkout does not satisfy it (`version.js`). A
breaking change bumps the major and every app's range in the same commit.

## 1.5.0 — 2026-12-31

Additive:

- `guard/sniff.js`: `pictureSize(buf, mime)` reads a PNG, JPEG, GIF, BMP or WebP picture's width and height from its
  header, so a picture sent to the run API is measured before anything decodes it. It moved here from the gateway's
  barcode scanner (which now uses it from here), and learned WebP for the thumbnail and watermark makers.

## 1.4.0 — 2026-12-25

Additive (the owner, 12-25: the page flashes blue, then teal):

- `look.js`: `lookFirst(html, lookBoot)` puts openvibe-shared/look-boot first in a page's `<head>` (after a leading
  `<meta charset>`), once, and drops the pages' old inline script that painted only a theme the visitor picked
  (`ov_theme`). The app passes its own pinned `openvibe-shared/look-boot`; anything that is not a page passes untouched.
  Every app's html renderer uses it (the gateway's home shell writes the tag itself, `lookTag(lookBoot)`).
- The tag is the pinned look-boot with guards, so it paints what theme-loader.js will show: with a link (`?ov_look=`),
  the colours of the side whose theme and display (Auto, seasonal) the loader keeps, the same built-in theme or the
  default on both sides counting as either, the theme deciding when the sides differ in both; the text size and display
  marks of the side whose display it keeps. A link's colours count only when its record shows the theme the link names
  (or a season, or under Auto that theme's other half, the one theme-loader.js pairs with it, read from the pinned
  loader): a theme previewed there without saving is not painted. A link's custom theme is the exception: theme-loader.js
  takes the link's record itself for that theme's variables (more than 8 colour values), so those colours are painted, in
  the mode the loader gives the theme, without a season; under Auto in the other mode the loader paints the theme's
  built-in half, so a record showing that very half (Forest's Meadow on a light device) is painted as it. A link's theme
  and display count only when theme-loader.js can write them: a built-in it knows or a custom theme, and each only when
  this site's storage takes the write: with storage full the loader keeps this site's records, and so does the boot.
  The boot measures each write as theme-loader.js makes it (the display record readDisplay() and the link's values make,
  its zone checked with the loader's own zoneOk(); a built-in's variables by id, read from the pinned loader) and sets
  that room aside in a one-letter probe key that the storage does not hold, then removes it. It never writes, nor
  removes, a key it did not create, and probes nothing unless a link's date is newer than this site's. Under Auto, colours painted in the other half than
  the device's are not painted, nor this site's Auto colours in the other mode than its theme once the loader takes a
  link's newer manual display. When look-boot paints nothing or a record that is not a whole one (`ov_paint` missing, broken or holding a
  part of the tokens), the theme picked here (`ov_theme`) is painted over it, as the old script did, `<html>`'s
  background, colour and colour scheme included. `lookFirst` also drops the same `ov_theme` script from openvibe-shared's
  app-icon head tags (the gateway's home shell goes through `lookFirst`): run after the boot, it painted the picked
  theme's own variables over the look the boot chose.
- `lookPages(dir, lookBoot, { extensions, cacheControl })`: middleware in front of `express.static`, so the raw `.html`
  files (`/index.html`, `/net.html`…) go out through `lookFirst` too; `sendPage(res, file, lookBoot)` for a renderer's
  fallback after a render failure. Every app mounts it.

## 1.3.0 — 2026-12-21

Additive (plan card 88, PRODUCT-03):

- `tools/run.js`: a dry run, `?dry_run=1`, passes the checks a run passes before it does any work (the tool, where it
  runs, the Origin, who may run it, the body, the input schema, the file count; not the quota, file references,
  per-target/address/busy limits or missing programs) and answers `common.resource-control-result@1` with what would
  run (`result.dry_run: true, executed: false, would`) without running, charging or keeping a key. Off unless
  `TOOLS_RUN_DRY_RUN=1` (or `createRunApi({ dryRun })`); while off, a request asking for one is refused `501
  tools.run.dry_run_off` instead of run for real. `createRunApi({ proxies })` tells a dry run whether `proxy` would
  take a tool now; without it, a dry run counts no tool as forwarded. `dry_run` is read from the raw URL as well as
  `req.query` (which keeps only the first 1000 parameters), so a `dry_run` past that limit is still a dry run; named
  twice or in a bracket form it is `400`. `asksDryRun(req)` and `dryRunOf(req)` are exported for routes that refuse one.

## 1.2.0 — 2026-09-27

Additive (roadmap WS-R task 4):

- `actor-limits.js`: `createToolsLimits({ app, createActorLimiter, guard, registry })`, per-actor
  limits (openvibe-sdk/limits, which the app passes in) only where the guard has no per-caller limit:
  `registryReads` (GET/HEAD `/api/v1/tools[/:id[/schema]]` by a signed-in person or a third-party
  principal, `TOOLS_LIMITS_MINUTE` / `TOOLS_LIMITS_HOUR`, 120 and 3000; signed-out reads and first-party
  services are not counted), `backstop(name)` (a ceiling above the guard's quotas on job submits,
  retries and runs: a person or address 600 a minute and 20 000 an hour, a principal 3000 and 100 000)
  and `admin` (30 a minute, 300 an hour). Callers come from `guard.caller`; the guard is unchanged.
  Refusals: 429 problem+json `rate_limited`, a `[Limits]` log line and `tools_rate_limited_total`.

## 1.1.0 — 2026-09-26

Additive (roadmap WS-N task 4):

- `jobs/usage.js`: a developer project's jobs that end are counted per project, environment,
  capability (`tools.job.create`, `tools.tool.run`), job type or tool and UTC hour, in the transaction
  that records the end, and each closed hour goes to the outbox once as `tools.usage.recorded`
  (openvibe-contracts 0.63.0). Inert without an outbox, like the job events.
- `jobs/`: `submit({ traceId })` keeps the submit request's trace id in `tool_jobs.trace_id`
  (added when missing); `jobs/http.js` and `tools/run.js` pass `req.ov.traceId`. `stats().usage`,
  `usage` and `flushUsage()` on the job system.

## 1.0.0 — 2026-09-26

The first versioned release (roadmap WS-L task 3). It contains what every satellite already took from
`apps/_shared`:

- `guard/`: callers, quotas, sniffing, ffmpeg hardening, egress throttles, the abuse log;
- `egress.js`: the SSRF guard for visitor-chosen hosts and URLs;
- `jobs/`: the durable job runtime, the worker pool, Media results and lifecycle events;
- `upload.js`: `createUploads` (memory or disk);
- `usage.js`, `observe.js`, `internal-auth.js`, `host-role.js`, `binaries.js`, `graceful.js`;
- `release.js`: `toolsRelease`, which now checks the app's declared range;
- `tools/`: descriptors, local and proxied runs, deprecation.
