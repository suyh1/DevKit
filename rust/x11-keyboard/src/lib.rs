//! Private Linux adapter for the four X11 keyboard functions winit dynamically loads.
//! The window system owns the XCB connection. The returned keymap and state belong
//! to the caller and use the same system libxkbcommon ABI as its other keyboard calls.

use std::ffi::{c_char, c_int, c_void};
use std::fmt::Write;
use std::panic::catch_unwind;
use std::ptr;

use kbvm::Keysym;
use kbvm::xkb::x11::KbvmX11Ext;
use x11rb::connection::RequestConnection;
use x11rb::protocol::xkb::{ConnectionExt, X11_EXTENSION_NAME};
use x11rb::xcb_ffi::XCBConnection;

#[link(name = "xcb")]
unsafe extern "C" {
    fn xcb_connection_has_error(connection: *mut c_void) -> c_int;
}

#[link(name = "xkbcommon")]
unsafe extern "C" {
    fn xkb_keymap_new_from_buffer(
        context: *mut c_void,
        buffer: *const c_char,
        length: usize,
        format: c_int,
        flags: c_int,
    ) -> *mut c_void;
    fn xkb_state_new(keymap: *mut c_void) -> *mut c_void;
    fn xkb_state_update_mask(
        state: *mut c_void,
        pressed: u32,
        latched: u32,
        locked: u32,
        pressed_group: u32,
        latched_group: u32,
        locked_group: u32,
    ) -> u32;
}

// SAFETY: every caller has the same contract as the XKB C API: a non-null XCB
// pointer stays live until this call returns. No wrapper is retained between calls.
unsafe fn borrow_connection(raw: *mut c_void) -> Option<XCBConnection> {
    if raw.is_null() {
        return None;
    }
    // SAFETY: xcb_connect may return a non-null error sentinel without any
    // setup data. Reject it before x11rb tries to parse the X server's setup.
    if unsafe { xcb_connection_has_error(raw) } != 0 {
        return None;
    }
    // SAFETY: do not disconnect the caller's XCB connection on success or error.
    unsafe { XCBConnection::from_raw_xcb_connection(raw, false).ok() }
}

/// # Safety
/// The connection must be live. Each non-null output must be writable and aligned.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn xkb_x11_setup_xkb_extension(
    raw: *mut c_void,
    major: u16,
    minor: u16,
    flags: c_int,
    major_out: *mut u16,
    minor_out: *mut u16,
    event_out: *mut u8,
    error_out: *mut u8,
) -> c_int {
    let result = catch_unwind(|| {
        if flags != 0 {
            return None;
        }
        // SAFETY: connection validity is required by the C caller.
        let conn = unsafe { borrow_connection(raw) }?;
        let info = conn.extension_information(X11_EXTENSION_NAME).ok()??;
        // Negotiate the caller's version. KbvmX11Ext's convenience setup requests 1.0.
        let version = conn.xkb_use_extension(major, minor).ok()?.reply().ok()?;
        if !version.supported {
            return None;
        }
        Some((
            version.server_major,
            version.server_minor,
            info.first_event,
            info.first_error,
        ))
    });
    let Ok(Some((major, minor, event, error))) = result else {
        return 0;
    };
    // SAFETY: all four nullable outputs are supplied by the caller. As in libxkbcommon,
    // an unsuccessful negotiation leaves every output unchanged.
    unsafe {
        if !major_out.is_null() {
            major_out.write(major);
        }
        if !minor_out.is_null() {
            minor_out.write(minor);
        }
        if !event_out.is_null() {
            event_out.write(event);
        }
        if !error_out.is_null() {
            error_out.write(error);
        }
    }
    1
}

