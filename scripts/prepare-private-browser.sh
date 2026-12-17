#!/bin/sh
# Run only in an approved krafty-desktop image or on an idle computer
# during supervised maintenance, with Firefox fully closed.
set -eu
test "$(id -u)" = 0
id -u worker >/dev/null
test -f /usr/lib/firefox-esr/firefox.cfg
test -x /usr/bin/firefox-esr
for tool in x11vnc websockify xsel wmctrl python3 netstat pgrep pkill; do
  command -v "$tool" >/dev/null
done
if pgrep -u user -f '^/usr/lib/firefox-esr/' >/dev/null; then exit 1; fi
if test -f /etc/krafty-private-v1; then exit 0; fi
cat >> /usr/lib/firefox-esr/firefox.cfg <<'PREFS'
lockPref("signon.rememberSignons", false);
lockPref("browser.formfill.enable", false);
lockPref("places.history.enabled", false);
lockPref("browser.sessionstore.privacy_level", 2);
lockPref("browser.sessionstore.max_tabs_undo", 0);
lockPref("browser.sessionstore.max_windows_undo", 0);
lockPref("browser.sessionstore.resume_from_crash", false);
lockPref("browser.startup.page", 0);

PREFS
touch /etc/krafty-private-v1
