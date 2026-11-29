# Hornet Alert UK

Asian hornet monitoring and alert app for the UK, centred on Sherborne, Dorset.

Live app: https://hornet-alert-uk.vercel.app/

## What it is

Hornet Alert UK watches the public Asian Hornet Map UK for new Asian hornet
(*Vespa velutina*) sightings and nests, and shows them in a phone-friendly
web app. It is built for a beekeeper who wants to know quickly when something
new appears near their bees.

The app is centred on Sherborne, Dorset (50.9466, −2.5180) with a default
radius of 50 miles. The radius and a "confirmed only" filter can be changed
in the app's settings; they are saved on the device.

## How it works

1. **Map data** — The app reads the public "Asian Hornet Map UK" Google My
   Map (KML feed, cached in Redis for 5 minutes). Each placemark is
   classified from its wording as a nest or a sighting, with a status of
   confirmed, credible, reported or unclassified. Dates are taken from the
   wording where one is given; some records have no date. A record's ID is
   based on its year, location and coordinates only, so editing a
   description on the map does not make the same record alert again.
2. **Live app** — The front page fetches the current records from
   `/api/check-map` every time it loads, and shows live counts, the latest
   alerts, and a real map. It also fetches `/api/latest` for the newest
   records and `/api/check-sources` for APHA bee-health articles. The
   "Last checked" count shows the monitor's last run, not the page-load
   time.
3. **Monitor** — A GitHub Actions workflow (`.github/workflows/
   hornet-monitor.yml`) is triggered every 10 minutes by a free
   cron-job.org job (see the runbook below) and calls
   `/api/check-new-records` with the `MONITOR_SECRET`. That endpoint
   compares the map against the record IDs stored in Upstash Redis /
   Vercel KV. The first ever run for a year saves everything already on
   the map as a baseline, so existing records are not announced as new.
   GitHub's own schedule (`3,13,23,33,43,53 * * * *`) is kept as a
   backup, but in practice it only fires a few times a day — the
   10-minute cadence comes from cron-job.org.
4. **Email alerts** — When the monitor finds records that were not in the
   stored baseline **and are within 100 miles of Sherborne**, the workflow
   creates a GitHub issue in this repository listing each new record
   (location, type, status, date, distance from Sherborne and
   description). Creating the issue emails the repository owner through
   their GitHub notification settings. Records further away are not
   alerted. If nothing is new, no issue is created and nothing is sent.
   The workflow also checks for new high-priority APHA articles
   (`/api/check-new-articles`) and includes them in the same issue.
5. **Push notifications** — The app can also send a push notification to
   the owner's phone when a new record appears. The phone subscribes
   from the bell view (`/api/subscribe` stores the subscription in
   Redis); when the monitor finds new records, the workflow also posts
   them to `/api/notify`, which sends one notification to every stored
   subscription. Works from the Home Screen web app on iPhone
   (Safari 16.4 or later) and in Chrome on Android and desktop. No
   App Store app and no Apple Developer account are needed.
6. **Watchdog** — `/api/watchdog` returns 200 while the monitor has
   checked within the last 2 hours and 500 when it has gone stale. A
   second cron-job.org job hits it once an hour, so a stopped monitor
   emails the owner instead of looking like "no hornets".

## How to use it

- Open https://hornet-alert-uk.vercel.app/ on your phone and save it as a
  bookmark (or "Add to Home Screen") so it behaves like an app.
- **Home** shows live counts for your alert area, the latest alerts, and a
  map of activity near Sherborne. It shows the first 10 alerts, with a
  "View all N alerts" link to the full list.
- **Alerts** shows the full live list. Tap any alert (or press Enter on
  it) for details, including coordinates and a link to Google Maps.
- **Map** shows all records in your alert area on a real map. Red markers
  are nests, amber markers are sightings, grey markers are other records,
  and the dark marker is Sherborne.
- **Updates** lists recent Asian hornet articles from the APHA Science Blog
  bee-health feed. Articles that mention hornets only in their body, not
  the title, are labelled as such.
- **Guide** explains how to recognise an Asian hornet and what to do if you
  find one or a nest.