/// # Safety
/// A non-null pointer must identify a live XCB connection.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn xkb_x11_get_core_keyboard_device_id(raw: *mut c_void) -> i32 {
    catch_unwind(|| {
        // SAFETY: the caller owns the connection throughout this call.
        unsafe { borrow_connection(raw) }?
            .get_xkb_core_device_id()
            .ok()
            .map(i32::from)
    })
    .ok()
    .flatten()
    .unwrap_or(-1)
}

/// # Safety
/// Non-null context and connection pointers must be valid system XKB/XCB objects.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn xkb_x11_keymap_new_from_device(
    context: *mut c_void,
    raw: *mut c_void,
    device: i32,
    flags: c_int,
) -> *mut c_void {
    catch_unwind(|| {
        if context.is_null() || flags != 0 || !(0..=127).contains(&device) {
            return None;
        }
        // SAFETY: see the caller's context/connection lifetime contract above.
        let conn = unsafe { borrow_connection(raw) }?;
        let keymap = conn.get_xkb_keymap(device as u16).ok()?;
        let text = portable_keysyms(&keymap.format().to_string());
        // SAFETY: format 1 is XKB_KEYMAP_FORMAT_TEXT_V1. The buffer remains
        // valid for compilation; libxkbcommon retains neither buffer nor connection.
        Some(unsafe {
            xkb_keymap_new_from_buffer(context, text.as_ptr().cast(), text.len(), 1, flags)
        })
    })
    .ok()
    .flatten()
    .unwrap_or(ptr::null_mut())
}

// The running X server sent numeric keysyms. kbvm's serializer prints modern
// symbolic names (e.g. SSHARP for U+1E9E), which an older libxkbcommon text
// compiler may silently replace with NoSymbol. Keep the X11 wire values in
// symbol lists. Only read lists emitted by the locked kbvm formatter; names of
// keys, types, groups, actions and comments remain exactly as it formatted them.
fn portable_keysyms(keymap: &str) -> String {
    let mut output = String::with_capacity(keymap.len());
    for line in keymap.split_inclusive('\n') {
        if line.trim_start().starts_with("symbols[Group")
            && let Some((prefix, list)) = line.split_once("] = [")
        {
            output.push_str(prefix);
            output.push_str("] = [");
            for part in list.split_inclusive(|c: char| !c.is_ascii_alphanumeric() && c != '_') {
                let token = part.trim_end_matches(|c: char| !c.is_ascii_alphanumeric() && c != '_');
                if let Some(Keysym(value)) = Keysym::from_str(token)
                    && value >= 10
                {
                    // The XKB grammar reserves numbers 0 through 9 for digit keys.
                    write!(output, "0x{value:x}").expect("writing to a String");
                } else {
                    output.push_str(token);
                }
                output.push_str(&part[token.len()..]);
            }
        } else {
            output.push_str(line);
        }
    }
    output
}

/// # Safety
/// Non-null keymap and connection pointers must identify live system XKB/XCB objects.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn xkb_x11_state_new_from_device(
    keymap: *mut c_void,
    raw: *mut c_void,
    device: i32,
) -> *mut c_void {
    catch_unwind(|| {
        if keymap.is_null() || !(0..=255).contains(&device) {
            return None;
        }
        // SAFETY: the caller owns the keymap and connection for this call.
        let conn = unsafe { borrow_connection(raw) }?;
        let values = conn.get_xkb_components(device as u16).ok()?;
        // SAFETY: allocate a system-owned state, with its own keymap reference.
        let state = unsafe { xkb_state_new(keymap) };
        if !state.is_null() {
            // SAFETY: use the six independent masks/groups from XkbGetState,
            // including signed group offsets encoded in the unsigned XKB ABI.
            unsafe {
                xkb_state_update_mask(
                    state,
                    values.mods_pressed.0,
                    values.mods_latched.0,
                    values.mods_locked.0,
                    values.group_pressed.0,
                    values.group_latched.0,
                    values.group_locked.0,
                );
            }
        }
        Some(state)
    })
    .ok()
    .flatten()
    .unwrap_or(ptr::null_mut())
}
