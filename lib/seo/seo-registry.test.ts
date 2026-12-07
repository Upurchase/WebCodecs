import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SITE_URL, TOOLS_REGISTRY } from './tools-registry';
import {
  getLongTailPageBySlug,
  getLongTailPagesForParent,
  LONGTAIL_LANDING_PAGES,
} from './longtail-pages';

describe('SEO registry & anti-cannibalization invariants', () => {
  it('uses https://frameflow-studio.ai.studio as canonical production domain', () => {
    assert.equal(DEFAULT_SITE_URL, 'https://frameflow-studio.ai.studio');
    assert.ok(!DEFAULT_SITE_URL.includes('run.app'));
    assert.ok(!DEFAULT_SITE_URL.includes('frameflow.studio'));
  });

  it('defines 6 core tools and 12 long-tail landing pages (2 per core tool)', () => {
    assert.equal(TOOLS_REGISTRY.length, 6);
    assert.equal(LONGTAIL_LANDING_PAGES.length, 12);

    for (const tool of TOOLS_REGISTRY) {
      const children = getLongTailPagesForParent(tool.slug);
      assert.equal(
        children.length,
        2,
        `Expected 2 specialized guides for ${tool.slug}, got ${children.length}`,
      );
    }
  });

  it('has strictly unique slugs, routes, metaTitles, metaDescriptions, H1s, and keywords across all pages', () => {
    const allPages = [
      ...TOOLS_REGISTRY.map((t) => ({
        slug: t.slug,
        route: t.route,
        metaTitle: t.metaTitle,
        metaDescription: t.metaDescription,
        h1: t.h1,
        keyword: t.primaryKeyword,
      })),
      ...LONGTAIL_LANDING_PAGES.map((p) => ({
        slug: p.slug,
        route: p.route,
        metaTitle: p.metaTitle,
        metaDescription: p.metaDescription,
        h1: p.h1,
        keyword: p.targetKeyword,
      })),
    ];

    const reservedStaticSlugs = new Set(['privacy', 'sitemap.xml', 'robots.txt', 'api']);
    const slugs = new Set<string>();
    const routes = new Set<string>();
    const titles = new Set<string>();
    const descriptions = new Set<string>();
    const h1s = new Set<string>();
    const keywords = new Set<string>();

    for (const entry of allPages) {
      assert.ok(
        !reservedStaticSlugs.has(entry.slug),
        `Slug collides with reserved route: ${entry.slug}`,
      );
      assert.ok(!slugs.has(entry.slug), `Duplicate slug: ${entry.slug}`);
      assert.ok(!routes.has(entry.route), `Duplicate route: ${entry.route}`);
      assert.ok(!titles.has(entry.metaTitle), `Duplicate metaTitle: ${entry.metaTitle}`);
      assert.ok(
        !descriptions.has(entry.metaDescription),
        `Duplicate metaDescription: ${entry.metaDescription}`,
      );
      assert.ok(!h1s.has(entry.h1), `Duplicate H1: ${entry.h1}`);
      assert.ok(!keywords.has(entry.keyword), `Duplicate target keyword: ${entry.keyword}`);

      slugs.add(entry.slug);
      routes.add(entry.route);
      titles.add(entry.metaTitle);
      descriptions.add(entry.metaDescription);
      h1s.add(entry.h1);
      keywords.add(entry.keyword);
    }
  });

  it('enforces search-snippet character bounds for every long-tail metaTitle and metaDescription', () => {
    for (const page of LONGTAIL_LANDING_PAGES) {
      assert.ok(
        page.metaTitle.length >= 30 && page.metaTitle.length <= 62,
        `${page.slug} metaTitle length out of bounds (${page.metaTitle.length}): "${page.metaTitle}"`,
      );
      assert.ok(
        page.metaDescription.length >= 115 && page.metaDescription.length <= 165,
        `${page.slug} metaDescription length out of bounds (${page.metaDescription.length}): "${page.metaDescription}"`,
      );
    }
  });

  it('guarantees substantive original depth (no thin content) on every long-tail page', () => {
    for (const page of LONGTAIL_LANDING_PAGES) {
      assert.equal(page.route, `/${page.slug}`);
      assert.equal(getLongTailPageBySlug(page.slug)?.slug, page.slug);
      assert.ok(page.problemParagraphs.length >= 2, `${page.slug} needs >= 2 technical paragraphs`);
      assert.ok(page.specRows.length >= 3, `${page.slug} needs >= 3 spec matrix rows`);
      assert.ok(page.workflowSteps.length === 3, `${page.slug} needs 3 workflow steps`);
      assert.ok(page.caveats.length >= 2, `${page.slug} needs >= 2 caveats`);
      assert.ok(page.faqs.length >= 3, `${page.slug} needs >= 3 FAQs`);
    }
  });
});
