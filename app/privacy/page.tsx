import React from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { SiteFooter } from '@/components/layout/SiteFooter';

export const metadata: Metadata = {
  title: 'About, 100% Local Privacy & Practical Limits',
  description:
    'Learn how FrameFlow Studio processes video 100% locally inside your browser using WebCodecs, with zero file uploads, clear codec limits, and transparent terms.',
  alternates: {
    canonical: '/privacy',
  },
};

export default function PrivacyAboutPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#F8F9FA]">
      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-4xl px-4 sm:px-6 pt-6 pb-10">
        <nav aria-label="Breadcrumb" className="mb-4">
          <ol className="flex items-center gap-1.5 text-xs text-[#4B5563]">
            <li>
              <Link href="/" className="hover:text-[#2563EB]">
                Home
              </Link>
            </li>
            <li aria-hidden="true">
              <ChevronRight className="w-3.5 h-3.5 text-[#9CA3AF]" />
            </li>
            <li aria-current="page" className="font-medium text-[#111827]">
              Privacy, About & Limits
            </li>
          </ol>
        </nav>

        <article className="space-y-10">
          <header className="space-y-3 pb-6 border-b border-[#E5E7EB]">
            <h1 className="font-display text-3xl font-bold tracking-tight text-[#111827]">
              Privacy, Architecture & Practical Limits
            </h1>
            <p className="text-base text-[#4B5563] leading-relaxed">
              FrameFlow Studio is engineered as a zero-server video utility workbench. Everything
              happens inside your own browser tab.
            </p>
          </header>

          <section id="privacy" className="space-y-3">
            <h2 className="font-display text-xl font-bold text-[#111827]">
              100% Local Browser Privacy
            </h2>
            <p className="text-sm sm:text-base text-[#4B5563] leading-relaxed">
              When you select or drop a video into any FrameFlow Studio tool, your browser reads the
              file directly from your local storage via the standard{' '}
              <span className="font-mono text-xs text-[#111827]">File</span> and{' '}
              <span className="font-mono text-xs text-[#111827]">URL.createObjectURL</span> APIs.
              No video frames, audio samples, or metadata atoms are transmitted to a remote server.
              Closing or resetting the workspace immediately releases temporary object URLs and
              video frame memory.
            </p>
          </section>

          <section id="about" className="space-y-3 pt-6 border-t border-[#E5E7EB]">
            <h2 className="font-display text-xl font-bold text-[#111827]">
              About FrameFlow Studio
            </h2>
            <p className="text-sm sm:text-base text-[#4B5563] leading-relaxed">
              FrameFlow Studio was designed for editors, creators, students, educators, and everyday
              users who need quick, dependable video utilities—extracting sharp 4K frames, hitting a
              strict 10MB Discord upload cap, reframing horizontal footage to 9:16, reversing clips,
              stripping GPS location atoms, or fixing unseekable screen recordings—without installing
              heavy desktop suites or uploading private files to ad-heavy cloud sites.
            </p>
          </section>

          <section id="limits" className="space-y-3 pt-6 border-t border-[#E5E7EB]">
            <h2 className="font-display text-xl font-bold text-[#111827]">
              Terms & Technical Limitations
            </h2>
            <ul className="space-y-2.5 text-sm sm:text-base text-[#4B5563] leading-relaxed list-disc pl-5">
              <li>
                <strong>Browser WebCodecs Support:</strong> Fast hardware-accelerated H.264 MP4
                exports require WebCodecs{' '}
                <span className="font-mono text-xs text-[#111827]">VideoEncoder</span> (supported in
                Chrome 94+, Edge 94+, Brave, Opera, and Safari 16.4+). On browsers without WebCodecs
                H.264 support, FrameFlow falls back cleanly to browser MediaRecorder where available
                or lets you use frame extraction and binary metadata inspection immediately.
              </li>
              <li>
                <strong>Device RAM & File Size:</strong> Because MP4 muxing runs in tab memory, clips
                under 300 MB and under 5 minutes offer the smoothest experience. For Reverse and
                Boomerang modes, clips under 15 seconds are recommended.
              </li>
              <li>
                <strong>Codec Compatibility:</strong> Decoding depends on codecs installed on your
                operating system and browser. H.264, VP8, VP9, and AV1 work broadly; HEVC/H.265
                support varies by OS and browser build.
              </li>
              <li>
                <strong>Repair & Metadata Boundaries:</strong> The Metadata Scrubber removes
                container-level tags (GPS <span className="font-mono text-xs">©xyz</span>, device
                strings, timestamps) by rebuilding a clean MP4 container—it cannot erase visual text
                or watermarks drawn into pixels. The Unseekable Fixer repairs files whose video
                stream is still decodable by the browser; severely truncated MP4s missing their{' '}
                <span className="font-mono text-xs">moov</span> index require desktop recovery tools.
              </li>
            </ul>
          </section>
        </article>
      </main>

      <SiteFooter />
    </div>
  );
}
