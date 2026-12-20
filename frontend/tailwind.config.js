/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        background: '#ffffff', foreground: '#0f172a', input: '#cbd5e1', ring: '#475569',
        primary: '#0f172a', 'primary-foreground': '#ffffff',
        secondary: '#f1f5f9', 'secondary-foreground': '#0f172a',
        accent: '#f1f5f9', 'accent-foreground': '#0f172a',
        destructive: '#b91c1c', 'destructive-foreground': '#ffffff',
        card: '#ffffff', 'card-foreground': '#0f172a', 'muted-foreground': '#64748b',
      },
      maxWidth: {
        '7xl': '100rem',
      },
    },
  },
  plugins: [],
}