- The **bell** shows the latest new records found by the monitor and
  explains how email alerts work. It also has the push notification
  switch: turn it on (from the Home Screen app on iPhone) to get a
  notification on your phone when a new record appears. Notification
  permission is only ever asked for after you tap the switch.
- **Check now** (on Home, under the counts) fetches the current map
  straight away and marks anything you have not seen before with a
  NEW badge. It reads the map only — it does not touch the monitor's
  stored baseline, so a manual check can never swallow an email or
  push alert. Records you have not seen before also get a NEW badge
  and a "N new since your last visit" line when you open the app.
- **Alert settings** lets you change the radius (25, 50 or 100 miles) and
  turn on "confirmed only". Settings are saved on your device and apply to
  the counts, the lists and the maps.
- Use the filter chips (All / Confirmed / Nests) to narrow the alert
  list.

## Data sources

- **Asian Hornet Map UK** (public Google My Map) — sightings and nests.
  This is the source of the counts, alerts and map markers.
- **APHA Science Blog, bee-health category** (RSS/Atom feed) — official
  articles and announcements.
- **National Bee Unit (NBU), Defra / GOV.UK and the BBKA** — guidance
  linked from the Guide tab.

Classification, status and dates are derived from the wording on the
monitored map, and the original wording is kept with each record. A record
being new to the map does not automatically mean it is officially confirmed.

## API endpoints

All endpoints live in `api/` and are Vercel serverless functions
(ESM, `export default handler`). Shared helpers live in `lib/`
(`lib/map.js` for KML parsing, classification, dates and record IDs;
`lib/articles.js` for the APHA feed; `lib/redis.js` for the Redis
client). The only dependency is `web-push` (see `package.json`),
used by `api/notify.js` to send notifications.

