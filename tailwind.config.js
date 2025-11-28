/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        abyss: '#090b13',
        dusk: '#151728',
        ember: '#f97316',
        mist: '#94a3b8',
        gloom: '#0f111a',
      },
      fontFamily: {
        serif: ['"Playfair Display"', 'serif'],
        mono: ['"Space Mono"', 'monospace'],
      },
      boxShadow: {
        whisper: '0 0 30px rgba(249, 115, 22, 0.35)',
      },
    },
  },
  plugins: [],
}

