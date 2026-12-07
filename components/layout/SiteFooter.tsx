import React from 'react';
import Link from 'next/link';
import { TOOLS_REGISTRY } from '@/lib/seo/tools-registry';

export function SiteFooter() {
  return (
    <footer className="border-t border-[#E5E7EB] bg-[#FFFFFF] mt-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 py-12">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-10">
          <div className="md:col-span-5 space-y-3">
            <Link
              href="/"
              className="font-display text-base font-bold tracking-tight text-[#111827]"
            >
              FrameFlow Studio
            </Link>
            <p className="text-sm text-[#4B5563] leading-relaxed max-w-sm">
              Zero-server WebCodecs video utilities built for speed, clarity, and strict local privacy.
              Every video stays on your device—no uploads, no accounts, and no watermarks.
            </p>
          </div>

          <div className="md:col-span-4 space-y-3">
            <h2 className="text-xs font-semibold text-[#111827] tracking-wide">Video Utilities</h2>
            <ul className="space-y-2 text-sm text-[#4B5563]">
              {TOOLS_REGISTRY.map((tool) => (
                <li key={tool.slug}>
                  <Link
                    href={tool.route}
                    className="hover:text-[#2563EB] transition-colors"
                  >
                    {tool.shortName}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="md:col-span-3 space-y-3">
            <h2 className="text-xs font-semibold text-[#111827] tracking-wide">Trust & Documentation</h2>
            <ul className="space-y-2 text-sm text-[#4B5563]">
              <li>
                <Link href="/privacy" className="hover:text-[#2563EB] transition-colors">
                  100% Local Privacy
                </Link>
              </li>
              <li>
                <Link href="/privacy#about" className="hover:text-[#2563EB] transition-colors">
                  About FrameFlow Studio
                </Link>
              </li>
              <li>
                <Link href="/privacy#limits" className="hover:text-[#2563EB] transition-colors">
                  Terms & Browser Limits
                </Link>
              </li>
              <li>
                <Link href="/sitemap.xml" className="hover:text-[#2563EB] transition-colors">
                  Sitemap
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-10 pt-6 border-t border-[#E5E7EB] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-[#4B5563]">
          <p>FrameFlow Studio · All media processing runs strictly inside your browser tab.</p>
          <p>Compatible with modern WebCodecs browsers (Chrome, Edge, Safari 16.4+, Brave).</p>
        </div>
      </div>
    </footer>
  );
}
