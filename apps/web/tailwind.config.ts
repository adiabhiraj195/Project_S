import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#07090e",
        surface: "#0e121b",
        surfaceElevated: "#151b28",
        surfaceHover: "#1b2333",
        borderSubtle: "#242e42",
        borderStrong: "#384663",
        accent: "#e5a94c",
        accentHover: "#f2be6a",
        accentMuted: "#9e7130",
      },
      fontFamily: {
        sans: [
          "Inter",
          "Plus Jakarta Sans",
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "Roboto",
          "sans-serif",
        ],
        editorial: ["Newsreader", "Iowan Old Style", "Palatino Linotype", "Georgia", "serif"],
        mono: [
          "JetBrains Mono",
          "SF Mono",
          "ui-monospace",
          "SFMono-Regular",
          "Menlo",
          "monospace",
        ],
      },
      boxShadow: {
        card: "0 1px 2px rgba(0, 0, 0, 0.4), 0 8px 24px -12px rgba(0, 0, 0, 0.55)",
        elevated: "0 10px 30px -10px rgba(0, 0, 0, 0.7), 0 1px 0 rgba(255, 255, 255, 0.04) inset",
      },
    },
  },
  plugins: [],
};

export default config;
