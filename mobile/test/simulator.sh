#!/bin/bash
# The built app in a simulator: starts it and takes a picture. (Flows: mobile/test/flows)
set -euo pipefail
OUT="$PWD/test-results/phone"; mkdir -p "$OUT"
APP=$(ls -d mobile/ios/build/Build/Products/Release-iphonesimulator/*.app | head -1)
ID=$(plutil -extract CFBundleIdentifier raw "$APP/Info.plist")
xcrun simctl list devices available | grep iPhone | head -12
DEV=$(xcrun simctl list devices available -j | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const l=Object.values(JSON.parse(s).devices).flat().filter(d=>/^iPhone/.test(d.name));console.log((l.find(d=>/Pro$/.test(d.name))??l[0]).udid)})')
xcrun simctl boot "$DEV"; xcrun simctl bootstatus "$DEV" -b >/dev/null
xcrun simctl install "$DEV" "$APP"
xcrun simctl launch "$DEV" "$ID"
sleep 12
xcrun simctl io "$DEV" screenshot "$OUT/open.png"
xcrun simctl spawn "$DEV" launchctl list | grep -q "$ID" && echo "PHONE PASS open" || { echo "PHONE FAIL open: it closed"; xcrun simctl spawn "$DEV" log show --last 1m --predicate "processImagePath contains 'app'" | tail -60; exit 1; }
