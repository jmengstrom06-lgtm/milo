#!/bin/bash
# The built app in a simulator, used the way a student would (mobile/test/flows), against the stand-in server. Every flow is one line.
# The pictures are also written small into the log ("PIC name base64"), for whoever can't open the artifact.
set -uo pipefail
OUT="$PWD/test-results/phone"; mkdir -p "$OUT"; HERE="$PWD/mobile/test"
export MAESTRO_DRIVER_STARTUP_TIMEOUT=240000 MAESTRO_CLI_NO_ANALYTICS=1 PATH="$PATH:$HOME/.maestro/bin"
command -v maestro >/dev/null || curl -fsSL "https://get.maestro.mobile.dev" | bash >/dev/null
APP=$(ls -d mobile/app-built/*.app | head -1)
DEV=$(xcrun simctl list devices available -j | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const l=Object.values(JSON.parse(s).devices).flat().filter(d=>/^iPhone/.test(d.name));console.log((l.findLast(d=>/Pro$/.test(d.name))??l.at(-1)).udid)})')
xcrun simctl boot "$DEV"; xcrun simctl bootstatus "$DEV" -b >/dev/null
xcrun simctl install "$DEV" "$APP"
node "$HERE/serve.mjs" 8787 > "$OUT/server.log" 2>&1 & SERVER=$!
xcrun simctl spawn "$DEV" log stream --level error --predicate 'process == "Aevos"' > "$OUT/app.log" 2>&1 & LOG=$!
sleep 3; bad=0
# the robot that taps needs minutes to start the first time on a slow Mac: that isn't the app's failure
printf 'appId: com.aevos.app\n---\n- launchApp\n- waitForAnimationToEnd\n' > /tmp/warm.yaml
for t in 1 2 3 4; do maestro --device "$DEV" test /tmp/warm.yaml > "$OUT/warm.log" 2>&1 && { echo "the robot is ready ($t, ${SECONDS}s)"; break; }; echo "the robot isn't ready ($t)"; sleep 15; done
for f in "$HERE"/flows/*.yaml; do
  [ -n "${first:-}" ] && { echo "PHONE SKIP $(basename "$f" .yaml): the first one failed"; continue; }
  n=$(basename "$f" .yaml); from=$SECONDS
  if (cd "$OUT" && maestro --device "$DEV" test -e SERVER=http://127.0.0.1:8787 --test-output-dir "$OUT/m" "$f" > "$n.log" 2>&1); then echo "PHONE PASS $n $((SECONDS - from))s"; else
    echo "PHONE FAIL $n $((SECONDS - from))s"; grep -vE "✅|^ *$" "$OUT/$n.log" | tail -25; xcrun simctl io "$DEV" screenshot "$OUT/FAIL-$n.png" >/dev/null 2>&1; bad=1; [[ $n = 1-* ]] && first=no; fi
done
kill $SERVER $LOG 2>/dev/null
ls ~/Library/Logs/DiagnosticReports 2>/dev/null | grep -i aevos && { echo "PHONE FAIL it crashed"; bad=1; }
find ~/.maestro/tests -name "[0-3][0-9]-*.png" -exec cp {} "$OUT/" \; 2>/dev/null
echo "server said:"; tail -c 6000 "$OUT/server.log"
for p in $(find "$OUT" -name "*.png" | grep -E '/([0-3][0-9]-|FAIL)[^/]*$' | sort); do sips -Z 760 -s format jpeg -s formatOptions 55 "$p" --out /tmp/p.jpg >/dev/null 2>&1 && echo "PIC $(basename "$p" .png) $(base64 -i /tmp/p.jpg | tr -d '\n')"; done
exit $bad
