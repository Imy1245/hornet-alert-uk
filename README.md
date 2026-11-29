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
   Map (KML feed). Each placemark is classified from its wording as a nest
   or a sighting, with a status of confirmed, credible, reported or
   unclassified. Dates are taken from the wording where one is given; some
   records have no date.
2. **Live app** — The front page fetches the current records from
   `/api/check-map` every time it loads, and shows live counts, the latest
   alerts, and a real map. It also fetches `/api/latest` for the newest
   records and `/api/check-sources` for APHA bee-health articles.
3. **Monitor** — A GitHub Actions workflow (`.github/workflows/
   hornet-monitor.yml`) runs every 10 minutes and calls
   `/api/check-new-records`. That endpoint compares the map against the
   record IDs stored in Upstash Redis / Vercel KV. The first ever run saves
   everything already on the map as a baseline, so existing records are not
   announced as new.
4. **Email alerts** — When the monitor finds records that were not in the
   stored baseline, the workflow creates a GitHub issue in this repository
   listing each new record (location, type, status, date, distance from
   Sherborne and description). Creating the issue emails the repository
   owner through their GitHub notification settings. If nothing is new, no
   issue is created and nothing is sent.
5. **Push notifications** — The app can also send a push notification to
   the owner's phone when a new record appears. The phone subscribes
   from the bell view (`/api/subscribe` stores the subscription in
   Redis); when the monitor finds new records, the workflow also posts
   them to `/api/notify`, which sends one notification to every stored
   subscription. Works from the Home Screen web app on iPhone
   (Safari 16.4 or later) and in Chrome on Android and desktop. No
   App Store app and no Apple Developer account are needed.

## How to use it

- Open https://hornet-alert-uk.vercel.app/ on your phone and save it as a
  bookmark (or "Add to Home Screen") so it behaves like an app.
- **Home** shows live counts for your alert area, the latest alerts, and a
  map of activity near Sherborne.
- **Alerts** shows the full live list. Tap any alert for details, including
  coordinates and a link to Google Maps.
- **Map** shows all records in your alert area on a real map. Red markers
  are nests, amber markers are sightings, grey markers are other records,
  and the dark marker is Sherborne.
- **Updates** lists recent Asian hornet articles from the APHA Science Blog
  bee-health feed.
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
- Use the filter chips (All / Confirmed / Nests / Official) to narrow the
  alert list. "Official" means records with confirmed status.

## Data sources

- **Asian Hornet Map UK** (public Google My Map) — sightings and nests.
  This is the source of the counts, alerts and map markers.
- **APHA Science Blog, bee-health category** (RSS feed) — official
  articles and announcements.
- **National Bee Unit (NBU), Defra / GOV.UK and the BBKA** — guidance
  linked from the Guide tab.

Classification, status and dates are derived from the wording on the
monitored map, and the original wording is kept with each record. A record
being new to the map does not automatically mean it is officially confirmed.

## API endpoints

All endpoints live in `api/` and are Vercel serverless functions
(ESM, `export default handler`). The only dependency is `web-push`
(see `package.json`), used by `api/notify.js` to send notifications.

| Endpoint | What it does |
| --- | --- |
| `api/check-map.js` | Reads the current year's folder of the map KML and returns every record with a summary (`records` and `records2026` hold the same list). Read-only. |
| `api/check-new-records.js` | Same map read, compared with the Redis baseline. Stores seen record IDs, the last check time and the latest new records under `hornet-alert:map:<year>:*`. Returns `newRecordsFound` and `newRecords`. |
| `api/latest.js` | Read-only. Returns the last check time, the baseline start time and the newest records found, read from the same Redis keys. Used by the bell / notifications view. |
| `api/subscribe.js` | POST `{action:"subscribe", subscription}` stores a browser push subscription in the Redis hash `hornet-alert:push:subscriptions`; POST `{action:"unsubscribe", endpoint}` removes it. |
| `api/notify.js` | POST `{records:[...]}` sends one Web Push notification to every stored subscription, with the new records in the message. Deletes subscriptions the push service reports as gone (HTTP 404/410). Returns `{ok, sent, failed, removed}`. |
| `api/check-sources.js` | Scans the APHA Science Blog bee-health RSS feed and returns hornet-related articles with title, date, link, type and priority. |
| `api/check-storage.js` | Diagnostic. Writes, reads and deletes a test key in Redis to prove storage is connected. |

## Environment variables (Vercel)

Already needed: `KV_REST_API_URL` / `KV_REST_API_TOKEN` (or
`UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`).

Push notifications also need:

| Variable | What it is |
| --- | --- |
| `VAPID_PUBLIC_KEY` | Public half of the VAPID key pair. Also in `index.html` as `VAPID_PUBLIC_KEY` — public by design. |
| `VAPID_PRIVATE_KEY` | Private half. **Never commit it.** It is kept outside the repo; add it in Vercel only. |
| `VAPID_SUBJECT` | Contact for the push service, e.g. `mailto:imysshop@gmail.com`. Defaults to that address if unset. |
| `NOTIFY_SECRET` | Optional. If set, `/api/notify` only accepts calls carrying it as the `x-notify-secret` header. The workflow sends the matching GitHub secret `NOTIFY_SECRET` when it exists. If unset, the endpoint accepts calls without it. |

The year is taken from the current UTC date, so the map folder and the
Redis keys roll over automatically each year.

## The monitor workflow

`.github/workflows/hornet-monitor.yml` runs every 10 minutes
(cron `3,13,23,33,43,53 * * * *`) and can also be run by hand from the
Actions tab. It curls `/api/check-new-records` (with `--fail`, so an API
error fails the run visibly), parses the JSON with Python, and only when
new records were found creates a GitHub issue with the `gh` CLI using the
automatic `GITHUB_TOKEN`, and posts the same records to `/api/notify`
so subscribed phones get a push notification. If nothing is new, neither
happens. A push failure only warns in the log and never fails the run —
the email alert is the fallback. No secrets, tokens or third-party email
services are involved, other than the optional `NOTIFY_SECRET` above.

Note: whether the issue actually reaches your inbox depends on your GitHub
notification settings for this repository — make sure notifications for
your own repositories are turned on, and check that GitHub mail is not
going to spam.

## Project layout

- `index.html` — the whole app: layout, styling and JavaScript. It fetches
  the API endpoints above and renders live data. Maps use Leaflet 1.9.4
  (unpkg CDN) with OpenStreetMap tiles. Seen record IDs are kept in
  localStorage so new records get a NEW badge and a count on the next visit.
- `sw.js` — service worker. Shows push notifications and opens the app
  when one is tapped. No caching.
- `manifest.json`, `icon-192.png`, `icon-512.png`,
  `apple-touch-icon.png` — make the site installable as a Home Screen
  web app with its own bee icon.
- `package.json` / `package-lock.json` — the `web-push` dependency
  for `api/notify.js`. No build step.
- `api/` — serverless functions, as listed above.
- `.github/workflows/hornet-monitor.yml` — the 10-minute monitor.
- `vercel.json` — `{}` (Vercel defaults: static `index.html`, `api/*.js`
  as serverless functions).
