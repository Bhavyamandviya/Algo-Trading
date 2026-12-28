/** Kept apart from theme.ts so the server-rendered layout can import plain strings. */
export const THEME_KEY = "pd-theme";

/** Runs in <head> before first paint, so a saved dark theme never flashes light. */
export const THEME_SCRIPT = `try{if(localStorage.getItem("${THEME_KEY}")==="dark")document.documentElement.setAttribute("data-theme","dark")}catch(e){}`;
