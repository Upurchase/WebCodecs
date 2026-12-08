import React from 'react';
import Link from 'next/link';
import {
  Camera,
  Minimize2,
  Crop,
  Repeat,
  ShieldCheck,
  Wrench,
  ArrowRight,
  Lock,
  Cpu,
  HardDrive,
  Activity,
} from 'lucide-react';
import { HUB_SEO, TOOLS_REGISTRY, ToolSlug } from '@/lib/seo/tools-registry';
import { getLongTailPagesForParent } from '@/lib/seo/longtail-pages';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { HubJsonLd } from '@/components/seo/JsonLd';

const TOOL_ICONS: Record<ToolSlug, React.ComponentType<{ className?: string }>> = {
  'extract-frames-from-video': Camera,
  'compress-video-to-exact-size': Minimize2,
  'crop-video-aspect-ratio': Crop,
  'reverse-and-speed-video': Repeat,
  'remove-video-metadata': ShieldCheck,
  'fix-unseekable-video': Wrench,
  'webcodecs-frame-xray-lab': Activity,
};

export default function HomePage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#F8F9FA]">
      <HubJsonLd description={HUB_SEO.description} faqs={HUB_SEO.faqs} />
      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-6xl px-4 sm:px-6">
        {/* Swiss-Editorial Compact Hero — Leads Straight Into the 6-Tool Workbench */}
        <section
          aria-labelledby="hub-hero-heading"
          className="pt-10 pb-10 sm:pt-14 sm:pb-12 border-b border-[#E5E7EB]"
        >
          <div className="max-w-3xl space-y-4">
            <p className="text-xs font-mono text-[#4B5563] tracking-tight">
              Zero-Server WebCodecs Workbench · Local Processing · No Watermarks
            </p>
            <h1
              id="hub-hero-heading"
              className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-[#111827] leading-[1.12]"
            >
              {HUB_SEO.h1}
            </h1>
            <p className="text-base sm:text-lg text-[#4B5563] leading-relaxed max-w-2xl">
              {HUB_SEO.lead}
            </p>
            <div className="pt-2 flex flex-wrap items-center gap-3">
              <Link
                href="/extract-frames-from-video"
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] transition-colors whitespace-nowrap"
              >
                Open 4K Frame Extractor
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                href="/compress-video-to-exact-size"
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-[#111827] bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg hover:bg-[#F8F9FA] transition-colors whitespace-nowrap"
              >
                Compress Video to 10MB
              </Link>
              <Link
                href="/webcodecs-frame-xray-lab"
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-[#111827] bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg hover:border-[#2563EB]/60 transition-colors whitespace-nowrap"
              >
                Open WebCodecs X-Ray Lab
              </Link>
            </div>
          </div>
        </section>

        {/* Primary 7-Tool Workbench Grid */}
        <section id="tools" aria-labelledby="tools-grid-heading" className="py-12">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-7">
            <div>
              <h2
                id="tools-grid-heading"
                className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#111827]"
              >
                Seven Focused Video Utilities
              </h2>
              <p className="text-sm text-[#4B5563] mt-1">
                Each utility opens into a clean, dedicated workspace with transparent capability checks.
              </p>
            </div>
            <Link
              href="/privacy"
              className="text-xs font-medium text-[#2563EB] hover:underline whitespace-nowrap"
            >
              Read Privacy & Browser Limits
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {TOOLS_REGISTRY.map((tool) => {
              const Icon = TOOL_ICONS[tool.slug];
              const isMarqueeLab = tool.slug === 'webcodecs-frame-xray-lab';
              return (
                <Link
                  key={tool.slug}
                  href={tool.route}
                  className={`group bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-6 flex flex-col justify-between gap-6 hover:border-[#2563EB]/60 transition-colors ${
                    isMarqueeLab ? 'md:col-span-2 lg:col-span-3' : ''
                  }`}
                >
                  <div className="space-y-3.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs text-[#4B5563] tabular-nums">
                        {tool.indexLabel}
                      </span>
                      <Icon className="w-5 h-5 text-[#2563EB]" />
                    </div>

                    <h3 className="font-display text-lg font-semibold text-[#111827] group-hover:text-[#2563EB] transition-colors">
                      {tool.shortName}
                    </h3>

                    <p className={`text-sm text-[#4B5563] leading-relaxed ${isMarqueeLab ? 'max-w-3xl' : ''}`}>
                      {tool.cardSummary}
                    </p>
                  </div>

                  <div className="pt-4 border-t border-[#E5E7EB] flex items-center justify-between text-xs font-medium text-[#111827] group-hover:text-[#2563EB] transition-colors">
                    <span>{isMarqueeLab ? 'Launch Interactive Bitstream & Codec Lab' : 'Open Workspace'}</span>
                    <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                  </div>
                </Link>
              );
            })}
          </div>
        </section>

        {/* Specialized Long-Tail Format & Platform Directory (Hub-and-Spoke Crawling) */}
        <section
          aria-labelledby="workflow-guides-heading"
          className="py-12 border-t border-[#E5E7EB]"
        >
          <div className="max-w-2xl mb-7">
            <h2
              id="workflow-guides-heading"
              className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#111827]"
            >
              Specialized Format &amp; Platform Guides
            </h2>
            <p className="text-sm text-[#4B5563] mt-1">
              Pre-configured browser tools and container benchmarks tailored to specific apps, codecs, and file caps.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {TOOLS_REGISTRY.map((tool) => {
              const guides = getLongTailPagesForParent(tool.slug);
              return (
                <div
                  key={tool.slug}
                  className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-5 space-y-3"
                >
                  <p className="font-mono text-xs text-[#4B5563] tabular-nums">
                    {tool.indexLabel} · {tool.shortName}
                  </p>
                  <ul className="space-y-2.5 text-sm">
                    {guides.map((guide) => (
                      <li key={guide.slug}>
                        <Link
                          href={guide.route}
                          className="group inline-flex items-start gap-2 text-[#111827] hover:text-[#2563EB] transition-colors font-medium leading-snug"
                        >
                          <ArrowRight className="w-3.5 h-3.5 mt-0.5 text-[#4B5563] group-hover:text-[#2563EB] shrink-0 transition-colors" />
                          <span>{guide.shortLabel}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>

        {/* Transparent Engineering & Practical Limits Section */}
        <section
          aria-labelledby="architecture-heading"
          className="py-12 border-t border-[#E5E7EB]"
        >
          <div className="max-w-2xl mb-8">
            <h2
              id="architecture-heading"
              className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#111827]"
            >
              Built for Speed, Privacy, and Honest Limits
            </h2>
            <p className="text-sm sm:text-base text-[#4B5563] mt-2 leading-relaxed">
              Most online video converters upload your private recordings to remote servers,
              queue them behind paywalls, or inflate downloads with bloat. FrameFlow Studio runs
              native browser WebCodecs APIs directly on your hardware.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-6 space-y-2.5">
              <Lock className="w-5 h-5 text-[#2563EB]" />
              <h3 className="font-display text-base font-semibold text-[#111827]">
                100% On-Device Processing
              </h3>
              <p className="text-sm text-[#4B5563] leading-relaxed">
                Videos are read through local browser object URLs and processed in RAM. Zero media
                bytes ever leave your device or touch a third-party server.
              </p>
            </div>

            <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-6 space-y-2.5">
              <Cpu className="w-5 h-5 text-[#2563EB]" />
              <h3 className="font-display text-base font-semibold text-[#111827]">
                Hardware WebCodecs & Safe Fallbacks
              </h3>
              <p className="text-sm text-[#4B5563] leading-relaxed">
                Queries <span className="font-mono text-xs text-[#111827]">VideoEncoder.isConfigSupported</span>{' '}
                for hardware H.264 first, falls back cleanly when unsupported, and keeps the interface
                responsive with explicit frame cleanup.
              </p>
            </div>

            <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-6 space-y-2.5">
              <HardDrive className="w-5 h-5 text-[#2563EB]" />
              <h3 className="font-display text-base font-semibold text-[#111827]">
                Clear Real-World Boundaries
              </h3>
              <p className="text-sm text-[#4B5563] leading-relaxed">
                Browser tabs have finite memory. FrameFlow warns before compressing into unrealistic
                bitrates, flags clips over 150 MB, and reports honestly when a file cannot be repaired.
              </p>
            </div>
          </div>
        </section>

        {/* Visible Hub FAQ Matching HubJsonLd */}
        <section
          aria-labelledby="hub-faq-heading"
          className="py-12 border-t border-[#E5E7EB] max-w-4xl"
        >
          <h2
            id="hub-faq-heading"
            className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#111827] mb-5"
          >
            Frequently Asked Questions
          </h2>
          <dl className="divide-y divide-[#E5E7EB] border-t border-b border-[#E5E7EB]">
            {HUB_SEO.faqs.map((faq) => (
              <div key={faq.question} className="py-5 space-y-2">
                <dt className="font-display text-base font-semibold text-[#111827]">
                  {faq.question}
                </dt>
                <dd className="text-sm sm:text-base text-[#4B5563] leading-relaxed">
                  {faq.answer}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
