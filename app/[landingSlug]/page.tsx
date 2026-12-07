import React from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  getLongTailPageBySlug,
  LONGTAIL_LANDING_PAGES,
} from '@/lib/seo/longtail-pages';
import { buildLongTailMetadata } from '@/lib/seo/build-metadata';
import { LongTailJsonLd } from '@/components/seo/JsonLd';
import { LongTailLandingShell } from '@/components/workspace/LongTailLandingShell';

export const dynamicParams = false;

export function generateStaticParams() {
  return LONGTAIL_LANDING_PAGES.map((page) => ({
    landingSlug: page.slug,
  }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ landingSlug: string }>;
}): Promise<Metadata> {
  const { landingSlug } = await params;
  return buildLongTailMetadata(landingSlug);
}

export default async function LongTailLandingPageRoute({
  params,
}: {
  params: Promise<{ landingSlug: string }>;
}) {
  const { landingSlug } = await params;
  const page = getLongTailPageBySlug(landingSlug);

  if (!page) {
    notFound();
  }

  return (
    <>
      <LongTailJsonLd page={page} />
      <LongTailLandingShell page={page} />
    </>
  );
}
