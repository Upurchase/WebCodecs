import React from 'react';
import { buildToolMetadata } from '@/lib/seo/build-metadata';
import { getToolBySlug } from '@/lib/seo/tools-registry';
import { ToolJsonLd } from '@/components/seo/JsonLd';
import { ToolPageShell } from '@/components/workspace/ToolPageShell';
import { FrameExtractorTool } from '@/components/tools/FrameExtractorTool';

const SLUG = 'extract-frames-from-video' as const;

export const metadata = buildToolMetadata(SLUG);

export default function ExtractFramesPage() {
  const tool = getToolBySlug(SLUG);
  return (
    <>
      <ToolJsonLd tool={tool} />
      <ToolPageShell tool={tool}>
        <FrameExtractorTool />
      </ToolPageShell>
    </>
  );
}
