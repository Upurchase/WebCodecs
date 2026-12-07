import React from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, ChevronRight } from 'lucide-react';
import { getToolBySlug } from '@/lib/seo/tools-registry';
import {
  getLongTailPagesForParent,
  LongTailLandingPage,
} from '@/lib/seo/longtail-pages';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { LongTailToolEmbed } from '@/components/workspace/LongTailToolEmbed';

interface LongTailLandingShellProps {
  page: LongTailLandingPage;
}

export function LongTailLandingShell({ page }: LongTailLandingShellProps) {
  const parentTool = getToolBySlug(page.parentSlug);
  const siblingGuides = getLongTailPagesForParent(page.parentSlug).filter(
    (item) => item.slug !== page.slug,
  );
  const nextStep = parentTool.nextSteps[0]
    ? {
        link: parentTool.nextSteps[0],
        target: getToolBySlug(parentTool.nextSteps[0].targetSlug),
      }
    : null;

  return (
    <div className="min-h-screen flex flex-col bg-[#F8F9FA]">
      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-6xl px-4 sm:px-6 pt-6 pb-8">
        {/* Clean Topic-Cluster Breadcrumb */}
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
              <Link
                href={parentTool.route}
                className="hover:text-[#2563EB] transition-colors"
              >
                {parentTool.shortName}
              </Link>
            </li>
            <li aria-hidden="true">
              <ChevronRight className="w-3.5 h-3.5 text-[#9CA3AF]" />
            </li>
            <li aria-current="page" className="font-medium text-[#111827]">
              {page.shortLabel}
            </li>
          </ol>
        </nav>

        {/* Compact Swiss-Editorial Header Above-the-Fold */}
        <section aria-labelledby="longtail-heading" className="mb-6 space-y-2.5">
          <p className="font-mono text-xs text-[#4B5563] tracking-tight">
            {page.kicker}
          </p>
          <h1
            id="longtail-heading"
            className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#111827] max-w-4xl text-balance"
          >
            {page.h1}
          </h1>
          <p className="text-sm sm:text-base text-[#4B5563] max-w-3xl leading-relaxed">
            {page.lead}
          </p>
        </section>

        {/* Pre-Configured Interactive WebCodecs Tool Workspace */}
        <section aria-label={`${page.shortLabel} workspace`} className="mb-12">
          <LongTailToolEmbed preset={page.toolPreset} />
        </section>

        {/* Original Engineering Context & Spec Matrix */}
        <div className="space-y-12 max-w-4xl">
          <article aria-labelledby="problem-heading" className="space-y-4 pt-8 border-t border-[#E5E7EB]">
            <h2
              id="problem-heading"
              className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#111827] text-balance"
            >
              {page.problemHeading}
            </h2>
            <div className="space-y-4 text-sm sm:text-base text-[#4B5563] leading-relaxed">
              {page.problemParagraphs.map((para) => (
                <p key={para}>{para}</p>
              ))}
            </div>
          </article>

          {/* Reference Spec Matrix Table */}
          <section aria-labelledby="spec-table-heading" className="space-y-3">
            <h2
              id="spec-table-heading"
              className="font-display text-lg font-semibold text-[#111827]"
            >
              {page.specTableCaption}
            </h2>
            <div className="overflow-x-auto bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#E5E7EB] bg-[#F8F9FA] text-xs font-semibold text-[#111827]">
                    <th scope="col" className="px-4 py-3">
                      {page.specColumns[0]}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      {page.specColumns[1]}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      {page.specColumns[2]}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB] text-[#4B5563]">
                  {page.specRows.map((row) => (
                    <tr key={row[0]} className="hover:bg-[#F8F9FA]/60 transition-colors">
                      <td className="px-4 py-3 font-medium text-[#111827] tabular-nums">
                        {row[0]}
                      </td>
                      <td className="px-4 py-3 tabular-nums">{row[1]}</td>
                      <td className="px-4 py-3 tabular-nums">{row[2]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* 3-Step Workflow Guide */}
          <section aria-labelledby="workflow-steps-heading" className="space-y-4 pt-8 border-t border-[#E5E7EB]">
            <h2
              id="workflow-steps-heading"
              className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#111827]"
            >
              How to Complete This Workflow Locally
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
              {page.workflowSteps.map((step, idx) => (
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
                  <p className="text-sm text-[#4B5563] leading-relaxed">
                    {step.detail}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* Honest Format & Browser Caveats */}
          <section aria-labelledby="caveats-heading" className="space-y-3 pt-8 border-t border-[#E5E7EB]">
            <h2
              id="caveats-heading"
              className="font-display text-lg font-semibold text-[#111827]"
            >
              Practical Boundaries & Technical Notes
            </h2>
            <ul className="space-y-2.5 text-sm sm:text-base text-[#4B5563] leading-relaxed list-disc pl-5">
              {page.caveats.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </section>

          {/* Visible FAQ Matching FAQPage JSON-LD Word-for-Word */}
          <section aria-labelledby="longtail-faq-heading" className="space-y-5 pt-8 border-t border-[#E5E7EB]">
            <h2
              id="longtail-faq-heading"
              className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#111827]"
            >
              Frequently Asked Questions
            </h2>
            <dl className="divide-y divide-[#E5E7EB] border-t border-b border-[#E5E7EB]">
              {page.faqs.map((faq) => (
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

          {/* Topic Cluster Cross-Links (Hub + Sibling + Next Step) */}
          <section aria-labelledby="cluster-links-heading" className="space-y-4 pt-8 border-t border-[#E5E7EB]">
            <h2
              id="cluster-links-heading"
              className="font-display text-lg font-semibold text-[#111827]"
            >
              Related Tools & Guides in This Workflow
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Link
                href={parentTool.route}
                className="group bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-4 flex flex-col justify-between gap-3 hover:border-[#2563EB]/60 transition-colors"
              >
                <div className="space-y-1">
                  <p className="font-mono text-xs text-[#4B5563]">Parent Utility</p>
                  <p className="font-display text-sm font-semibold text-[#111827] group-hover:text-[#2563EB] transition-colors">
                    {parentTool.shortName}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB]">
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Open Full Utility
                </span>
              </Link>

              {siblingGuides.map((sibling) => (
                <Link
                  key={sibling.slug}
                  href={sibling.route}
                  className="group bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-4 flex flex-col justify-between gap-3 hover:border-[#2563EB]/60 transition-colors"
                >
                  <div className="space-y-1">
                    <p className="font-mono text-xs text-[#4B5563]">Related Guide</p>
                    <p className="font-display text-sm font-semibold text-[#111827] group-hover:text-[#2563EB] transition-colors">
                      {sibling.shortLabel}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB]">
                    Open Preset
                    <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </Link>
              ))}

              {nextStep && (
                <Link
                  href={nextStep.target.route}
                  className="group bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-4 flex flex-col justify-between gap-3 hover:border-[#2563EB]/60 transition-colors"
                >
                  <div className="space-y-1">
                    <p className="font-mono text-xs text-[#4B5563]">Next Workflow</p>
                    <p className="font-display text-sm font-semibold text-[#111827] group-hover:text-[#2563EB] transition-colors">
                      {nextStep.link.ctaLabel}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB]">
                    Continue Workflow
                    <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </Link>
              )}
            </div>
          </section>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
