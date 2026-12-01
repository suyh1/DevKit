"""Compare the private Rust adapter with the distribution library on a disposable Xvfb.

xvfb-run -a python3 rust/x11-keyboard/compare.py path/to/libdevkit_x11_keyboard.so
The reference libxkbcommon-x11.so.0 is only a test dependency.
"""

import ctypes as C
import os
import subprocess
import sys


def function(library, name, result, *parameters):
    func = getattr(library, name)
    func.restype = result
    func.argtypes = parameters
    return func


ptr, integer, unsigned = C.c_void_p, C.c_int, C.c_uint32
byte, short = C.c_uint8, C.c_uint16
xkb = C.CDLL("libxkbcommon.so.0")
xcb = C.CDLL("libxcb.so.1")
xlib = C.CDLL("libX11.so.6")
xtest = C.CDLL("libXtst.so.6")
context_new = function(xkb, "xkb_context_new", ptr, integer)
context_unref = function(xkb, "xkb_context_unref", None, ptr)
keymap_unref = function(xkb, "xkb_keymap_unref", None, ptr)
state_unref = function(xkb, "xkb_state_unref", None, ptr)
keycode = function(xkb, "xkb_keymap_key_by_name", unsigned, ptr, C.c_char_p)
key_sym = function(xkb, "xkb_state_key_get_one_sym", unsigned, ptr, unsigned)
key_text = function(xkb, "xkb_state_key_get_utf32", unsigned, ptr, unsigned)
num_layouts = function(xkb, "xkb_keymap_num_layouts", unsigned, ptr)
layout_name = function(xkb, "xkb_keymap_layout_get_name", C.c_char_p, ptr, unsigned)
layout_state = function(xkb, "xkb_state_serialize_layout", unsigned, ptr, integer)
mods_state = function(xkb, "xkb_state_serialize_mods", unsigned, ptr, integer)
mod_active = function(xkb, "xkb_state_mod_name_is_active", integer, ptr, C.c_char_p, integer)
connect = function(xcb, "xcb_connect", ptr, C.c_char_p, C.POINTER(integer))
connection_error = function(xcb, "xcb_connection_has_error", integer, ptr)
disconnect = function(xcb, "xcb_disconnect", None, ptr)
open_display = function(xlib, "XOpenDisplay", ptr, C.c_char_p)
close_display = function(xlib, "XCloseDisplay", integer, ptr)
sync = function(xlib, "XSync", integer, ptr, integer)
lock_group = function(xlib, "XkbLockGroup", integer, ptr, unsigned, unsigned)
lock_mods = function(xlib, "XkbLockModifiers", integer, ptr, unsigned, unsigned, unsigned)
latch_mods = function(xlib, "XkbLatchModifiers", integer, ptr, unsigned, unsigned, unsigned)
fake_key = function(xtest, "XTestFakeKeyEvent", integer, ptr, unsigned, integer, C.c_ulong)


class Adapter:
    def __init__(self, filename):
        lib = self.lib = C.CDLL(filename)
        self.setup = function(lib, "xkb_x11_setup_xkb_extension", integer, ptr, short,
                              short, integer, C.POINTER(short), C.POINTER(short),
                              C.POINTER(byte), C.POINTER(byte))
        self.device = function(lib, "xkb_x11_get_core_keyboard_device_id", integer, ptr)
        self.keymap = function(lib, "xkb_x11_keymap_new_from_device", ptr, ptr, ptr, integer, integer)
        self.state = function(lib, "xkb_x11_state_new_from_device", ptr, ptr, ptr, integer)

    def negotiate(self, conn, major, minor, flags):
        outputs = [short(99), short(98), byte(97), byte(96)]
        result = self.setup(conn, major, minor, flags, *(C.byref(v) for v in outputs))
        return (result, *(v.value for v in outputs))


