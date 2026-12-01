import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        slatebg: '#0B0D12',
        surface: {
          1: '#11151E',
          2: '#171C28',
          3: '#1E2536',
        },
        brass: {
          DEFAULT: '#D9A441',
          light: '#EBC674',
          dark: '#A67824',
        },
        emeraldglow: {
          DEFAULT: '#10B981',
          bright: '#34D399',
        },
        plumglow: {
          DEFAULT: '#8B5CF6',
          bright: '#A855F7',
        },
      },
      fontFamily: {
        sans: ['var(--font-inter)', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        panel: '0 1px 0 0 rgba(255, 255, 255, 0.04) inset, 0 12px 32px -12px rgba(0, 0, 0, 0.65)',
        brass: '0 0 0 1px rgba(217, 164, 65, 0.28), 0 8px 24px -8px rgba(217, 164, 65, 0.22)',
      },
    },
  },
  plugins: [],
};

export default config;
