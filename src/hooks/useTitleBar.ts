import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isMac, isTauri, isWindows, windowControls } from "../native";

/** Whether the top bar stands in for the window's title bar */
export const ownTitleBar = isTauri && (isWindows || isMac);

// Tells the stylesheet where the system draws the window's buttons, so the
// top bar can keep clear of them. On Windows the corner is measured by
// src-tauri/src/titlebar.rs; on macOS the buttons sit at a fixed place on the
// left, which the stylesheet knows.
export function useTitleBar() {
  useEffect(() => {
    if (!ownTitleBar) return;
    const root = document.documentElement;
    root.dataset.titlebar = isMac ? "mac" : "windows";
    if (!isWindows) return;

    const measure = () =>
      windowControls()
        .then((controls) => {
          root.style.setProperty("--window-controls-width", `${controls.width}px`);
          root.style.setProperty("--window-overhang", `${controls.overhang}px`);
          root.toggleAttribute("data-maximized", controls.maximized);
        })
        .catch((err) => console.error("Failed to measure the window buttons:", err));
    measure();
    // Maximizing and moving to a screen with another scale both resize the page
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
}

/** The top bar covers the window's top edge, so resizing from it starts here */
export function resizeWindowFromTop() {
  getCurrentWindow()
    .startResizeDragging("North")
    .catch((err) => console.error("Failed to resize the window:", err));
}
