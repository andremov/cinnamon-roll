//! Lets the page draw the title bar while the system keeps drawing the
//! minimize, maximize and close buttons.
//!
//! macOS does this from `titleBarStyle` in tauri.conf.json. Tauri has no
//! equivalent on Windows, so this file does it with a custom window frame:
//! the title bar is taken out of the non-client area, the window frame is
//! extended back over the strip where the buttons sit so the system still
//! draws them, and a hole is cut in the webview there so they show through
//! and get the mouse. Linux keeps its normal title bar.

use serde::Serialize;
use tauri::WebviewWindow;

/// The corner the system draws its buttons in, in CSS pixels. All zero when
/// the window has a normal title bar.
#[derive(Default, Serialize)]
pub struct WindowControls {
    width: f64,
    height: f64,
    maximized: bool,
    /// How much of the page's top is off the screen, in CSS pixels. Only a
    /// maximized window has any.
    overhang: f64,
}

#[tauri::command]
pub fn window_controls(window: WebviewWindow) -> WindowControls {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        return imp::controls(hwnd);
    }
    let _ = window;
    WindowControls::default()
}

/// Matches the strip behind the system's buttons to the app's theme.
/// `color` is the top bar's colour as 0xRRGGBB; `dark` asks for light glyphs.
#[tauri::command]
pub fn set_title_bar_theme(window: WebviewWindow, color: u32, dark: bool) {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        imp::set_theme(hwnd, color, dark);
    }
    let _ = (window, color, dark);
}

