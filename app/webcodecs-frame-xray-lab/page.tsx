import React from 'react';
import { buildToolMetadata } from '@/lib/seo/build-metadata';
import { getToolBySlug } from '@/lib/seo/tools-registry';
import { ToolJsonLd } from '@/components/seo/JsonLd';
import { ToolPageShell } from '@/components/workspace/ToolPageShell';
import { WebCodecsXRayLab } from '@/components/tools/WebCodecsXRayLab';

const SLUG = 'webcodecs-frame-xray-lab' as const;

export const metadata = buildToolMetadata(SLUG);

export default function WebCodecsXRayLabPage() {
  const tool = getToolBySlug(SLUG);
  return (
    <>
      <ToolJsonLd tool={tool} />
      <ToolPageShell tool={tool}>
        <WebCodecsXRayLab />
      </ToolPageShell>
    </>
  );
}
