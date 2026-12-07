import type { Metadata } from 'next';
import { getToolBySlug, SITE_NAME, ToolSlug } from './tools-registry';
import { getLongTailPageBySlug } from './longtail-pages';

export function buildToolMetadata(slug: ToolSlug): Metadata {
  const tool = getToolBySlug(slug);
  return {
    title: tool.metaTitle,
    description: tool.metaDescription,
    alternates: {
      canonical: tool.route,
    },
    openGraph: {
      title: `${tool.metaTitle} | ${SITE_NAME}`,
      description: tool.metaDescription,
      type: 'website',
      siteName: SITE_NAME,
      url: tool.route,
    },
    twitter: {
      card: 'summary_large_image',
      title: `${tool.metaTitle} | ${SITE_NAME}`,
      description: tool.metaDescription,
    },
  };
}

export function buildLongTailMetadata(slug: string): Metadata {
  const page = getLongTailPageBySlug(slug);
  if (!page) {
    return {
      title: 'Page Not Found',
    };
  }
  return {
    title: page.metaTitle,
    description: page.metaDescription,
    alternates: {
      canonical: page.route,
    },
    openGraph: {
      title: `${page.metaTitle} | ${SITE_NAME}`,
      description: page.metaDescription,
      type: 'website',
      siteName: SITE_NAME,
      url: page.route,
    },
    twitter: {
      card: 'summary_large_image',
      title: `${page.metaTitle} | ${SITE_NAME}`,
      description: page.metaDescription,
    },
  };
}
