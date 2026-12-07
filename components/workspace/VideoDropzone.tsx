'use client';

import React, { useId, useState } from 'react';
import { Upload, Film, ShieldCheck, Loader2 } from 'lucide-react';

interface VideoDropzoneProps {
  onFileSelected: (file: File) => void;
  onLoadSample?: () => Promise<void>;
  sampleLabel?: string;
  accept?: string;
  helperNote?: string;
  isLoading?: boolean;
}

export function VideoDropzone({
  onFileSelected,
  onLoadSample,
  sampleLabel = 'Try with Sample Clip',
  accept = 'video/*,.mp4,.mov,.webm,.mkv,.m4v,.3gp,.avi,.ts,.m2ts,.mts,.mpg,.mpeg,.ogv,.wmv,.flv,.vob,.f4v',
  helperNote = 'Supports MP4, MOV, WebM, MKV, 3GP, and browser-playable formats. Processed 100% locally—files are never uploaded.',
  isLoading = false,
}: VideoDropzoneProps) {
  const inputId = useId();
  const [isDragging, setIsDragging] = useState(false);
  const [sampleLoading, setSampleLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const isSupportedExtensionOrMime = (file: File): boolean => {
    if (file.type.startsWith('video/')) return true;
    if (
      /\.(mp4|mov|webm|mkv|m4v|ogv|3gp|3g2|avi|ts|m2ts|mts|mpg|mpeg|wmv|flv|f4v|vob|divx|asf|rmvb)$/i.test(
        file.name
      )
    ) {
      return true;
    }
    // Some Android/desktop pickers omit extension & MIME on generic files; allow non-trivial binaries to be inspected
    return !file.type && file.size >= 64;
  };

  const handleFiles = (files: FileList | null) => {
    setLocalError(null);
    if (!files || files.length === 0) return;
    const file = files[0];
    if (!isSupportedExtensionOrMime(file)) {
      setLocalError('Please select a valid video file (MP4, MOV, WebM, MKV, AVI, 3GP, or OGV).');
      return;
    }
    onFileSelected(file);
  };

  const handleSampleClick = async () => {
    if (!onLoadSample || sampleLoading || isLoading) return;
    setLocalError(null);
    setSampleLoading(true);
    try {
      await onLoadSample();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to generate local sample video.');
    } finally {
      setSampleLoading(false);
    }
  };

  return (
    <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-6 sm:p-8">
      <div
        role="region"
        aria-label="Video file dropzone"
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={`relative rounded-lg border-2 border-dashed transition-colors px-6 py-10 sm:py-12 text-center ${
          isDragging
            ? 'border-[#2563EB] bg-[#2563EB]/[0.04]'
            : 'border-[#D1D5DB] bg-[#F8F9FA]/60 hover:border-[#9CA3AF]'
        }`}
      >
        <input
          id={inputId}
          type="file"
          accept={accept}
          onChange={(e) => {
            const list = e.target.files;
            const picked = list && list.length > 0 ? list[0] : null;
            e.target.value = '';
            if (picked) {
              if (!isSupportedExtensionOrMime(picked)) {
                setLocalError('Please select a valid video file (MP4, MOV, WebM, MKV, AVI, 3GP, or OGV).');
                return;
              }
              setLocalError(null);
              onFileSelected(picked);
            }
          }}
          aria-label="Select a video file from your device"
          className="sr-only"
        />

        <div className="mx-auto w-11 h-11 rounded-lg bg-[#FFFFFF] border border-[#E5E7EB] flex items-center justify-center text-[#2563EB] mb-4">
          {isLoading || sampleLoading ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : (
            <Upload className="w-5 h-5" />
          )}
        </div>

        <p className="font-display text-base sm:text-lg font-semibold text-[#111827]">
          Drop a video file here, or choose from your device
        </p>
        <p className="mt-1.5 text-sm text-[#4B5563] max-w-xl mx-auto">{helperNote}</p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <label
            htmlFor={inputId}
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                document.getElementById(inputId)?.click();
              }
            }}
            className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] transition-colors whitespace-nowrap cursor-pointer select-none touch-manipulation ${
              isLoading || sampleLoading ? 'pointer-events-none opacity-50' : ''
            }`}
          >
            <Upload className="w-4 h-4" />
            Select Video File
          </label>

          {onLoadSample && (
            <button
              type="button"
              disabled={isLoading || sampleLoading}
              onClick={handleSampleClick}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-[#111827] bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg hover:bg-[#F8F9FA] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {sampleLoading ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#2563EB]" />
              ) : (
                <Film className="w-4 h-4 text-[#4B5563]" />
              )}
              {sampleLoading ? 'Synthesizing Sample...' : sampleLabel}
            </button>
          )}
        </div>

        <div className="mt-6 pt-4 border-t border-[#E5E7EB]/80 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-[#4B5563]">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#16A34A]" />
            Zero server uploads
          </span>
          <span aria-hidden="true">·</span>
          <span>No watermarks</span>
          <span aria-hidden="true">·</span>
          <span>Best performance under 300 MB</span>
        </div>
      </div>

      {localError && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-[#DC2626]/30 bg-[#DC2626]/[0.05] px-4 py-3 text-sm text-[#991B1B]"
        >
          {localError}
        </div>
      )}
    </div>
  );
}
