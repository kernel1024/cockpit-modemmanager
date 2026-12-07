# Cockpit ModemManager

![Vibecoded](https://img.shields.io/badge/vibecoded-100%25-yellowgreen)

Simple, stateless, and build-free Cockpit extension for ModemManager integration. 
For checking modem status, radio diagnostics, SMS and interactive USSD.

## Install

Requires Cockpit, a running ModemManager with a supported modem, and GNU
make/install. NetworkManager can continue to manage mobile broadband data
connections. No npm, frontend build step, Python backend, custom daemon,
database, or third-party web service is needed. A modern browser is required.

```sh
make test          # optional; Node.js needed for tests only
sudo make install
```

Refresh Cockpit (or log out and back in if the menu does not appear).
Open **Tools → Mobile broadband** and enable Cockpit administrative access.
The D-Bus connection requires administrative access and uses Cockpit's
existing authentication. No extra Polkit permissions are installed.

```sh
sudo make uninstall
```

Installation and removal use the same list of UI files under
`/usr/local/share/cockpit/modemmanager/`. Neither operation modifies modem
configuration, stored messages, APNs or network connections. `PREFIX` and
`DESTDIR` can be overridden for packaging. Running install again is enough to
upgrade.

## Features

- Automatic discovery and selection of multiple modems.
- Modem state, network registration, access technology, signal quality,
  ports/protocols, firmware, SIM operator, configured band IDs and data bearers.
- Modem maintenance: restart radio (disable, wait two seconds, enable), or reboot
  the modem (reset, not factory reset). Both require confirmation and interrupt
  active connections. These actions require systemd and mmcli on the host.
- Extended radio measurements (RSRP/RSRQ/RSSI/SNR and others) when exposed.
  The two signal buttons set ModemManager's shared polling rate to 5 or 0
  seconds. Opening the UI does not change it. This setting is not automatically
  restored on close; other clients may be affected.
- List text SMS, send Unicode messages, show modem message state and delete
  individual messages. A send or delete requires explicit confirmation.
  ModemManager handles encoding and multipart messages; operator charges may
  apply. The UI shows characters, not an estimated segment count. Sending
  completion is not proof of delivery. Failed sends are not retried automatically.
- SMS list filters for all, incoming, outgoing and unknown direction, with counts.
  Optional grouping uses the exact sender/recipient reported by the modem.
  Delete all requires confirmation and deletes the currently listed messages on
  the selected modem, including those hidden by a filter. New arrivals are not
  included; individual failures are reported and the list is refreshed.
- Interactive USSD: Initiate, Respond and Cancel, with session state and a
  local transcript. Unsolicited network notification/request properties are
  displayed when they change. ModemManager and the carrier determine available
  features. USSD codes may incur charges or change account settings.
- Automatic five-second refresh and immediate refresh requests on object or
  messaging signals. Unsupported interfaces disable their controls.
- Native light/dark browser color scheme, no external assets.

## Architecture

`cockpit.dbus("org.freedesktop.ModemManager1", {bus:"system", superuser:"require"})`
connects directly to the system bus through Cockpit. Discovery uses
`org.freedesktop.DBus.ObjectManager.GetManagedObjects`; additional object
properties are read through `org.freedesktop.DBus.Properties.GetAll` as needed.
SMS uses Messaging.Create, Sms.Send and Messaging.Delete. USSD uses
Modem.Modem3gpp.Ussd.Initiate/Respond/Cancel. Signal.Setup is only called on
explicit request. No direct AT/MBIM port access. Maintenance alone uses
`cockpit.spawn()` to launch a transient systemd service with `mmcli`, so the
radio re-enable step does not depend on the browser connection. The fixed shell
sequence uses only a validated ModemManager object path. The unit is named
`cockpit-modemmanager-maintenance-N` and is shared by both maintenance actions
for that modem index. Check `journalctl -u cockpit-modemmanager-maintenance-N`
for failures. A failed disable still attempts re-enable; a failed action is
not automatically retried. Reconnection is managed by NetworkManager, not
assured by a successful command. If the device reappears under another index,
select it again; if it remains disabled, use an alternate management connection.
All text from the modem is inserted using textContent, not innerHTML.

Apart from the radio restart action, the extension does not enable/disable
modems, change SIM PINs, connect/disconnect
bearers, configure APNs or change routes. Leave these to NetworkManager/mmcli.

## First-build limitations

- Tested with a mocked Cockpit D-Bus service and not yet against real hardware.
- No separate database or persistent inbox. Only SMS objects currently exposed
  by ModemManager are shown. Binary SMS are indicated but not decoded. There is
  no independent unread flag, delivery-report request control or automatic resend.
- USSD replies and unsent drafts are held in browser memory only, separately for
  each modem object path. Reloading clears them. Closing the page does not cancel
  an active network session. During an outstanding D-Bus command, the UI waits
  for the result/timeout before allowing another command, including Cancel.
- No history graphs or decoded LTE serving-cell bands. The band IDs shown are
  the modem's configured bands, not necessarily the serving band. Signal fields
  may be cached or unavailable, and bearer IP values are ModemManager's reported
  configuration rather than a live inspection of NetworkManager interfaces.
- If the Cockpit D-Bus channel closes, reload the page after resolving the cause.
- SMS and USSD may be unavailable even on otherwise working MBIM modems,
  depending on firmware, network registration and operator support.

## Tests

```sh
make test                       # Node.js syntax checks and unit tests
python3 tests/test_browser.py   # optional: Playwright and Chromium
```

The browser test substitutes a local simulated modem. It never uses a real
Cockpit connection or sends real messages. A separate install/uninstall check
can use `make install DESTDIR=/tmp/staging` and the matching uninstall command.

## API references

- https://docs.cockpit-project.org/cockpit-guide/main/guide/cockpit-dbus.html
- https://www.freedesktop.org/software/ModemManager/doc/latest/ModemManager/
