#!/bin/sh
# Copy ETH's study-space data to static files. Run by the GitHub workflow every 10 minutes (on the original
# server: every minute). ETH sees a couple of requests per run however many people use the site.
set -eu
DIR="$(dirname "$0")/../site/data"
mkdir -p "$DIR"
fetch() {
  curl -fsS --max-time 20 -A eth-room-finder "https://ethz.ch/bin/ethz/$1" -o "$DIR/$2.tmp" \
    && mv "$DIR/$2.tmp" "$DIR/$2"  # atomic swap; on failure the old file stays
}
fetch studyspaces/availability.json availability.json || echo "availability fetch failed" >&2
# The list of spaces rarely changes; refresh it at most hourly.
if [ ! -f "$DIR/spaces.json" ] || [ -n "$(find "$DIR/spaces.json" -mmin +60)" ]; then
  fetch studyspaces.json spaces.json || echo "spaces fetch failed" >&2
fi
# UZH's library sensors only report rounded numbers ("ca. 50%"): every 5 minutes is plenty.
if [ ! -f "$DIR/uzh_spaces.json" ] || [ -n "$(find "$DIR/uzh_spaces.json" -mmin +4)" ]; then
  python3 "$(dirname "$0")/fetch_uzh_live.py" || echo "UZH occupancy fetch failed" >&2
fi
# Live counts ETH's feed leaves out (the Infozentrum HCI G 5.1), as often as the UZH ones
if [ ! -f "$DIR/eth_extra.json" ] || [ -n "$(find "$DIR/eth_extra.json" -mmin +4)" ]; then
  python3 "$(dirname "$0")/fetch_eth_extra.py" || echo "extra ETH occupancy fetch failed" >&2
fi
# Mensa menus with photos (this week and next): every 3 hours, so a menu ETH changes during the day shows up
if [ ! -f "$DIR/menus.json" ] || [ -n "$(find "$DIR/menus.json" -mmin +180)" ] || ! grep -q '"v":4,' "$DIR/menus.json"; then
  python3 "$(dirname "$0")/fetch_menus.py" || echo "menu fetch failed" >&2
fi
# The food trucks at the Polyterrasse, on the Hönggerberg and at Irchel (the next 7 days): every 3 hours too
if [ ! -f "$DIR/foodtrucks.json" ] || [ -n "$(find "$DIR/foodtrucks.json" -mmin +180)" ] || ! grep -q '"v":2,' "$DIR/foodtrucks.json"; then
  python3 "$(dirname "$0")/fetch_foodtrucks.py" || echo "food truck fetch failed" >&2
fi
# Occupancy history and the forecast built from it: one sample per run (every 10 minutes). Older than 7 minutes,
# not 9: the timer's runs start a minute or two late or early, and with 9 a run often found it "too fresh" and
# skipped its sample. Two runs close together (a push right after the timer) just skip the second.
if [ ! -f "$DIR/forecast.json" ] || [ -n "$(find "$DIR/forecast.json" -mmin +7)" ]; then
  python3 "$(dirname "$0")/forecast.py" || echo "forecast failed" >&2
  rm -f "$DIR/trends.json"  # rebuilt just below from the new sample
fi
# Usual occupancy per weekday and hour, semester vs Lernphase (the Trends tab): with each new sample, or if missing.
if [ ! -f "$DIR/trends.json" ]; then
  python3 "$(dirname "$0")/trends.py" || echo "trends failed" >&2
fi
# A one-off ETH hiccup is fine; only fail (and alert) once the live data is 15+ minutes old.
if [ ! -f "$DIR/availability.json" ] || [ -n "$(find "$DIR/availability.json" -mmin +15)" ]; then
  echo "live data is stale" >&2
  exit 1
fi
