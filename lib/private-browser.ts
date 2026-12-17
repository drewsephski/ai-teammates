import { shellQuote } from "./computer-shell"

export const privatePreflight = `set -eu
test -f /etc/krafty-private-v1
for tool in x11vnc websockify xsel wmctrl python3 netstat pgrep pkill; do command -v "$tool" >/dev/null; done
`

// No full accessibility snapshot. The URI stays on the VM. Accept only a
// visible top-level document in the active Firefox window, never page text,
// window titles, nested frames or a fallback background window.
export const originProbe = String.raw`
import gi, os, sys
from urllib.parse import urlsplit
gi.require_version("Atspi","2.0")
from gi.repository import Atspi
S = Atspi.StateType
def children(obj):
    for i in range(obj.get_child_count()):
        child = obj.get_child_at_index(i)
        if child is not None:
            yield child

def documents(node):
    for item in children(node):
        state = item.get_state_set()
        if not state.contains(S.SHOWING):
            continue
        if item.get_role_name() == "document web":
            if not state.contains(S.BUSY):
                yield Atspi.Document.get_document_attribute_value(item, "DocURL")
        else:
            yield from documents(item)

for app in children(Atspi.get_desktop(0)):
    if "firefox" not in (app.get_name() or "").lower():
        continue
    if not os.path.realpath("/proc/%s/exe" % app.get_process_id()).startswith("/usr/lib/firefox-esr/"):
        continue
    for window in children(app):
        if window.get_state_set().contains(S.ACTIVE):
            docs = list(documents(window))
            if len(docs) == 1 and docs[0]:
                if docs[0].split("#", 1)[0] == "about:preferences":
                    print("settings")
                    sys.exit(0)
                url = urlsplit(docs[0])
                if url.scheme == "https" and not url.username and not url.password and url.port in (None,443):
                    print(url.hostname or "")
            sys.exit(0)
`

export const originCommand = `python3 -I -c ${shellQuote(originProbe)} 2>/dev/null`

// Stop even the provider-side endpoint of a detached or stale gateway process.
// Only the private proxy uses 5901/5902. Both are in the worker firewall range.
export const stopViewers = `set -eu
pkill -x x11vnc || :
for i in $(seq 1 40); do
  if ! pgrep -x x11vnc >/dev/null; then break; fi
  sleep .1
done
! pgrep -x x11vnc >/dev/null || exit 1
`

// No selection import, export, history manager or logs. No ordinary proxy can
// reconnect to this port. An authenticated gateway claims one viewer per ticket.
export const privateStream = `set -eu
if ! netstat -tln | grep -q ':5902 '; then
  websockify -D 5902 127.0.0.1:5901 >/dev/null 2>&1
fi
x11vnc -bg -display "$DISPLAY" -localhost -once -nevershared -rfbport 5901 -nopw -nosel -noprimary -nosetprimary -noclipboard -nosetclipboard -clear_keys >/dev/null 2>&1
`

const clearSelections = `for selection in primary secondary clipboard; do
  xsel --"$selection" --clear
done`

export const prepareDisplay = `${stopViewers}
pkill -x xfce4-clipman || :
sleep .2
if pgrep -x xfce4-clipman >/dev/null; then exit 1; fi
${clearSelections}
`

// Finish with no Firefox windows, restore files, or live X selections.
// Never read cookies or form contents. Fail closed on unexpected windows.
// Persistent sessions survive in the same profile. Session-only logins may end.
export const cleanDisplay = `${stopViewers}
python3 -I - <<'PY'
from pathlib import Path
import os, signal, subprocess, time

# The template diverts the ESR executable to .real. Process names are
# truncated and Firefox renames children, so match by executable instead.
def running():
    for proc in Path("/proc").glob("[0-9]*"):
        try:
            if proc.stat().st_uid != os.getuid():
                continue
            exe = os.readlink(proc / "exe")
            if exe.startswith("/usr/lib/firefox-esr/"):
                yield int(proc.name)
        except (FileNotFoundError, ProcessLookupError):
            continue

for pid in list(running()):
    try:
        args = Path("/proc/%s/cmdline" % pid).read_bytes().split(bytes([0]))
        if b"-contentproc" not in args:
            os.kill(pid, signal.SIGTERM)
    except (ProcessLookupError, FileNotFoundError):
        continue
for attempt in range(80):
    if not any(running()):
        break
    time.sleep(.1)
else:
    raise RuntimeError()

root = Path.home()/".mozilla"/"firefox"
if not root.is_dir():
    raise RuntimeError()
for profile in root.iterdir():
    if not profile.is_dir() or profile.is_symlink():
        continue
    backups = profile/"sessionstore-backups"
    if backups.is_symlink():
        raise RuntimeError()
    for file in [profile/"sessionstore.jsonlz4",profile/"sessionstore.js",*backups.glob("*.jsonlz4*")]:
        file.unlink(missing_ok=True)
if any(running()):
    raise RuntimeError()
windows = subprocess.check_output(["wmctrl","-lx"]).splitlines()
for line in windows:
    if line.split()[2].lower() not in (b"xfdesktop.xfdesktop",b"xfce4-panel.xfce4-panel"):
        raise RuntimeError()
PY
${clearSelections}
`

export const openSiteSettings =
  "setsid -f x-www-browser --new-tab about:preferences#privacy </dev/null >/dev/null 2>&1"
