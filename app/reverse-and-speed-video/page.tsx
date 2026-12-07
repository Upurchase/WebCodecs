import React from 'react';
import { buildToolMetadata } from '@/lib/seo/build-metadata';
import { getToolBySlug } from '@/lib/seo/tools-registry';
import { ToolJsonLd } from '@/components/seo/JsonLd';
import { ToolPageShell } from '@/components/workspace/ToolPageShell';
import { SpeedReverseTool } from '@/components/tools/SpeedReverseTool';

const SLUG = 'reverse-and-speed-video' as const;

export const metadata = buildToolMetadata(SLUG);

export default function ReverseAndSpeedPage() {
  const tool = getToolBySlug(SLUG);
  return (
    <>
      <ToolJsonLd tool={tool} />
      <ToolPageShell tool={tool}>
        <SpeedReverseTool />
      </ToolPageShell>
    </>
  );
}
