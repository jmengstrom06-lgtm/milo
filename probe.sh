t(){ echo ">>> $*"; s=$(perl -MTime::HiRes=time -e 'print time'); perl -e 'alarm 20; exec @ARGV' "$@"; echo "rc=$? $(perl -MTime::HiRes=time -e "printf '%.2f s', time-$s")"; }
sw_vers -productVersion
t osascript -l JavaScript -e '1+1'
t osascript -l JavaScript win-probe.js 0
t open -a TextEdit README.md
t open -a "Google Chrome" --args --no-first-run about:blank
sleep 8
for i in 1 2 3; do t osascript -l JavaScript win-probe.js 0; done
t osascript -l JavaScript -e 'ObjC.import("CoreGraphics"); const l=$.CGWindowListCopyWindowInfo(1|16,0); const o=ObjC.castRefToObject(l); o.count'
t osascript -l JavaScript -e "$(cat win-probe.js)" 0
cat > w.swift <<'S'
import CoreGraphics
import Foundation
let l = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
for w in l where (w["kCGWindowLayer"] as? Int) == 0 { print(w["kCGWindowNumber"] ?? "", w["kCGWindowOwnerName"] ?? "", w["kCGWindowBounds"] ?? "") }
S
t swift w.swift
