'use client';

import React from 'react';
import { LongTailPreset } from '@/lib/seo/longtail-pages';
import { VideoCompressorTool } from '@/components/tools/VideoCompressorTool';
import { FrameExtractorTool } from '@/components/tools/FrameExtractorTool';
import { AspectRatioCropperTool } from '@/components/tools/AspectRatioCropperTool';
import { SpeedReverseTool } from '@/components/tools/SpeedReverseTool';
import { MetadataScrubberTool } from '@/components/tools/MetadataScrubberTool';
import { UnseekableFixerTool } from '@/components/tools/UnseekableFixerTool';
import { WebCodecsXRayLab } from '@/components/tools/WebCodecsXRayLab';

interface LongTailToolEmbedProps {
  preset: LongTailPreset;
}

export function LongTailToolEmbed({ preset }: LongTailToolEmbedProps) {
  switch (preset.kind) {
    case 'compress':
      return (
        <VideoCompressorTool
          initialTargetMb={preset.targetMb}
          initialResCap={preset.resCap}
        />
      );
    case 'extract':
      return (
        <FrameExtractorTool
          initialFormat={preset.format}
          initialScaleMode={preset.scaleMode}
        />
      );
    case 'crop':
      return <AspectRatioCropperTool initialPreset={preset.aspectPreset} />;
    case 'speed':
      return (
        <SpeedReverseTool
          initialMode={preset.mode}
          initialSpeed={preset.speed}
        />
      );
    case 'metadata':
      return <MetadataScrubberTool />;
    case 'repair':
      return <UnseekableFixerTool />;
    case 'xray':
      return <WebCodecsXRayLab initialFocus={preset.focus} />;
  }
}
