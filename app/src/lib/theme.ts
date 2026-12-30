import { useColorScheme } from "react-native";

// Cacao palette: roasted-bean browns with a muted green/red pair for inflow/outflow.
const light = {
  bg: "#F7F3EF",
  card: "#FFFFFF",
  text: "#2A1B12",
  muted: "#7D6B60",
  border: "#E6DDD5",
  brand: "#6B3E26",
  brandText: "#FFFFFF",
  positive: "#2E7D4F",
  negative: "#B3261E",
  warning: "#A15C00",
  chip: "#EFE7E0",
};

const dark: typeof light = {
  bg: "#15100D",
  card: "#211915",
  text: "#F3EAE3",
  muted: "#A8968A",
  border: "#3A2D26",
  brand: "#C98B5E",
  brandText: "#1A120D",
  positive: "#6CC48F",
  negative: "#F2867E",
  warning: "#E3A64B",
  chip: "#2E231D",
};

export type Theme = typeof light;

export function useTheme(): Theme {
  return useColorScheme() === "dark" ? dark : light;
}

export function amountColor(theme: Theme, cents: number) {
  return cents < 0 ? theme.negative : cents > 0 ? theme.positive : theme.muted;
}
