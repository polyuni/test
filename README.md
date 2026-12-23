# PolyUni Room Finder

**Live site: https://polyuni.github.io/finder/**

> **All credit for this project goes to [bquozon](https://github.com/bquozon), who built the original [PolyUni Room Finder](https://github.com/bquozon/ETH-room-finder).** The app, the data scripts, the map and the forecast are his work. I only made a few small changes so it can keep running.

## Why this copy exists

The original site was taken down by its creator. It was too good to be lost, so I brought it back here: the same app, now hosted for free on GitHub Pages instead of a server.

## What I changed

Small changes only. Everything else is the original code.

- **Hosting:** GitHub Pages instead of the original server. A GitHub Actions workflow (`.github/workflows/update.yml`) runs the original data scripts and publishes the site; a free cron-job.org timer starts it (see [Hosting on GitHub Pages](#hosting-on-github-pages-this-repo)).
- **Turned off** the visit statistics (they need the original server) and keep the site out of search engines.
- **Map popups:** name and status on the first line, seats and type on the second; long names are cut with "…".
- **Home-screen app:** pull down to refresh, and the data refreshes by itself when the app is reopened.
- **Favourites:** star libraries, lounges and rooms; they come first when they have space and show as gold pins on the map. Optional sync across devices with a sync code (see [Favourites sync](#favourites-sync)).
- **Robustness:** UZH's library sensors are skipped quickly when UZH's server doesn't answer, and publishing is retried once when GitHub is slow.

## The app

Unofficial ETH Zurich room finder. It shows how full the student study spaces are right now, which lecture and seminar rooms are free (today or any day this week), and sorts everything by walking distance from you. Library cards say when a place usually gets full today ("Usually full by 9:40, space again from 16:10", then "Usually full until 16:10"), from the same weekday over the last weeks (at least 3 days, full on at least half of them; the live count wins when it disagrees); Popular times shows it for each weekday. The **Mensa** tab shows ETH's and UZH's dishes with their photos: Today (lunch, or dinner after 14:30; at the weekend Monday's), This week (cheapest first) and My dishes. Tap a dish for a big photo, all prices, ingredients, allergens (and traces), nutrition per portion and, for UZH, FOOD2050's climate rating; your 1–5 stars and ♥, when it's on next and the names it came under: a dish that comes back with a slightly different name ("Poulet Tikka Masala mit Reis" / "Chicken Tikka Masala") counts as the same, unless you tap "Not the same". Tapping ♥ (on a card or in the window) or a star asks whether it's for that dish only at this mensa (violet, marked "here") or at every mensa, also under similar names (pink ♥, gold stars); My dishes lists both, labelled. Ratings and ♥ dishes are saved on the device. Cards carry coloured labels: Vegan, Vegi, or the meat (beef, pork, poultry, lamb & game, fish): from the menus' own meat and fish declaration ("Schwein CH", shown in the dish's window as Origin) where there is one, else from the dish's name and description (fish also from its allergens). Filters has the meal (Today: by the time, lunch, dinner or both; the other views: both or one), chips for vegan, vegetarian, beef, pork, poultry, fish, soups, desserts, buffets by weight and food trucks that cycle on each tap (only these, green → hide them, red ✕ → off), dishes with words you type to hide, and a price range with two handles, for Today, This week and My dishes. The food trucks on campus (ETH Polyterrasse and Zentrum, the Zentralbibliothek, ETH Hönggerberg, UZH Irchel) come first on Today and, folded, on This week: what each one serves, where and when ("open until 14:00"), and tapped, its description, photos, payment methods, the spot ("direkt auf der Terrasse") and all its days on campus this week; Vegetarian/Vegan (only) keep the trucks that say they have such dishes. The trucks' plan publishes no menus or prices. Settings → Mensa price picks Student (default), Staff or External prices; the food trucks show only with Settings → "Show food trucks" (off by default). Filters also has the mensas (the same only/hide chips). A mensa's name on a dish card is blue and asks: all its dishes today, or its building on the map. The map has a Mensas mode: per building its mensas, open or closed with today's official hours, how full where ETH counts it, and its dishes of the day as small cards (photo, name, price; tap one for its window in the list); your ♥ dish there shows as a photo with a pink ring above the pin (tap it for the dish). A building with one mensa is labelled with the mensa's name. Every map mode has a day picker (today and the next 6 days): another day shows that day's bookings, the usual occupancy then (~%), and that day's menus and hours. A mensa's dishes alone come with its hours, how full it is now and the quietest half hour left (from the usual levels). Live occupancy exists only for FUSION meal and food market (Hönggerberg), whose seating is one of ETH's counted study spaces; ETH publishes none for the Polyterrasse. On the libraries tab, "↓ Emptiest" sorts by how full they are instead (lowest first, across all campuses; at the same %, the one with more free seats first).

Every tab has the same filter row: ★, one quick toggle (Classrooms: Free now; Libraries: Open now), the campuses, and **Filters**, a panel with chips that cycle on each tap (only these → hide → off):
- **Classrooms:** when (day and time), free, lecture hall / seminar room, movable tables (ETH's room list), free for 1–3 hours or all day, at least N seats, buildings.
- **Libraries & lounges:** open now, live count, not noisy, many sockets, food nearby, group work, wheelchair, 24/7 with card, at least N seats, at most N % full, buildings.
- **Profiles** (every tab, Mensa too): "+ Save as profile" (shown once a filter is set) stores the filters under a name; tap a profile to turn it on or off (off: the filters from before come back). With one on, the panel's footer has Save changes and Delete; otherwise it has Clear filters.

- **Study spaces**: live occupancy, a forecast of how busy each one usually is (tap a space, pick any weekday), opening hours (including 24/7 access with an ETH card), sockets, noise level, food nearby.
- **Free rooms**: "free until 14:15" or "busy, free from 13:00", with a bar of the day's bookings (tap a room for the full schedule) and a warning when a room gets booked soon after you'd arrive. Pick any day and time in the next week. Free means unbooked, not necessarily empty.
- **Map** (`map.html`): a 3D map of the campus with a pin per building (live occupancy or free rooms), ETH buildings in ETH blue, light/dark following the system, and trees that follow the seasons (`?season=winter|spring|summer|autumn` to preview). Map data © OpenStreetMap contributors, tiles from [OpenFreeMap](https://openfreemap.org).
- **Near me**: uses your browser's location. Distances are computed on your device, and your location never reaches the server.

## How it works

There's no backend. The site is plain static files, and two systemd timers on the server keep `site/data/` up to date:

| Data | Source | Refreshed |
|---|---|---|
| Study-space list and live occupancy | `ethz.ch/bin/ethz/studyspaces.json`, `.../availability.json` | every minute |
| Room bookings for the next 7 days | `ethz.ch/bin/ethz/roominfo` (centrally administered teaching rooms, plus `scripts/extra_rooms.txt`) | twice a day |
| UZH library occupancy | the UB's live widgets (`hbzwwws04.ub.uzh.ch/occusense/...`, as on ub.uzh.ch's Belegungsanzeigen), plus the Zentralbibliothek's "Aktuelle Auslastung" bar on zb.uzh.ch (counted only while its reading rooms are open) | every 5 minutes |
| Infozentrum HCI G 5.1 | its own counter (`iz-websrv01.ethz.ch:3000/api/visitors`, as on infoz01.ethz.ch), used when ETH's feed has no count for it (`scripts/fetch_eth_extra.py` → `eth_extra.json`) | every 5 minutes |
| Occupancy history and forecast (`forecast.json`) | samples of the two files above, kept in `site/data/.history/` (not served) | every 10 minutes |
| UZH room bookings for the next 7 days | UZH's public booking calendar (`uzh.book.3vrooms.app`, anonymous), teaching rooms only | twice a day |
| Mensa menus with photos (ETH) | ETH's menu service (`idapps.ethz.ch/cookpit-pub-services/v1/weeklyrotas`, the one ethz.ch's mensa pages use), this week and next, with each day's official lunch and dinner hours (a day it doesn't list: closed). The buildings follow its `facilities` list; `scripts/fetch_menus.py` → `menus.json`, plus `menu_history.json` for how often a dish comes back | every 3 hours |
| Mensa menus with photos (UZH: Obere and Untere Mensa, Platte 14, Mensa Irchel) | FOOD2050's public menu pages (`app.food2050.ch/de/zfv/…/menu/week/…`, the plans embedded on zfv.ch's mensa pages), read from the page's React server component data (`scripts/rsc.py`). Their hours are zfv.ch's, by period (`UZH_LECTURES` / `UZH_BREAKS` in `fetch_menus.py`, from uzh.ch's semester dates; update once a year): Untere Mensa dinner and Obere Mensa only in the lecture period, all closed at weekends and over Christmas; each dish's own page adds the photo, prices, allergens and nutrition, kept in `uzh_dishes.json` so a run only loads new ones | every 3 hours |
| Food trucks on campus (ETH Polyterrasse, ETH Zentrum, Zentralbibliothek, ETH Hönggerberg, UZH Irchel), the next 7 days | Craftplaces' API (`api.craftplaces.com/api/v1/dip/<key>/week`, one key per point, in the `CRAFTPLACES_DIPS` secret: "polyterrasse=…,hoenggerberg=…,irchel=…"): visits with exact positions, cancellations, payments, food tags. foodtrucks-schweiz.ch's public location pages (`/trucks/location/zuerich-polyterrasse`, `…/zuerich-hoenggerberg`, `…/zuerich-uni-irchel`) add each truck's description and photos, and give the schedule when the secret is missing or the API doesn't answer. `scripts/fetch_foodtrucks.py` → `foodtrucks.json` | every 3 hours |

Visitors only ever load these copies, so ETH sees the same handful of requests whether 10 or 10,000 people use the site.

```
site/                 index.html, app.js (UI), logic.js (pure helpers + building coordinates), style.css
                      map.html, map.js (map page), map-style.js (our map look, seasons, trees)
site/vendor/          MapLibre GL JS 4.7.1, CSP build (BSD-3-Clause, licenses/)
site/data/            generated JSON (git-ignored)
api/                  visit statistics: stats.py (counting), server.py (/api/hit, /api/stats), Dockerfile
scripts/              fetch_live.sh, fetch_uzh_live.py, fetch_menus.py, fetch_foodtrucks.py, forecast.py, special_days.txt, scrape_rooms.py, extra_rooms.txt, update.sh, test_logic.mjs, test_stats.py, test_uzh.py, test_forecast.py, test_menus.py, test_foodtrucks.py
deploy/install.sh     installs or updates everything on the VPS (safe to re-run)
deploy/systemd/       timers: live data, room bookings; failure alert
deploy/docker-web/    compose.yml and Caddyfile for the site and stats containers
```

## Hosting on GitHub Pages (this repo)

No server: `.github/workflows/update.yml` runs the same scripts on GitHub Actions and publishes `site/` to GitHub Pages.

- Every run restores `site/data/` from the `data` branch, refreshes it, force-pushes it back (one commit, so the branch never grows) and deploys.
- Live occupancy refreshes every 10 minutes, room bookings once a day (both started by cron-job.org, see below).
- Visit statistics (`api/`) and the Wi-Fi test's `/api/whoami` don't exist here; the site works without them.
- The site is hidden from search engines (`robots.txt`, `noindex`), but anyone who has the URL can open it.

GitHub's own schedule (`on.schedule`) never fired for this repo, so a free [cron-job.org](https://cron-job.org) account starts the workflow through GitHub's API. Two jobs, both `POST https://api.github.com/repos/polyuni/finder/actions/workflows/update.yml/dispatches` with the headers `Authorization: Bearer <token>` and `Accept: application/vnd.github+json`:

| Job | Schedule | Body |
|---|---|---|
| Live data | every 10 minutes | `{"ref":"main","inputs":{"source":"timer"}}` |
| Room bookings | once a day, 8:00 | `{"ref":"main","inputs":{"source":"timer","rooms":"true"}}` |

The token is a fine-grained GitHub token for this repository only, with "Actions: Read and write". When it expires, cron-job.org's jobs start failing: create a new token and paste it into both jobs.

Setup once: **Settings → Pages → Source: GitHub Actions**; then **Actions → Update data and publish → Run workflow** with "rooms" ticked. The site appears at `https://polyuni.github.io/finder/`. (This repo is deliberately not a fork: GitHub disables scheduled workflows in forks.)

## Trends tab

How full each library and lounge usually is, Monday to Friday, hour by hour: separately for lecture weeks
("Semester") and study and exam weeks ("Lernphase"). It shows the best place for each weekday at a time you pick,
a "plan a day" helper, and a table of all places (tap a name for its week).

The numbers come from the occupancy the site already saves every 10 minutes (`site/data/.history`), averaged by
`scripts/trends.py` into `site/data/trends.json`. Weekends, holidays and the days between periods are left out:
- `scripts/periods.txt`: when the semester and the Lernphase run. Update it once a year (ETH changes its calendar
  from autumn 2028).
- `scripts/special_days.txt`: holidays and closures; `pm` means only the afternoon is left out (Sechseläuten,
  Knabenschiessen).

It starts empty and fills up by itself: the first Lernphase numbers appear once the winter Lernphase starts (4 Jan 2027).

In the Trends tab you'll also find:
- **Best place if you arrive at** a time **for** a number of hours: for each weekday, the place whose fullest hour while you're there is the emptiest, with roughly how many seats that leaves; the best day is marked.
- **Best building to study**: study places and empty classrooms together, 7:00–18:00, for the whole week or one day. "Places" = seats usually left in the libraries and lounges + free classrooms (each counts as up to 40 seats for the part of an hour it's free, so a room free most of the day counts most; from the bookings of the coming 7 days). Tap a building for its hours.

More in the Trends tab:
- **All / Libraries / Classrooms** at the top: show only the cards about libraries and lounges (usual occupancy) or about classrooms (bookings).
- **This week** on top (the same as the Monday pop-up).
- **Most free classrooms this week**: the 3 rooms free the biggest share of 7:00–18:00, Monday to Friday (☆ adds one to "Your rooms this week").
- **Compare**: tap ⇄ on 2–4 libraries (on their cards, or in a place's week in Trends); the floating "Compare" button bottom right opens them side by side, hour by hour, for the week or one weekday, with which one is usually emptiest.
- **Hide**: on any card, leaves a place out of the list, Trends and the map. Settings → Hidden places lists them, with "Show again".

In the list: with **Near me** on, each library card says how full it will likely be **when you get there** (the live level, moved by how the usual level changes during your walk), and suggests a nearby place if it will likely be full. On wide screens (laptop, iPad) buildings also show their name or address ("HG · Main building"); phones keep the codes.

**Offline mode** (`site/sw.js`): the site and its last data stay on the device, so the app opens without a connection and says it's showing saved data. Online, the data always comes fresh.

## Favourites sync

Favourites (the ☆ on each card) are saved on the device. To have the same ones on a phone and a computer, “★ Sync favourites across devices” at the bottom of the page connects devices with a **sync code** like `blue-tiger-4821`: no account, no email, no password. The code is the key, and only the list of favourites is stored.

- `site/sync.js`: the site's side. A star change is uploaded right away; the list is fetched when the site opens, on pull-to-refresh and when the app comes back to the foreground (and on the map). The newest change wins. Connecting a second device keeps the favourites of both.
- `sync/worker.js`: the sync service, a free [Cloudflare Worker](https://workers.cloudflare.com) with one KV namespace. It accepts calls only from the site (`ORIGINS` at the top), checks every list, and forgets a code after ~13 months without a change. It keeps the last 30 versions of each list, so the sync window offers **Undo last change** and **Earlier versions** (on every device). With an older copy of the worker the site still syncs, just without these two.

Setup once (Cloudflare dashboard, free plan):

1. **Workers & Pages → Create → Create Worker** (“Hello World”), name it e.g. `polyuni-sync`, **Deploy**.
2. **Edit code**, replace everything with `sync/worker.js`, **Deploy**.
3. **Storage & Databases → KV → Create** a namespace, e.g. `favs`.
4. In the Worker: **Settings → Bindings → Add → KV namespace**, variable name **`FAVS`**, namespace `favs`. Save (deploys again).
5. Copy the Worker's address (`https://polyuni-sync.<your-subdomain>.workers.dev`) into `SYNC_URL` at the top of `site/sync.js`. The sync link appears once that is set.

If the site moves to another address, add it to `ORIGINS` in `sync/worker.js` and deploy the Worker again.
After `sync/worker.js` changes (as for undo and versions): open the Worker → **Edit code**, replace everything with the new file, **Deploy**. The KV binding and the address stay the same.

## Settings

The gear at the top right (or "⚙ Settings" at the bottom): favourites sync (code, undo, earlier versions), home campus, appearance (Auto follows the system; Light or Dark override it, on the map too), which tab to open on, the extras below, and bringing back closed hints. Everything is saved on the device (localStorage), nothing on a server.

- **This week**: a pop-up on the first visit of each week (from Monday): the go-to place for the week (emptiest on average, 7:00–18:00, with its calmest day), the busiest place, and the calmest weekday, for your home campus if one is set, plus a note when the semester or Lernphase starts within a week. It needs 5 days of the current period; `?preview` in the address shows it now with whatever data there is. The Trends tab has the calmest day too (Mon–Fri as bars). Off in Settings → Extras.
- **Your rooms this week** (Trends tab, star a classroom first): for each favourite classroom, the next 7 days as a timeline with its free times (07–21, not booked).

## Health check

Every update run checks that each part of the data is fresh (`scripts/health.py` → `site/data/health.json`): ETH and UZH occupancy (daytime), room bookings (not older than 26 h: the timer fetches them once a day), forecast and trends, and that today's occupancy is being saved. The site's footer shows the result, and a warning appears above the list when the runs themselves stopped (the last one more than 40 minutes ago).

When a new problem shows up (or is still there a day later), the run's last step fails on purpose, so **GitHub emails you** (Settings → Notifications → Actions, "failed workflows", on by default). If the timer at cron-job.org stops, nothing runs and nothing can email: turn on cron-job.org's own notifications for the job ("on failure" and "when disabled").

The occupancy history (`.history` in the `data` branch) trims itself: every day is kept for 60 days (the forecast uses 8 weeks), after that only the weekdays inside a semester or Lernphase (for the Trends tab), and nothing older than ~13 months.

## Run locally

Needs Python 3, curl and (for the tests) Node.

```bash
./scripts/fetch_live.sh && python3 scripts/scrape_rooms.py
python3 -m http.server 8765 -d site      # open http://localhost:8765
npm test                                 # site logic (Node)
python3 scripts/test_stats.py            # visit counting
python3 scripts/test_uzh.py              # UZH, ZB and Infozentrum parsers
python3 scripts/test_forecast.py         # occupancy forecast
python3 scripts/test_menus.py            # mensa menus (ETH's menu answer, dish names)
```

## Deploy (the original server setup)

This is how the original site ran on its creator's server. It isn't used here, but it's kept for reference. Same layout as Poly+Uni Agenda on the same VPS:

- The site is its own small Caddy container, `eth-room-finder-web`, on the network of the Caddy container that owns ports 80/443 (solidtime's). That front Caddy forwards the subdomain to it.
- The data jobs are systemd timers that run as a `roomfinder` system user, which can only write `site/data/`.
- If a job fails, you get a phone notification through ntfy. The installer reuses Poly+Uni Agenda's topic.

### First time

1. **DNS:** add an A record for the subdomain (e.g. `rooms`) pointing to the VPS.
2. **Clone and install:**
   ```bash
   sudo mkdir -p /opt/eth-room-finder && sudo chown "$USER": /opt/eth-room-finder
   git clone https://github.com/bquozon/ETH-room-finder.git /opt/eth-room-finder
   sudo bash /opt/eth-room-finder/deploy/install.sh rooms.example.ch
   ```

The installer:
- installs `python3 curl jq goaccess`
- creates the `roomfinder` user
- writes `/etc/eth-room-finder.env` with the address, a generated stats password and the ntfy topic
- enables the timers
- starts the site container
- adds a `rooms.example.ch { reverse_proxy eth-room-finder-web:80 }` block to the front Caddy's Caddyfile. It writes the file in place, validates it, and restores the backup if Caddy rejects it.
- fetches the first data

If it can't tell which container is the proxy, run it again with `PROXY_CONTAINER=solidtime-caddy-1` before `sudo`.

### Updating

Push to `main`, then on the VPS (as your normal user, not with `sudo`):

```bash
/opt/eth-room-finder/scripts/update.sh
```

It runs `git pull --ff-only` and then re-runs the installer, which keeps the data, the password and the address.

### Rolling back

```bash
cd /opt/eth-room-finder && git checkout <commit> && sudo bash deploy/install.sh
```

To remove the site entirely:

```bash
sudo systemctl disable --now eth-room-finder-live.timer eth-room-finder-rooms.timer
cd /opt/eth-room-finder/deploy/docker-web && docker compose down
```

Then delete the site's block from the front Caddyfile (with `nano`, not `sed -i`, which breaks its single-file mount) and reload that Caddy.

### Troubleshooting

- Jobs and their next runs: `systemctl list-timers 'eth-room-finder-*'`
- Job logs: `journalctl -u eth-room-finder-live -u eth-room-finder-rooms -n 50`
- Site doesn't load: `docker logs eth-room-finder-web`
- HTTPS or 502 errors: `docker logs solidtime-caddy-1 --tail 50`
- Stats password: `sudo grep STATS_PASSWORD /etc/eth-room-finder.env`. To change it, edit it there, delete `deploy/docker-web/stats-users.caddy` and re-run the installer.

## Stats (original server only)

The same anonymous statistics as Poly+Uni Agenda (`api/stats.py` is ported from it). Open `https://<subdomain>/stats` and log in as `admin`.

- **What it shows:** visitors and page views per day, where visitors come from, searches, filters, most opened places and buildings, Near me use, devices, time of day, language, and new vs returning visitors.
- **How it counts:** the page sends small "hits" to `/api/hit`. Bots don't run the page's JavaScript, so they're never counted.
- **What it stores:** only daily totals in `/var/lib/eth-room-finder-stats/stats.json`. No cookies and no IP addresses. A visitor is recognised for one day through a hash with a salt that is thrown away at midnight.
- **Leaving out your own devices:** open `https://<subdomain>/?notrack=1` once on each device, and `?notrack=0` to count it again.

## Maintaining the data

- **A room is missing** (e.g. a department room like `CAB H 56`): add it to `scripts/extra_rooms.txt` as `BUILDING FLOOR ROOM`.
- **A building has no distance:** add its coordinates to `BUILDINGS` in `site/logic.js`. Take them from the Google Maps link on `https://ethz.ch/en/utils/location.html?building=XYZ&floor=..&room=..`.
- **Forecast:** each weekday and half hour is a weighted average of past days, last week counting double the week before. Until a space has 3 past Mondays, Mondays are predicted from all recent weekdays. Holidays and breaks in `scripts/special_days.txt` are left out: add next semester's dates from ETH's academic calendar.
- **Opening hours look wrong:** they're parsed from ETH's text (`openingStatus` in `site/logic.js`), because ETH's own `isOpen` flag is unreliable. Add a case to `scripts/test_logic.mjs` when you fix one.

## Credits

This project is **[PolyUni Room Finder](https://github.com/bquozon/ETH-room-finder) by [bquozon](https://github.com/bquozon)**. All credit for the code goes to him; this copy only adds the small changes listed at the top.

The free-rooms feature builds on **[roominfo_checker](https://github.com/ollie-sara/roominfo_checker)** by Oliver Saravanja ([@ollie-sara](https://github.com/ollie-sara)), which powers [Sick Room Finder](https://rooms.saravanja.ch). The idea and the way of reading ETH's room-booking API come from that project. `scripts/scrape_rooms.py` is a port of its scraper, used under the MIT license ([licenses/roominfo_checker-MIT.txt](licenses/roominfo_checker-MIT.txt)).

Study-space occupancy, room bookings and building locations come from ETH Zurich's public website. This project is not affiliated with ETH Zurich.
