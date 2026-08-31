#!/usr/bin/gjs -m

import Atspi from 'gi://Atspi?version=2.0';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';

import { sendPasteChord } from './portal-paste-chord.js';

const BUS_NAME = 'org.freedesktop.portal.Desktop';
const PORTAL_PATH = '/org/freedesktop/portal/desktop';
const REQUEST_INTERFACE = 'org.freedesktop.portal.Request';
const SESSION_INTERFACE = 'org.freedesktop.portal.Session';
const KEYBOARD = 1;

const portalXml = `
<node>
  <interface name="org.freedesktop.portal.RemoteDesktop">
    <method name="CreateSession">
      <arg type="a{sv}" direction="in"/>
      <arg type="o" direction="out"/>
    </method>
    <method name="SelectDevices">
      <arg type="o" direction="in"/>
      <arg type="a{sv}" direction="in"/>
      <arg type="o" direction="out"/>
    </method>
    <method name="Start">
      <arg type="o" direction="in"/>
      <arg type="s" direction="in"/>
      <arg type="a{sv}" direction="in"/>
      <arg type="o" direction="out"/>
    </method>
    <method name="NotifyKeyboardKeycode">
      <arg type="o" direction="in"/>
      <arg type="a{sv}" direction="in"/>
      <arg type="i" direction="in"/>
      <arg type="u" direction="in"/>
    </method>
  </interface>
</node>`;

const PortalProxy = Gio.DBusProxy.makeProxyWrapper(portalXml);
const portal = await new Promise((resolve, reject) => {
  new PortalProxy(
    Gio.DBus.session,
    BUS_NAME,
    PORTAL_PATH,
    (proxy, error) => (error ? reject(error) : resolve(proxy)),
  );
});

const input = new Gio.DataInputStream({
  base_stream: new GioUnix.InputStream({ fd: 0, close_fd: false }),
});
const decoder = new TextDecoder();
let sessionHandle;

const token = () =>
  `humm_${GLib.uuid_string_random().replaceAll('-', '_')}`;

const variant = (type, value) => new GLib.Variant(type, value);
const unpack = (value) =>
  value instanceof GLib.Variant ? value.deepUnpack() : value;

const requestPath = (requestToken) => {
  const sender = Gio.DBus.session
    .get_unique_name()
    .slice(1)
    .replaceAll('.', '_');
  return `/org/freedesktop/portal/desktop/request/${sender}/${requestToken}`;
};

const portalRequest = (method, args, requestToken) =>
  new Promise((resolve, reject) => {
    const expectedPath = requestPath(requestToken);
    let settled = false;
    const finish = (callback) => {
      if (settled) return;
      settled = true;
      Gio.DBus.session.signal_unsubscribe(subscription);
      callback();
    };
    const subscription = Gio.DBus.session.signal_subscribe(
      BUS_NAME,
      REQUEST_INTERFACE,
      'Response',
      expectedPath,
      null,
      Gio.DBusSignalFlags.NONE,
      (_connection, _sender, _path, _interface, _signal, parameters) => {
        const [response, results] = parameters.deepUnpack();
        finish(() => {
          if (response === 0) resolve(results);
          else reject(new Error('Portal request was denied'));
        });
      },
    );

    portal[method](...args).then(
      ([returnedPath]) => {
        if (returnedPath !== expectedPath) {
          finish(() => reject(new Error('Unexpected portal request path')));
        }
      },
      () => finish(() => reject(new Error('Portal request failed'))),
    );
  });

const closeSession = async () => {
  const current = sessionHandle;
  sessionHandle = undefined;
  if (!current) return;

  try {
    await Gio.DBus.session.call(
      BUS_NAME,
      current,
      SESSION_INTERFACE,
      'Close',
      null,
      null,
      Gio.DBusCallFlags.NONE,
      -1,
      null,
    );
  } catch {
    // The portal also closes the session when this helper disconnects.
  }
};

const prepare = async () => {
  if (sessionHandle) return;

  const createRequestToken = token();
  const createResults = await portalRequest(
    'CreateSessionAsync',
    [
      {
        handle_token: variant('s', createRequestToken),
        session_handle_token: variant('s', token()),
      },
    ],
    createRequestToken,
  );
  sessionHandle = unpack(createResults.session_handle);

  try {
    const selectRequestToken = token();
    await portalRequest(
      'SelectDevicesAsync',
      [
        sessionHandle,
        {
          handle_token: variant('s', selectRequestToken),
          types: variant('u', KEYBOARD),
          persist_mode: variant('u', 1),
        },
      ],
      selectRequestToken,
    );

    const startRequestToken = token();
    const startResults = await portalRequest(
      'StartAsync',
      [
        sessionHandle,
        '',
        { handle_token: variant('s', startRequestToken) },
      ],
      startRequestToken,
    );
    const devices = unpack(startResults.devices);
    if ((devices & KEYBOARD) === 0) {
      throw new Error('Keyboard permission was not granted');
    }
  } catch (error) {
    await closeSession();
    throw error;
  }
};

const notifyKeycode = (keycode, state) =>
  portal.NotifyKeyboardKeycodeAsync(sessionHandle, {}, keycode, state);

const activeApplicationName = () => {
  try {
    if (!Atspi.is_initialized()) Atspi.init();
    const desktop = Atspi.get_desktop(0);

    for (let appIndex = 0; appIndex < desktop.get_child_count(); appIndex += 1) {
      try {
        const application = desktop.get_child_at_index(appIndex);
        for (
          let windowIndex = 0;
          windowIndex < application.get_child_count();
          windowIndex += 1
        ) {
          const window = application.get_child_at_index(windowIndex);
          if (window.get_state_set().contains(Atspi.StateType.ACTIVE)) {
            return application.get_name() || undefined;
          }
        }
      } catch {
        // An inaccessible application must not block clipboard delivery.
      }
    }
  } catch {
    // Unknown targets use the normal clipboard accelerator.
  }

  return undefined;
};

const paste = () => {
  if (!sessionHandle) throw new Error('Portal session is not ready');

  return sendPasteChord(notifyKeycode, activeApplicationName());
};

const respond = (id, status) => print(JSON.stringify({ id, status }));
const readLine = () =>
  new Promise((resolve, reject) => {
    input.read_line_async(
      GLib.PRIORITY_DEFAULT,
      null,
      (stream, result) => {
        try {
          const [bytes] = stream.read_line_finish(result);
          resolve(bytes);
        } catch (error) {
          reject(error);
        }
      },
    );
  });

while (true) {
  const bytes = await readLine();
  if (bytes === null) break;
  const line = decoder.decode(bytes);

  let request;
  try {
    request = JSON.parse(line);
  } catch {
    continue;
  }
  if (!Number.isSafeInteger(request.id)) continue;

  try {
    if (request.command === 'prepare') {
      await prepare();
      respond(request.id, 'ready');
    } else if (request.command === 'paste') {
      await paste();
      respond(request.id, 'pasted');
    } else {
      respond(request.id, 'error');
    }
  } catch {
    respond(request.id, 'error');
  }
}

await closeSession();
