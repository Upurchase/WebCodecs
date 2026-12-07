import React from 'react';
import { buildToolMetadata } from '@/lib/seo/build-metadata';
import { getToolBySlug } from '@/lib/seo/tools-registry';
import { ToolJsonLd } from '@/components/seo/JsonLd';
import { ToolPageShell } from '@/components/workspace/ToolPageShell';
import { VideoCompressorTool } from '@/components/tools/VideoCompressorTool';

const SLUG = 'compress-video-to-exact-size' as const;

export const metadata = buildToolMetadata(SLUG);

export default function CompressVideoPage() {
  const tool = getToolBySlug(SLUG);
  return (
    <>
      <ToolJsonLd tool={tool} />
      <ToolPageShell tool={tool}>
        <VideoCompressorTool />
      </ToolPageShell>
    </>
  );
}
