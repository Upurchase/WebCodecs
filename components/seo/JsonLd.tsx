import React from 'react';
import {
  DEFAULT_SITE_URL,
  getToolBySlug,
  SITE_NAME,
  ToolDefinition,
  ToolFaqItem,
} from '@/lib/seo/tools-registry';
import { LongTailLandingPage } from '@/lib/seo/longtail-pages';

interface ToolJsonLdProps {
  tool: ToolDefinition;
}

export function ToolJsonLd({ tool }: ToolJsonLdProps) {
  const pageUrl = `${DEFAULT_SITE_URL}${tool.route}`;

  const webAppSchema = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: `${tool.shortName} — ${SITE_NAME}`,
    url: pageUrl,
    description: tool.metaDescription,
    applicationCategory: 'MultimediaApplication',
    operatingSystem: 'Any',
    browserRequirements: 'Modern browser with HTML5 Canvas and WebCodecs support',
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
    featureList: tool.howItWorksSteps.map((s) => `${s.stage}: ${s.detail}`),
  };

  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: tool.faqs.map((faq) => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.answer,
      },
    })),
  };

  const breadcrumbSchema = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: 'Home',
        item: DEFAULT_SITE_URL,
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: 'Video Tools',
        item: `${DEFAULT_SITE_URL}/#tools`,
      },
      {
        '@type': 'ListItem',
        position: 3,
        name: tool.shortName,
        item: pageUrl,
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(webAppSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbSchema) }}
      />
    </>
  );
}

export function LongTailJsonLd({ page }: { page: LongTailLandingPage }) {
  const pageUrl = `${DEFAULT_SITE_URL}${page.route}`;
  const parentTool = getToolBySlug(page.parentSlug);

  const webAppSchema = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: `${page.shortLabel} — ${SITE_NAME}`,
    url: pageUrl,
    description: page.metaDescription,
    applicationCategory: 'MultimediaApplication',
    operatingSystem: 'Any',
    browserRequirements: 'Modern browser with HTML5 Canvas and WebCodecs support',
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
    featureList: page.workflowSteps.map((s) => `${s.stage}: ${s.detail}`),
  };

  const howToSchema = {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: page.h1,
    description: page.lead,
    step: page.workflowSteps.map((s, index) => ({
      '@type': 'HowToStep',
      position: index + 1,
      name: s.stage,
      text: s.detail,
    })),
  };

  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: page.faqs.map((faq) => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.answer,
      },
    })),
  };

  const breadcrumbSchema = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: 'Home',
        item: DEFAULT_SITE_URL,
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: parentTool.shortName,
        item: `${DEFAULT_SITE_URL}${parentTool.route}`,
      },
      {
        '@type': 'ListItem',
        position: 3,
        name: page.shortLabel,
        item: pageUrl,
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(webAppSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(howToSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbSchema) }}
      />
    </>
  );
}

export function HubJsonLd({
  description,
  faqs,
}: {
  description: string;
  faqs: ToolFaqItem[];
}) {
  const webSiteSchema = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SITE_NAME,
    url: `${DEFAULT_SITE_URL}/`,
    description,
  };

  const webAppSchema = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: SITE_NAME,
    url: `${DEFAULT_SITE_URL}/`,
    description,
    applicationCategory: 'MultimediaApplication',
    operatingSystem: 'Any',
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
  };

  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((faq) => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.answer,
      },
    })),
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(webSiteSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(webAppSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />
    </>
  );
}
