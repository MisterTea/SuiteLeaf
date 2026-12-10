import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme, type ThemeMode } from "./theme";

const THEME_LABELS: Record<ThemeMode, string> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};

/** Compact header button cycling System → Dark → Light theme. */
export function ThemeToggleButton() {
  const { mode, isDark, toggleTheme } = useTheme();
  const label = `Theme: ${THEME_LABELS[mode]} (click to switch)`;
  return (
    <button
      type="button"
      className="sidebar-icon-button"
      aria-label={label}
      title={label}
      onClick={toggleTheme}
    >
      {mode === "system" ? (
        <Monitor size={18} aria-hidden="true" />
      ) : isDark ? (
        <Moon size={18} aria-hidden="true" />
      ) : (
        <Sun size={18} aria-hidden="true" />
      )}
    </button>
  );
}
