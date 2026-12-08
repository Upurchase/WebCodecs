'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { TOOLS_REGISTRY } from '@/lib/seo/tools-registry';

const TOP_NAV_LINKS = [
  { href: '/extract-frames-from-video', label: 'Extract' },
  { href: '/compress-video-to-exact-size', label: 'Compress' },
  { href: '/crop-video-aspect-ratio', label: 'Crop' },
  { href: '/reverse-and-speed-video', label: 'Speed' },
  { href: '/remove-video-metadata', label: 'Privacy Scrub' },
];

export function SiteHeader() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 bg-[#FFFFFF]/95 backdrop-blur-sm border-b border-[#E5E7EB]">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-element Brand Wordmark */}
        <Link
          href="/"
          className="font-display text-lg font-bold tracking-tight text-[#111827] whitespace-nowrap shrink-0 hover:text-[#2563EB] transition-colors"
        >
          FrameFlow Studio
        </Link>

        {/* Zone 2: 5 concise single-line navigation links */}
        <nav
          aria-label="Primary tool navigation"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-[#4B5563]"
        >
          {TOP_NAV_LINKS.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`whitespace-nowrap shrink-0 transition-colors pb-0.5 ${
                  active
                    ? 'text-[#2563EB] border-b-2 border-[#2563EB]'
                    : 'hover:text-[#111827]'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="flex items-center gap-3 shrink-0">
          <Link
            href="/#tools"
            className="hidden sm:inline-flex items-center justify-center px-4 py-2 text-sm font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] transition-colors whitespace-nowrap shrink-0"
          >
            All 7 Tools
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border border-[#E5E7EB] text-[#111827] hover:bg-[#F8F9FA] transition-colors"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile navigation drawer */}
      {mobileOpen && (
        <nav
          aria-label="Mobile tool navigation"
          className="md:hidden border-t border-[#E5E7EB] bg-[#FFFFFF] px-4 py-4"
        >
          <ul className="space-y-1">
            <li>
              <Link
                href="/"
                onClick={() => setMobileOpen(false)}
                className={`block px-3 py-2.5 rounded-lg text-sm font-medium ${
                  pathname === '/'
                    ? 'bg-[#2563EB]/10 text-[#2563EB]'
                    : 'text-[#111827] hover:bg-[#F8F9FA]'
                }`}
              >
                Tool Hub Home
              </Link>
            </li>
            {TOOLS_REGISTRY.map((tool) => {
              const active = pathname === tool.route;
              return (
                <li key={tool.slug}>
                  <Link
                    href={tool.route}
                    onClick={() => setMobileOpen(false)}
                    className={`block px-3 py-2.5 rounded-lg text-sm font-medium ${
                      active
                        ? 'bg-[#2563EB]/10 text-[#2563EB]'
                        : 'text-[#4B5563] hover:bg-[#F8F9FA] hover:text-[#111827]'
                    }`}
                  >
                    {tool.indexLabel}. {tool.shortName}
                  </Link>
                </li>
              );
            })}
            <li className="pt-2 border-t border-[#E5E7EB]">
              <Link
                href="/privacy"
                onClick={() => setMobileOpen(false)}
                className="block px-3 py-2.5 rounded-lg text-sm font-medium text-[#4B5563] hover:bg-[#F8F9FA] hover:text-[#111827]"
              >
                About, Privacy & Limits
              </Link>
            </li>
          </ul>
        </nav>
      )}
    </header>
  );
}
