/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: '#0b0f17',
        panel: '#111827',
        panelLight: '#182234',
      },
    },
  },
  plugins: [],
};
