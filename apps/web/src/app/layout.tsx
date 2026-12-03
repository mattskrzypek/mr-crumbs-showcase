import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Mr. Crumbs — Homeserver Butler',
  description:
    'Matt’s personal Jarvis-style AI butler aboard Homeserver. Tailscale-private command deck with human-in-the-loop approvals.',
  manifest: '/manifest.json',
  icons: {
    icon: '/icons/crumbs-icon.svg',
    apple: '/icons/crumbs-icon.svg',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Mr. Crumbs',
  },
};

export const viewport: Viewport = {
  themeColor: '#0B0D12',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable} dark`}>
      <body className="min-h-screen bg-[#0B0D12] font-sans text-[#E6EBF5] antialiased selection:bg-[#D9A441]/30 selection:text-[#F8E2B0]">
        {children}
      </body>
    </html>
  );
}
