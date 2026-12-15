export const STYLE_KEY = "dormitory-page-styles-v1";
export const MOTION_KEY = "dormitory-collage-paused-v1";
export const STYLES = ["standard", "bare", "cachemonet"];

export function pageKey(pathname) {
  return (pathname || "/").split(/[?#]/)[0].replace(/\/+$/, "") || "/";
}

export function readStyles(serialized) {
  try {
    const parsed = JSON.parse(serialized);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        ([path, style]) =>
          path.startsWith("/") &&
          !path.startsWith("//") &&
          STYLES.includes(style),
      ),
    );
  } catch {
    return {};
  }
}

export function styleFor(settings, pathname) {
  const value = settings[pageKey(pathname)];
  return STYLES.includes(value) ? value : "standard";
}
