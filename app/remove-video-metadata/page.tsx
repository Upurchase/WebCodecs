import React from 'react';
import { buildToolMetadata } from '@/lib/seo/build-metadata';
import { getToolBySlug } from '@/lib/seo/tools-registry';
import { ToolJsonLd } from '@/components/seo/JsonLd';
import { ToolPageShell } from '@/components/workspace/ToolPageShell';
import { MetadataScrubberTool } from '@/components/tools/MetadataScrubberTool';

const SLUG = 'remove-video-metadata' as const;

export const metadata = buildToolMetadata(SLUG);

export default function RemoveMetadataPage() {
  const tool = getToolBySlug(SLUG);
  return (
    <>
      <ToolJsonLd tool={tool} />
      <ToolPageShell tool={tool}>
        <MetadataScrubberTool />
      </ToolPageShell>
    </>
  );
}
