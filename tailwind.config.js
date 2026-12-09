/** @type {import('tailwindcss').Config} */
// Nexus Luma design tokens. Brand colors are the documented fallback palette
// (the live site's stylesheet could not be retrieved) — swap here to rebrand everywhere.
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        night: '#04060C', // primary background (matches nexusluma.com hero)
        ink: '#0B0C10', // header / chrome
        deep: '#0B1426', // secondary background
        panel: '#0F1B33', // raised surfaces
        accent: { DEFAULT: '#2F66EA', 600: '#2758D6', 700: '#1F47B0' }, // brand CTA blue
        sky: { DEFAULT: '#9FD0EA', 600: '#7FB3E3' }, // eyebrow / gradient cyan
        glow: '#69B7FF', // highlight blue
        mist: '#A7B4CB', // secondary text
        line: 'rgba(255,255,255,0.10)', // borders
      },
      fontFamily: {
        // Apple-style: SF Pro on Apple devices, Inter (self-hosted, variable) everywhere else.
        sans: ['-apple-system', 'BlinkMacSystemFont', '"SF Pro Text"', '"Inter Variable"', 'Inter', '"Segoe UI"', 'Roboto', 'sans-serif'],
        display: ['-apple-system', 'BlinkMacSystemFont', '"SF Pro Display"', '"Inter Variable"', 'Inter', '"Segoe UI"', 'sans-serif'],
      },
      boxShadow: {
        glow: '0 0 0 1px rgba(105,183,255,.25), 0 10px 40px -10px rgba(47,102,234,.55)',
        cta: '0 8px 30px -6px rgba(47,102,234,.75), 0 0 0 1px rgba(120,160,255,.35) inset',
        card: '0 1px 0 0 rgba(255,255,255,.06) inset, 0 20px 50px -24px rgba(0,0,0,.8)',
      },
      maxWidth: { site: '80rem' },
      keyframes: {
        drift: { '0%,100%': { transform: 'translate3d(0,0,0)' }, '50%': { transform: 'translate3d(0,-10px,0)' } },
        shimmer: { '100%': { transform: 'translateX(100%)' } },
        dash: { to: { strokeDashoffset: '-40' } },
        aurora: { '0%,100%': { transform: 'translate3d(-5%,0,0) scale(1)' }, '50%': { transform: 'translate3d(5%,-3%,0) scale(1.08)' } },
        toastIn: { from: { opacity: '0', transform: 'translateY(8px)' }, to: { opacity: '1', transform: 'none' } },
        fadeUp: { from: { opacity: '0', transform: 'translateY(12px)' }, to: { opacity: '1', transform: 'none' } },
      },
      animation: {
        drift: 'drift 9s ease-in-out infinite',
        shimmer: 'shimmer 1.6s infinite',
        dash: 'dash 1.6s linear infinite',
        aurora: 'aurora 18s ease-in-out infinite',
        toastIn: 'toastIn .2s ease-out',
        fadeUp: 'fadeUp .45s cubic-bezier(.22,1,.36,1) both',
      },
    },
  },
  plugins: [],
};
