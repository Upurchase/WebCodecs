import type { Metadata } from 'next';
import './globals.css';
import { DEFAULT_SITE_URL, SITE_NAME } from '@/lib/seo/tools-registry';

export const metadata: Metadata = {
  metadataBase: new URL(DEFAULT_SITE_URL),
  title: {
    default: `${SITE_NAME} — Private Browser Video Tools`,
    template: `%s | ${SITE_NAME}`,
  },
  description:
    'Private, zero-upload browser video tools powered by WebCodecs. Extract 4K frames, compress to exact MB, crop 9:16, reverse, scrub GPS metadata, and fix seekability locally.',
  icons: {
    icon: '/favicon.ico',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  openGraph: {
    title: `${SITE_NAME} — Private Browser Video Tools`,
    description:
      'Private, zero-upload browser video tools powered by WebCodecs. Process MP4 and WebM files directly on your device without watermarks or server uploads.',
    type: 'website',
    siteName: SITE_NAME,
    url: '/',
  },
  twitter: {
    card: 'summary_large_image',
    title: `${SITE_NAME} — Private Browser Video Tools`,
    description:
      'Private, zero-upload browser video tools powered by WebCodecs. Extract frames, compress to exact MB, crop 9:16, reverse, scrub metadata, and repair seekability.',
  },
  alternates: {
    canonical: '/',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body
        className="min-h-screen bg-[#F8F9FA] text-[#111827] antialiased selection:bg-[#2563EB]/15 selection:text-[#111827]"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}

