import { Platform, useWindowDimensions } from "react-native";

/** Wide browser window: the app switches to the desktop layout (sidebar + tables). */
export const DESKTOP_MIN_WIDTH = 1000;

export function useDesktop(): boolean {
  const { width } = useWindowDimensions();
  return Platform.OS === "web" && width >= DESKTOP_MIN_WIDTH;
}