def snapshot(api, conn, context):
    device = api.device(conn)
    assert 0 <= device <= 127
    mapping = api.keymap(context, conn, device, 0)
    assert mapping, "failed to load the X server keymap"
    try:
        assert not api.state(mapping, conn, -1)
        assert not api.state(mapping, conn, 256)
        state = api.state(mapping, conn, device)
        assert state
        try:
            keys = [keycode(mapping, key) for key in (b"AD01", b"AD06", b"AE03", b"AC11", b"RALT")]
            assert all(8 <= key <= 255 for key in keys)
            return {
                "device": device,
                "layouts": [layout_name(mapping, i) for i in range(num_layouts(mapping))],
                "groups": [layout_state(state, component) for component in (16, 32, 64, 128)],
                # The X11 protocol's eight real modifiers drive winit. Virtual modifier
                # indices belong to each compiled keymap and are resolved by name.
                "modifiers": [mods_state(state, component) & 255 for component in (1, 2, 4, 8)],
                "named_modifiers": [mod_active(state, name, 8) for name in
                                    (b"Shift", b"Lock", b"Control", b"Mod1", b"Mod2", b"Mod4", b"Mod5")],
                "keys": [(key, key_sym(state, key), key_text(state, key)) for key in keys],
                "lookup": [(key_sym(state, key), key_text(state, key)) for key in range(8, 256)],
            }
        finally:
            state_unref(state)
    finally:
        keymap_unref(mapping)


def run():
    reference = Adapter("libxkbcommon-x11.so.0")
    candidate = Adapter(os.path.abspath(sys.argv[1]))
    assert not candidate.setup(None, 1, 0, 0, None, None, None, None)
    assert candidate.device(None) == -1
    assert not candidate.keymap(None, None, 0, 0)
    assert not candidate.state(None, None, 0)
    failed = connect(b"invalid-display-name", None)
    assert failed and connection_error(failed)
    try:
        assert candidate.device(failed) == -1
        assert not candidate.setup(failed, 1, 2, 0, None, None, None, None)
    finally:
        disconnect(failed)

    conn = connect(None, None)
    display = open_display(None)
    context = context_new(0)
    assert conn and not connection_error(conn) and display and context
    try:
        for params in [(1, 2, 0), (255, 0, 0), (1, 0, 42)]:
            assert reference.negotiate(conn, *params) == candidate.negotiate(conn, *params)
        for api in (reference, candidate):
            assert api.setup(conn, 1, 0, 0, None, None, None, None) == 1
            for device, flags in [(-1, 0), (128, 0), (3, 99)]:
                assert not api.keymap(context, conn, device, flags)
        core_keyboard = 0x100

        def compare(label):
            expected = snapshot(reference, conn, context)
            actual = snapshot(candidate, conn, context)
            for field, value in expected.items():
                assert actual[field] == value, (label, field, actual[field], value)
            assert not connection_error(conn), "adapter must leave the caller connection usable"
            return actual

        subprocess.run(["setxkbmap", "-layout", "us,de", "-variant", "intl,", "-option", ""], check=True)
        initial = compare("US international and German")
        assert len(initial["layouts"]) == 2
        assert lock_group(display, core_keyboard, 1)
        sync(display, 0)
        german = compare("locked German group")
        assert german["groups"][3] == 1 and german["keys"] != initial["keys"]
        right_alt = german["keys"][4][0]
        assert fake_key(display, right_alt, 1, 0)
        sync(display, 0)
        assert compare("German AltGr")["keys"][0][2] == ord("@")
        assert fake_key(display, right_alt, 0, 0)
        sync(display, 0)
        assert lock_mods(display, core_keyboard, 2, 2)
        assert latch_mods(display, core_keyboard, 4, 4)
        sync(display, 0)
        latched = compare("Caps Lock and latched Control")["modifiers"]
        assert latched[1] & 4 and latched[2] & 2
        assert fake_key(display, 50, 1, 0)  # Xvfb evdev Left Shift
        sync(display, 0)
        assert compare("pressed Shift")["modifiers"][0] & 1
        assert fake_key(display, 50, 0, 0)
        sync(display, 0)
        subprocess.run(["setxkbmap", "-layout", "fr", "-variant", "", "-option", ""], check=True)
        french = compare("live keymap replacement")
        assert len(french["layouts"]) == 1 and french["keys"] != initial["keys"]
        print("XKB adapter matches reference for version negotiation, keymaps, modifiers, groups and live layout replacement.")
    finally:
        context_unref(context)
        close_display(display)
        disconnect(conn)


if __name__ == "__main__":
    run()
