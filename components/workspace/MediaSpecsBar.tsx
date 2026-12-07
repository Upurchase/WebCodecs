'use client';

import React from 'react';
import { RotateCcw, AlertTriangle } from 'lucide-react';
import { formatBytes, getFileSizeAdvisory } from '@/lib/video/math';

export interface MediaSpecs {
  fileName: string;
  fileSizeBytes: number;
  width: number;
  height: number;
  durationSeconds: number;
  estimatedFps?: number;
  containerLabel?: string;
}

interface MediaSpecsBarProps {
  specs: MediaSpecs;
  onReset: () => void;
  disabled?: boolean;
}

export function MediaSpecsBar({ specs, onReset, disabled = false }: MediaSpecsBarProps) {
  const advisory = getFileSizeAdvisory(specs.fileSizeBytes, specs.durationSeconds);

  const durationText = Number.isFinite(specs.durationSeconds)
    ? `${specs.durationSeconds.toFixed(2)}s`
    : 'Unknown / Unindexed';

  return (
    <div data-testid="media-specs-bar" className="space-y-3">
      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl px-4 sm:px-5 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[#111827] truncate" title={specs.fileName}>
            {specs.fileName}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#4B5563] font-mono tabular-nums">
            <span>
              {specs.width > 0 && specs.height > 0 ? `${specs.width}×${specs.height}` : 'Dimensions pending'}
            </span>
            <span aria-hidden="true" className="text-[#D1D5DB]">/</span>
            <span>{durationText}</span>
            {specs.estimatedFps && (
              <>
                <span aria-hidden="true" className="text-[#D1D5DB]">/</span>
                <span>~{specs.estimatedFps} fps</span>
              </>
            )}
            <span aria-hidden="true" className="text-[#D1D5DB]">/</span>
            <span>{formatBytes(specs.fileSizeBytes)}</span>
            {specs.containerLabel && (
              <>
                <span aria-hidden="true" className="text-[#D1D5DB]">/</span>
                <span>{specs.containerLabel}</span>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onReset}
          disabled={disabled}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#111827] bg-[#F8F9FA] border border-[#E5E7EB] rounded-lg hover:bg-[#E5E7EB]/60 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 self-start lg:self-auto"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Change Video
        </button>
      </div>

      {advisory.level !== 'ok' && (
        <div
          role="status"
          className={`rounded-lg border px-4 py-3 text-xs sm:text-sm flex items-start gap-2.5 ${
            advisory.level === 'heavy'
              ? 'border-[#DC2626]/30 bg-[#DC2626]/[0.05] text-[#991B1B]'
              : 'border-[#D97706]/30 bg-[#D97706]/[0.06] text-[#92400E]'
          }`}
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{advisory.message}</span>
        </div>
      )}
    </div>
  );
}
