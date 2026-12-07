import type { MetadataRoute } from 'next';
import { DEFAULT_SITE_URL, TOOLS_REGISTRY } from '@/lib/seo/tools-registry';
import { LONGTAIL_LANDING_PAGES } from '@/lib/seo/longtail-pages';

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = DEFAULT_SITE_URL.replace(/\/$/, '');
  const now = new Date();

  return [
    {
      url: `${baseUrl}/`,
      lastModified: now,
      changeFrequency: 'weekly',
      priority: 1.0,
    },
    ...TOOLS_REGISTRY.map((tool) => ({
      url: `${baseUrl}${tool.route}`,
      lastModified: now,
      changeFrequency: 'weekly' as const,
      priority: 0.9,
    })),
    ...LONGTAIL_LANDING_PAGES.map((page) => ({
      url: `${baseUrl}${page.route}`,
      lastModified: now,
      changeFrequency: 'weekly' as const,
      priority: 0.85,
    })),
    {
      url: `${baseUrl}/privacy`,
      lastModified: now,
      changeFrequency: 'monthly',
      priority: 0.5,
    },
  ];
}
