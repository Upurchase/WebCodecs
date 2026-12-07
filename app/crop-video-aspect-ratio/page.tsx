import React from 'react';
import { buildToolMetadata } from '@/lib/seo/build-metadata';
import { getToolBySlug } from '@/lib/seo/tools-registry';
import { ToolJsonLd } from '@/components/seo/JsonLd';
import { ToolPageShell } from '@/components/workspace/ToolPageShell';
import { AspectRatioCropperTool } from '@/components/tools/AspectRatioCropperTool';

const SLUG = 'crop-video-aspect-ratio' as const;

export const metadata = buildToolMetadata(SLUG);

export default function CropVideoPage() {
  const tool = getToolBySlug(SLUG);
  return (
    <>
      <ToolJsonLd tool={tool} />
      <ToolPageShell tool={tool}>
        <AspectRatioCropperTool />
      </ToolPageShell>
    </>
  );
}
