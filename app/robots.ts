import type { MetadataRoute } from 'next';
import { DEFAULT_SITE_URL } from '@/lib/seo/tools-registry';

export default function robots(): MetadataRoute.Robots {
  const baseUrl = DEFAULT_SITE_URL.replace(/\/$/, '');
  return {
    rules: {
      userAgent: '*',
      allow: '/',
    },
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
