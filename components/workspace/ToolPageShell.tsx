'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, ArrowRight, CheckCircle2, Info } from 'lucide-react';
import { getToolBySlug, ToolDefinition } from '@/lib/seo/tools-registry';
import { getLongTailPagesForParent } from '@/lib/seo/longtail-pages';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { CodecCapabilityReport, probeWebCodecsCapabilities } from '@/lib/video/capabilities';

interface ToolPageShellProps {
  tool: ToolDefinition;
  children: React.ReactNode;
}

export function ToolPageShell({ tool, children }: ToolPageShellProps) {
  const [capability, setCapability] = useState<CodecCapabilityReport | null>(null);
  const specializedGuides = getLongTailPagesForParent(tool.slug);

  useEffect(() => {
    let active = true;
    probeWebCodecsCapabilities()
      .then((res) => {
        if (active) setCapability(res);
      })
      .catch(() => {
        // Ignore probe failures gracefully
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-[#F8F9FA]">
      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-6xl px-4 sm:px-6 pt-6 pb-8">
        {/* Clean Breadcrumb Navigation */}
        <nav aria-label="Breadcrumb" className="mb-4">
          <ol className="flex flex-wrap items-center gap-1.5 text-xs text-[#4B5563]">
            <li>
              <Link href="/" className="hover:text-[#2563EB] transition-colors">
                Home
              </Link>
            </li>
            <li aria-hidden="true">
              <ChevronRight className="w-3.5 h-3.5 text-[#9CA3AF]" />
            </li>
            <li>
              <Link href="/#tools" className="hover:text-[#2563EB] transition-colors">
                Video Tools
              </Link>
            </li>
            <li aria-hidden="true">
              <ChevronRight className="w-3.5 h-3.5 text-[#9CA3AF]" />
            </li>
            <li aria-current="page" className="font-medium text-[#111827]">
              {tool.shortName}
            </li>
          </ol>
        </nav>

        {/* Compact Header Above-the-Fold so Primary Tool Sits Immediately Visible */}
        <section aria-labelledby="tool-heading" className="mb-6">
          <h1
            id="tool-heading"
            className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#111827] max-w-4xl"
          >
            {tool.h1}
          </h1>
          <p className="mt-2 text-sm sm:text-base text-[#4B5563] max-w-3xl leading-relaxed">
            {tool.lead}
          </p>
        </section>

        {/* Primary Interactive WebCodecs Tool Workspace */}
        <section aria-label={tool.canvasAriaLabel} className="mb-10">
          {children}
        </section>

        {/* Smart Internal Linking: Focused Format & Platform Guides + Workflow Chain */}
        <section
          aria-labelledby="next-steps-heading"
          className="mb-14 pt-8 border-t border-[#E5E7EB] space-y-8"
        >
          {specializedGuides.length > 0 && (
            <div className="space-y-4">
              <h2 className="font-display text-base font-semibold text-[#111827]">
                Focused Platform & Format Guides
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {specializedGuides.map((guide) => (
                  <Link
                    key={guide.slug}
                    href={guide.route}
                    className="group bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-5 flex items-center justify-between gap-4 hover:border-[#2563EB]/50 transition-colors"
                  >
                    <div className="space-y-1">
                      <p className="font-mono text-xs text-[#4B5563]">{guide.kicker}</p>
                      <p className="font-display text-sm font-semibold text-[#111827] group-hover:text-[#2563EB] transition-colors">
                        {guide.shortLabel}
                      </p>
                    </div>
                    <ArrowRight className="w-4 h-4 text-[#4B5563] group-hover:text-[#2563EB] group-hover:translate-x-0.5 transition-all shrink-0" />
                  </Link>
                ))}
              </div>
            </div>
          )}

          <div>
            <h2
              id="next-steps-heading"
              className="font-display text-base font-semibold text-[#111827] mb-4"
            >
              Continue Your Workflow
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {tool.nextSteps.map((step) => {
                const target = getToolBySlug(step.targetSlug);
                return (
                  <Link
                    key={step.targetSlug}
                    href={target.route}
                    className="group bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-5 flex items-center justify-between gap-4 hover:border-[#2563EB]/50 transition-colors"
                  >
                    <div className="space-y-1">
                      <p className="text-sm text-[#4B5563]">{step.prompt}</p>
                      <p className="font-display text-sm font-semibold text-[#111827] group-hover:text-[#2563EB] transition-colors">
                        {step.ctaLabel}
                      </p>
                    </div>
                    <ArrowRight className="w-4 h-4 text-[#4B5563] group-hover:text-[#2563EB] group-hover:translate-x-0.5 transition-all shrink-0" />
                  </Link>
                );
              })}
            </div>
          </div>
        </section>

        {/* High-Signal GEO Editorial Sections */}
        <div className="space-y-12 max-w-4xl">
          {/* 1. How This Tool Works (Answer-First Block) */}
          <article aria-labelledby="how-it-works-heading" className="space-y-5">
            <h2
              id="how-it-works-heading"
              className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#111827]"
            >
              How This Tool Works
            </h2>
            <p className="text-base text-[#4B5563] leading-relaxed">
              {tool.howItWorksSummary}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 pt-2">
              {tool.howItWorksSteps.map((step, idx) => (
                <div
                  key={step.stage}
                  className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-5 space-y-2"
                >
                  <p className="font-mono text-xs text-[#2563EB] tabular-nums">
                    0{idx + 1}
                  </p>
                  <h3 className="font-display text-sm font-semibold text-[#111827]">
                    {step.stage}
                  </h3>
                  <p className="text-sm text-[#4B5563] leading-relaxed">{step.detail}</p>
                </div>
              ))}
            </div>
          </article>

          {/* 2. Browser Support & Practical Limits */}
          <section aria-labelledby="limits-heading" className="space-y-4 pt-8 border-t border-[#E5E7EB]">
            <h2
              id="limits-heading"
              className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#111827]"
            >
              Browser Support & Practical Limits
            </h2>

            {capability && (
              <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-4 flex items-start gap-3">
                {capability.h264HardwareSupported || capability.h264SoftwareSupported ? (
                  <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                ) : (
                  <Info className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                )}
                <div className="space-y-1 text-sm">
                  <p className="font-medium text-[#111827]">Current Browser Check</p>
                  <p className="text-[#4B5563]">{capability.summary}</p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-1">
              <div className="space-y-2.5">
                <h3 className="font-display text-sm font-semibold text-[#111827]">
                  Codec & Browser Compatibility
                </h3>
                <ul className="space-y-2 text-sm text-[#4B5563] leading-relaxed list-disc pl-5">
                  {tool.browserSupportNotes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </div>

              <div className="space-y-2.5">
                <h3 className="font-display text-sm font-semibold text-[#111827]">
                  Real-World Memory & Format Limits
                </h3>
                <ul className="space-y-2 text-sm text-[#4B5563] leading-relaxed list-disc pl-5">
                  {tool.practicalLimits.map((limit) => (
                    <li key={limit}>{limit}</li>
                  ))}
                </ul>
              </div>
            </div>
          </section>

          {/* 3. Visible FAQ Matching FAQPage JSON-LD Word-for-Word */}
          <section aria-labelledby="faq-heading" className="space-y-5 pt-8 border-t border-[#E5E7EB]">
            <h2
              id="faq-heading"
              className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#111827]"
            >
              Frequently Asked Questions
            </h2>
            <dl className="divide-y divide-[#E5E7EB] border-t border-b border-[#E5E7EB]">
              {tool.faqs.map((faq) => (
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
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
