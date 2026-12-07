'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { renderFrameAtTimeViaWebCodecs } from '@/lib/video/webcodecs-engine';

interface WebCodecsCanvasPreviewProps {
  file: File;
  targetTimeSec?: number;
  suspended?: boolean;
  className?: string;
  ariaLabel?: string;
  externalCanvasRef?: React.RefObject<HTMLCanvasElement | null>;
  onRendered?: (meta: {
    width: number;
    height: number;
    durationSeconds: number;
    renderedTimeSec: number;
  }) => void;
  onError?: (err: Error) => void;
}

export function WebCodecsCanvasPreview({
  file,
  targetTimeSec = 0,
  suspended = false,
  className = 'w-full h-full object-contain',
  ariaLabel = 'Hardware WebCodecs video frame preview',
  externalCanvasRef,
  onRendered,
  onError,
}: WebCodecsCanvasPreviewProps) {
  const internalCanvasRef = useRef<HTMLCanvasElement>(null);
  const canvasRef = externalCanvasRef ?? internalCanvasRef;
  const onRenderedRef = useRef(onRendered);
  const onErrorRef = useRef(onError);
  const [isRendering, setIsRendering] = useState(true);

  useEffect(() => {
    onRenderedRef.current = onRendered;
    onErrorRef.current = onError;
  }, [onRendered, onError]);

  useEffect(() => {
    if (suspended) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const controller = new AbortController();
    setIsRendering(true);

    renderFrameAtTimeViaWebCodecs(file, targetTimeSec, canvas, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setIsRendering(false);
        if (res) {
          onRenderedRef.current?.(res);
        } else {
          onErrorRef.current?.(new Error('Hardware WebCodecs decoder could not render preview frame.'));
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setIsRendering(false);
        onErrorRef.current?.(err instanceof Error ? err : new Error(String(err)));
      });

    return () => {
      controller.abort();
    };
  }, [file, targetTimeSec, suspended, canvasRef]);

  return (
    <div className="relative w-full h-full flex items-center justify-center bg-[#111827]">
      <canvas ref={canvasRef} aria-label={ariaLabel} className={className} />
      {isRendering && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#111827]/60 text-xs text-white/85 pointer-events-none">
          <span className="inline-flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-[#60A5FA]" />
            Rendering hardware preview frame...
          </span>
        </div>
      )}
    </div>
  );
}