pub fn install(window: &WebviewWindow) {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        imp::install(hwnd);
    }
    let _ = window;
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::mem::size_of;

    use windows::core::BOOL;
    use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
    use windows::Win32::Graphics::Dwm::{
        DwmDefWindowProc, DwmExtendFrameIntoClientArea, DwmGetWindowAttribute, DwmSetWindowAttribute,
        DWMWA_CAPTION_BUTTON_BOUNDS, DWMWA_CAPTION_COLOR, DWMWA_USE_IMMERSIVE_DARK_MODE,
    };
    use windows::Win32::Graphics::Gdi::{
        CombineRgn, CreateRectRgn, DeleteObject, FillRect, GetStockObject, MapWindowPoints, SetWindowRgn,
        BLACK_BRUSH, HBRUSH, HDC, RGN_DIFF,
    };
    use windows::Win32::UI::Controls::MARGINS;
    use windows::Win32::UI::HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi};
    use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClientRect, GetWindow, GetWindowLongW, GetWindowRect, IsZoomed, SetWindowPos, GWL_STYLE, GW_CHILD,
        GW_HWNDNEXT, NCCALCSIZE_PARAMS, SM_CXPADDEDBORDER, SM_CYCAPTION, SM_CYSIZEFRAME, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WM_ACTIVATE, WM_DPICHANGED, WM_ERASEBKGND,
        WM_NCCALCSIZE, WM_NCHITTEST, WM_NCMOUSELEAVE, WM_NCMOUSEMOVE, WM_NCXBUTTONDBLCLK, WM_SIZE, WS_CAPTION,
    };

    use super::WindowControls;

    const SUBCLASS_ID: usize = 0x5354_5244;
    /// The top bar of the default theme (`--color-panel` in src/styles/app.css),
    /// as 0xRRGGBB. The page sets its own theme's colour once it has loaded.
    const DEFAULT_BAR_COLOR: u32 = 0x00D8_D8D2;

    /// Glyphs light or dark, on the bar's own colour (the colour needs Windows 11)
    pub fn set_theme(hwnd: HWND, color: u32, dark: bool) {
        let dark = BOOL(dark as i32);
        // The system wants 0x00BBGGRR
        let color = COLORREF(((color & 0xFF) << 16) | (color & 0xFF00) | ((color >> 16) & 0xFF));
        unsafe {
            let _ = DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, &dark as *const _ as *const c_void, 4);
            let _ = DwmSetWindowAttribute(hwnd, DWMWA_CAPTION_COLOR, &color as *const _ as *const c_void, 4);
        }
    }

    pub fn install(hwnd: HWND) {
        unsafe {
            set_theme(hwnd, DEFAULT_BAR_COLOR, false);

            let _ = SetWindowSubclass(hwnd, Some(subclass_proc), SUBCLASS_ID, 0);
            extend_frame(hwnd);
            // Makes the window ask for its frame again, now that we answer
            let _ = SetWindowPos(
                hwnd,
                None,
                0,
                0,
                0,
                0,
                SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
            );
            cut_hole(hwnd);
        }
    }

    pub fn controls(hwnd: HWND) -> WindowControls {
        unsafe {
            let Some(hole) = button_area(hwnd) else {
                return WindowControls::default();
            };
            let scale = GetDpiForWindow(hwnd).max(96) as f64 / 96.0;
            let maximized = IsZoomed(hwnd).as_bool();
            WindowControls {
                width: (hole.right - hole.left) as f64 / scale,
                height: (hole.bottom - hole.top) as f64 / scale,
                maximized,
                overhang: if maximized { frame_thickness(hwnd) as f64 / scale } else { 0.0 },
            }
        }
    }

    /// False in fullscreen, where the window has no frame or buttons at all
    unsafe fn has_title_bar(hwnd: HWND) -> bool {
        GetWindowLongW(hwnd, GWL_STYLE) as u32 & WS_CAPTION.0 == WS_CAPTION.0
    }

    /// The thickness of the resize border, which a maximized window hangs
    /// off each edge of the screen
    unsafe fn frame_thickness(hwnd: HWND) -> i32 {
        let dpi = GetDpiForWindow(hwnd);
        GetSystemMetricsForDpi(SM_CYSIZEFRAME, dpi) + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi)
    }

    unsafe fn extend_frame(hwnd: HWND) {
        let dpi = GetDpiForWindow(hwnd);
        let margins = MARGINS {
            cyTopHeight: GetSystemMetricsForDpi(SM_CYCAPTION, dpi) + frame_thickness(hwnd),
            ..Default::default()
        };
        let _ = DwmExtendFrameIntoClientArea(hwnd, &margins);
    }

    /// The rectangle holding the system's buttons, in client coordinates. It
    /// runs to the top and right edges so no sliver of page is left around them.
    unsafe fn button_area(hwnd: HWND) -> Option<RECT> {
        if !has_title_bar(hwnd) {
            return None;
        }
        // Relative to the window's top-left corner
        let mut bounds = RECT::default();
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CAPTION_BUTTON_BOUNDS,
            &mut bounds as *mut _ as *mut c_void,
            size_of::<RECT>() as u32,
        )
        .ok()?;
        let (mut window, mut client) = (RECT::default(), RECT::default());
        GetWindowRect(hwnd, &mut window).ok()?;
        GetClientRect(hwnd, &mut client).ok()?;
        let mut origin = [POINT::default()];
        MapWindowPoints(Some(hwnd), None, &mut origin);
        let left = bounds.left - (origin[0].x - window.left);
        let bottom = bounds.bottom - (origin[0].y - window.top);
        (bounds.right > bounds.left && bottom > 0).then_some(RECT {
            left,
            top: 0,
            right: client.right,
            bottom,
        })
    }

    /// Clips the webview so it does not cover the buttons
    unsafe fn cut_hole(hwnd: HWND) {
        let hole = button_area(hwnd);
        let mut child = GetWindow(hwnd, GW_CHILD);
        while let Ok(webview) = child {
            // The region is in the child's own coordinates
            let mut offset = [POINT::default()];
            MapWindowPoints(Some(webview), Some(hwnd), &mut offset);
            match hole {
                Some(hole) => {
                    let region = CreateRectRgn(0, 0, i16::MAX as i32, i16::MAX as i32);
                    let cut = CreateRectRgn(
                        hole.left - offset[0].x,
                        hole.top - offset[0].y,
                        hole.right - offset[0].x,
                        hole.bottom - offset[0].y,
                    );
                    CombineRgn(Some(region), Some(region), Some(cut), RGN_DIFF);
                    let _ = DeleteObject(cut.into());
                    // The system owns the region from here
                    SetWindowRgn(webview, Some(region), true);
                }
                None => {
                    SetWindowRgn(webview, None, true);
                }
            }
            child = GetWindow(webview, GW_HWNDNEXT);
        }
    }

    unsafe extern "system" fn subclass_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _id: usize,
        _data: usize,
    ) -> LRESULT {
        match msg {
            // Hovering and clicking the buttons is the system's job too
            WM_NCHITTEST | WM_NCMOUSELEAVE | WM_NCMOUSEMOVE..=WM_NCXBUTTONDBLCLK => {
                let mut result = LRESULT(0);
                if DwmDefWindowProc(hwnd, msg, wparam, lparam, &mut result).as_bool() {
                    return result;
                }
                DefSubclassProc(hwnd, msg, wparam, lparam)
            }
            // Keep the side and bottom borders, and give the title bar's
            // height to the page. The page has to start at the window's very
            // top, or DwmDefWindowProc stops finding the buttons. In a
            // maximized window that is off the screen, so the page leaves the
            // overhang empty (see src/hooks/useTitleBar.ts).
            WM_NCCALCSIZE if wparam.0 != 0 && has_title_bar(hwnd) => {
                let params = &mut *(lparam.0 as *mut NCCALCSIZE_PARAMS);
                let top = params.rgrc[0].top;
                let result = DefSubclassProc(hwnd, msg, wparam, lparam);
                params.rgrc[0].top = top;
                result
            }
            // The extended frame only shows through black
            WM_ERASEBKGND => {
                let mut client = RECT::default();
                let _ = GetClientRect(hwnd, &mut client);
                FillRect(HDC(wparam.0 as *mut c_void), &client, HBRUSH(GetStockObject(BLACK_BRUSH).0));
                LRESULT(1)
            }
            WM_SIZE | WM_DPICHANGED => {
                let result = DefSubclassProc(hwnd, msg, wparam, lparam);
                extend_frame(hwnd);
                cut_hole(hwnd);
                result
            }
            WM_ACTIVATE => {
                let result = DefSubclassProc(hwnd, msg, wparam, lparam);
                extend_frame(hwnd);
                result
            }
            _ => DefSubclassProc(hwnd, msg, wparam, lparam),
        }
    }
}
