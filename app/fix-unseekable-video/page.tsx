import React from 'react';
import { buildToolMetadata } from '@/lib/seo/build-metadata';
import { getToolBySlug } from '@/lib/seo/tools-registry';
import { ToolJsonLd } from '@/components/seo/JsonLd';
import { ToolPageShell } from '@/components/workspace/ToolPageShell';
import { UnseekableFixerTool } from '@/components/tools/UnseekableFixerTool';

const SLUG = 'fix-unseekable-video' as const;

export const metadata = buildToolMetadata(SLUG);

export default function FixUnseekablePage() {
  const tool = getToolBySlug(SLUG);
  return (
    <>
      <ToolJsonLd tool={tool} />
      <ToolPageShell tool={tool}>
        <UnseekableFixerTool />
      </ToolPageShell>
    </>
  );
}