| Endpoint | What it does |
| --- | --- |
| `api/check-map.js` | Reads the current year's folder of the map KML (plus the previous year's folder when both exist) and returns every record with a summary (`records` and `recordsCurrentYear` hold the lists). Read-only; KML cached in Redis for 5 minutes. |
| `api/check-new-records.js` | Same map read, compared with the Redis baseline, per year. Stores seen record IDs, the last check time and the latest new records under `hornet-alert:map:<year>:*`. Returns `newRecordsFound` and `newRecords`. Locked behind `MONITOR_SECRET` (`x-monitor-secret` header); fails closed when the secret is unset. |
| `api/check-new-articles.js` | Same idea for the APHA feed: compares feed articles against `hornet-alert:articles:seen-ids` and returns new high-priority articles. Also locked behind `MONITOR_SECRET`. |
| `api/latest.js` | Read-only. Returns the last check time, the baseline start time and the newest records found, read from the same Redis keys (falls back to the previous year's keys in January). Used by the bell / notifications view and by the "Last checked" stat. |
| `api/watchdog.js` | Read-only, no secret. Returns 200 while the monitor has checked within the last 2 hours, 500 when it is stale or has never run. Hit hourly by a cron-job.org job so a stopped monitor emails the owner. |
| `api/subscribe.js` | POST `{action:"subscribe", subscription}` stores a browser push subscription in the Redis hash `hornet-alert:push:subscriptions`; POST `{action:"unsubscribe", endpoint}` removes it. Refuses requests whose Origin/Referer is not this app. |
| `api/notify.js` | POST `{records:[...], articles:[...], checkedAt}` sends one Web Push notification to every stored subscription, with the new records (and any new APHA articles) in the message. Each batch gets its own notification tag from `checkedAt`, so alerts stack instead of replacing each other. Deletes subscriptions the push service reports as gone (HTTP 404/410) and surfaces VAPID auth failures (401/403) as `vapidInvalid`. Locked behind `NOTIFY_SECRET` (`x-notify-secret` header); fails closed when the secret is unset. Returns `{ok, sent, failed, removed, authFailed, vapidInvalid}`. |
| `api/check-sources.js` | Scans the APHA Science Blog bee-health feed (Atom or RSS) and returns hornet-related articles with title, date, link, type, priority and whether hornets were matched in the title or only the body. |

## Environment variables (Vercel)

Already needed: `KV_REST_API_URL` / `KV_REST_API_TOKEN` (or
`UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`).

| Variable | What it is |
| --- | --- |
| `VAPID_PUBLIC_KEY` | Public half of the VAPID key pair. Also in `index.html` as `VAPID_PUBLIC_KEY` — public by design. |
| `VAPID_PRIVATE_KEY` | Private half. **Never commit it.** It is kept outside the repo (backup copy in the owner's secure notes); add it in Vercel only. |
| `VAPID_SUBJECT` | Contact for the push service, e.g. `mailto:imysshop@gmail.com`. Defaults to that address if unset. |
| `NOTIFY_SECRET` | **Mandatory.** `/api/notify` only accepts calls carrying it as the `x-notify-secret` header, and fails closed (500) when it is unset in Vercel. The workflow sends the matching GitHub secret `NOTIFY_SECRET` and fails loudly if that secret is empty. |
| `MONITOR_SECRET` | **Mandatory.** `/api/check-new-records` and `/api/check-new-articles` only accept calls carrying it as the `x-monitor-secret` header, and fail closed (500) when it is unset in Vercel. The workflow sends the matching GitHub secret `MONITOR_SECRET` and fails loudly if that secret is empty. Generate a fresh random 32+ character value; it must match in Vercel and in GitHub. |

The year is taken from the current UTC date. When the current year's
map folder does not exist yet, the app falls back to the most recent
folder; when both the current and previous year's folders exist, both
are shown. The previous year's baseline stays monitored through
January, so late additions to last year's folder are still caught.

## The monitor workflow

`.github/workflows/hornet-monitor.yml` is triggered every 10 minutes
by cron-job.org (POST to the `workflow_dispatch` endpoint) and can
also be run by hand from the Actions tab. GitHub's own schedule
(cron `3,13,23,33,43,53 * * * *`) is kept as a backup, but in
practice it only fires a few times a day.

It curls `/api/check-new-records` (with `--fail`, so an API error
fails the run visibly, and with the `x-monitor-secret` header).
There is deliberately **no `--retry`** on that call: the endpoint
advances the shared baseline on every call, so a retry after a lost
response would return "no new records" and the alert would vanish.
It then curls `/api/check-new-articles` the same way; a failure
there only warns, so a feed outage cannot block map alerts.

The Python step filters new records to within 100 miles of
Sherborne, builds the GitHub issue text (records and any new APHA
articles) and the push payload. Only when something new was found
does it create a GitHub issue with the `gh` CLI using the automatic
`GITHUB_TOKEN` (retried 3 times, then the run fails loudly — the
baseline has already advanced by then, so a silent failure would
lose the alert) and post the same records to `/api/notify` so
subscribed phones get a push notification. If nothing is new,
neither happens. A push failure only warns in the log and never
fails the run — the email alert is the fallback.

Note: whether the issue actually reaches your inbox depends on your GitHub
notification settings for this repository — make sure notifications for
your own repositories are turned on, and check that GitHub mail is not
going to spam.

### Monthly heartbeat

The same workflow file has a `keepalive` job that runs on the 1st of
each month. GitHub disables scheduled workflows in a public repo when
no repository activity has occurred in 60 days, and workflow runs do
not count as activity — so the 10-minute trigger alone cannot keep
this monitor alive. The heartbeat job writes the monitor's latest
health into `.github/monitor-heartbeat.md` on `main` and pushes it.
That monthly commit is genuine repository activity (it records real
monitor state) and resets the 60-day clock. It goes to `main`
because the docs do not say whether a push to another branch counts,
and `main` is the only form everyone agrees resets the clock. It
also triggers one Vercel redeploy a month.

## Operations runbook

### Secrets inventory

| Secret | Where it lives | Expiry / rotation |
| --- | --- | --- |
| GitHub fine-grained token `hornet-alert-monitor-trigger` | cron-job.org job (Authorization header) | **Expires 29 Nov 2027.** Scoped to this repo only, Actions read/write. Renew before expiry and update the cron-job.org job with the new token. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Vercel env vars; public key also in `index.html` | No expiry. See "Rotating the VAPID keys" below. |
| `NOTIFY_SECRET` | Vercel env var + GitHub repo secret `NOTIFY_SECRET` | No expiry. Same value in both places. |
| `MONITOR_SECRET` | Vercel env var + GitHub repo secret `MONITOR_SECRET` | No expiry. Same value in both places. |

### cron-job.org jobs (free account, imysshop@gmail.com)

| Job | Schedule | What it does |
| --- | --- | --- |
| `HornetAlertUKMonitortrigger` (ID 8971229) | Every 10 minutes | POSTs to the GitHub `workflow_dispatch` endpoint to run the monitor. |
| Watchdog (to be created) | Every hour | GETs `https://hornet-alert-uk.vercel.app/api/watchdog`. cron-job.org emails the account holder when the job fails, which is how a stopped monitor is noticed. |

Free-tier limits: a job is auto-disabled after 25 consecutive
failures, and failure alerts are email-only. If a job is disabled,
re-enable it on console.cron-job.org and check the GitHub Actions
runs to find out why it was failing.

### Rotating the VAPID keys

Rotating the VAPID keys invalidates every stored push
subscription — the push service rejects them with 401/403, and
`/api/notify` reports this as `vapidInvalid: true` (the workflow
warns about it in the log). Subscriptions are deliberately **not**
deleted automatically, so the failure stays visible. To rotate:

1. Generate a new VAPID key pair.
2. Set `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` in Vercel, and
   update `VAPID_PUBLIC_KEY` in `index.html`.
3. Deploy, then ask the owner to open the app, tap the bell, turn
   push notifications **off** and back **on**. That re-subscribes
   the phone under the new keys.

### What to check when alerts stop

1. **Is the monitor running?** GitHub Actions tab for this repo —
   runs should appear every 10 minutes. If the last run is hours
   old, check the cron-job.org jobs (are they enabled? any
   failures?) and the GitHub token expiry (29 Nov 2027).
2. **Is the workflow disabled?** GitHub disables scheduled
   workflows after 60 days without repository activity. The
   monthly heartbeat commit normally prevents this; if the
   workflow shows as disabled, re-enable it on the Actions tab
   and check the heartbeat job ran.
3. **Did the last run fail?** Open the failed run's log. A 403
   from `/api/check-new-records` or `/api/notify` means a secret
   mismatch — compare the Vercel env vars with the GitHub repo
   secrets. A 500 from the monitor endpoint means the map fetch
   or Redis failed; check `/api/check-map` in a browser.
4. **Is email the problem?** Check the repository's Issues tab —
   if the alert issue exists but no email arrived, check GitHub
   notification settings and the spam folder.
5. **Is push the problem?** Check the last run's log for a
   `vapidInvalid` warning (see "Rotating the VAPID keys" above),
   and check the phone's notification permission in iOS
   Settings > Notifications > Hornet Alert.
6. **Is it January?** Early in the year the map owner may not
   have created the new year's folder yet; the app falls back to
   the most recent folder automatically, and the previous year's
   baseline stays monitored through January.

## Project layout

- `index.html` — the whole app: layout, styling and JavaScript. It fetches
  the API endpoints above and renders live data. Maps use Leaflet 1.9.4
  (self-hosted in `vendor/leaflet/`) with OpenStreetMap tiles. Seen record IDs are kept in
  localStorage so new records get a NEW badge and a count on the next visit.
- `sw.js` — service worker. Shows push notifications and opens the app
  when one is tapped. No caching.
- `manifest.json`, `icon-192.png`, `icon-512.png`,
  `icon-512-maskable.png`, `apple-touch-icon.png` — make the site
  installable as a Home Screen web app with its own bee icon
  (the maskable icon is the full-bleed version Android crops).
- `package.json` / `package-lock.json` — the `web-push` dependency
  for `api/notify.js`. No build step.
- `api/` — serverless functions, as listed above.
- `lib/` — shared helpers used by the API functions.
- `vendor/leaflet/` — Leaflet 1.9.4 CSS, JS and images, self-hosted
  so the maps do not depend on a CDN.
- `.github/workflows/hornet-monitor.yml` — the 10-minute monitor
  and the monthly keepalive job.
- `.github/monitor-heartbeat.md` — written monthly by the keepalive
  job; records the monitor's last check.
- `vercel.json` — `{}` (Vercel defaults: static `index.html`, `api/*.js`
  as serverless functions).
