#!/usr/bin/env bash
# Startet tailscaled (optional) und den Poker-Tracker-Server.
# Endet einer der Prozesse, beendet sich der Container → der Supervisor-Watchdog startet neu.
set -uo pipefail

OPTIONS=/data/options.json
opt() {
  node -e '
    const fs = require("fs");
    try { const v = JSON.parse(fs.readFileSync(process.argv[1], "utf8"))[process.argv[2]];
          process.stdout.write(v === undefined ? process.argv[3] : String(v)); }
    catch { process.stdout.write(process.argv[3]); }' "$OPTIONS" "$1" "$2"
}

TS_ENABLED="$(opt tailscale_enabled true)"
TS_HOSTNAME="$(opt tailscale_hostname poker)"
TS_SOCKET=/run/tailscale/tailscaled.sock
pids=()

if [ "$TS_ENABLED" = "true" ]; then
  mkdir -p /data/tailscale /run/tailscale
  # Userspace-Networking: kein TUN-Gerät, keine erweiterten Rechte, kein Eingriff ins Host-Netzwerk
  # Ausgabe gefiltert (tailscaled ist sehr gesprächig); $! bleibt die PID von tailscaled
  tailscaled --tun=userspace-networking --statedir=/data/tailscale --socket="$TS_SOCKET" --port=0 \
    > >(grep --line-buffered -v -E 'magicsock|netcheck|derphttp|wgengine|monitor|netmap|control:|health' \
        | sed -u 's/^/[tailscaled] /') 2>&1 &
  pids+=($!)

  (
    TS=(tailscale --socket="$TS_SOCKET")
    for _ in $(seq 1 30); do "${TS[@]}" status >/dev/null 2>&1 && break; [ -S "$TS_SOCKET" ] && break; sleep 1; done
    echo "[tailscale] Verbinde als '$TS_HOSTNAME' … Beim ersten Start erscheint hier ein Anmeldelink."
    if "${TS[@]}" up --hostname="$TS_HOSTNAME"; then
      if "${TS[@]}" serve --bg --https=443 http://127.0.0.1:8080 >/dev/null; then
        DNS="$("${TS[@]}" status --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(JSON.parse(s).Self.DNSName.replace(/\.$/,""))}catch{}})')"
        echo "[tailscale] Poker-Tracker erreichbar unter: https://${DNS}"
      else
        echo "[tailscale] FEHLER: 'tailscale serve' fehlgeschlagen. Sind MagicDNS und HTTPS-Zertifikate im Tailscale-Admin aktiviert?"
      fi
    else
      echo "[tailscale] FEHLER: Anmeldung fehlgeschlagen. Add-on neu starten, um einen neuen Anmeldelink zu erhalten."
    fi
  ) &
else
  echo "[tailscale] deaktiviert – Zugriff nur über den optionalen LAN-Port."
fi

node /app/server/dist/main.js &
pids+=($!)

shutdown() {
  kill -TERM "${pids[@]}" 2>/dev/null
  wait
  exit 0
}
trap shutdown TERM INT

wait -n "${pids[@]}"
code=$?
echo "Ein Prozess wurde beendet (Code $code) – Add-on stoppt."
kill -TERM "${pids[@]}" 2>/dev/null
wait
exit "$code"
