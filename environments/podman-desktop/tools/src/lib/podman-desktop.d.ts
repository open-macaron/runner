// What Podman Desktop's preload exposes on window and the tools call in the page
// (podman-desktop/podman-desktop: packages/preload/src/index.ts).
export {};

declare global {
  interface Window {
    getConfigurationValue<T>(key: string): Promise<T | undefined>;
    updateConfigurationValue(key: string, value: unknown): Promise<void>;
    // The colors of a theme, as the renderer sets them on :root (ColorsStyle.svelte).
    listColors(themeId: string): Promise<{ id: string; value: string; cssVar: string }[]>;
  }
}
