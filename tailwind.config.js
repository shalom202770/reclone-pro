/** @type {import('tailwindcss').Config} */
const v = (name) => `rgb(var(${name}) / <alpha-value>)`;

module.exports = {
  darkMode: ['class'],
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      // Every colour the interface uses reads a CSS variable, so the light/dark theme only swaps the variables (see index.css).
      colors: {
        white: v('--c-ink'),     // "white" = ink: white on dark, near-black on light. bg-white/5 is a soft tint either way.
        black: v('--c-void'),    // "black" = paper
        scrim: 'rgb(0 0 0 / <alpha-value>)', // modal backdrops stay dark in both themes
        onaccent: '#ffffff',     // text on solid accent / danger buttons
        main: v('--c-main'),
        chrome: v('--c-chrome'),
        side: v('--c-side'),
        modal: v('--c-modal'),
        pop: v('--c-pop'),
        zinc: { 100: v('--c-z100'), 200: v('--c-z200'), 300: v('--c-z300'), 400: v('--c-z400'), 500: v('--c-z500'), 600: v('--c-z600'), 700: v('--c-z700') },
        sky: { 200: v('--c-sky200'), 300: v('--c-sky300'), 400: v('--c-sky400') },
        red: { 200: v('--c-red200'), 300: v('--c-red300'), 400: v('--c-red400') },
        green: { 300: v('--c-green300'), 400: v('--c-green400') },
        violet: { 300: v('--c-violet300') },
        teal: { 300: v('--c-teal300') },
        rose: { 300: v('--c-rose300') },
      },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', '"SF Pro Text"', '"Segoe UI"', 'system-ui', '"Noto Sans Hebrew"', 'sans-serif'],
        // Hebrew has no glyphs in these mono fonts: send it to a normal Hebrew face instead of a spaced-out mono fallback
        mono: ['"SF Mono"', 'Menlo', 'Consolas', '"Arial Hebrew"', '"Noto Sans Hebrew"', '"Segoe UI"', 'monospace'],
      },
    },
  },
  plugins: [],
};
