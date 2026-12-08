/**
 * Central SEO, GEO (Generative Engine Optimization), and workflow-chaining
 * registry for FrameFlow Studio.
 *
 * Every tool entry powers:
 * - Next.js per-route Metadata (<title> < 60 chars, description 140-155 chars, OG/Twitter, canonical)
 * - Visible editorial sections ("How This Tool Works", "Browser Support & Practical Limits", "FAQ")
 * - Matching JSON-LD structured data (WebApplication, FAQPage, BreadcrumbList) word-for-word
 * - Smart contextual "Next Step" internal links between tools
 */

export type ToolSlug =
  | 'extract-frames-from-video'
  | 'compress-video-to-exact-size'
  | 'crop-video-aspect-ratio'
  | 'reverse-and-speed-video'
  | 'remove-video-metadata'
  | 'fix-unseekable-video'
  | 'webcodecs-frame-xray-lab';

export interface ToolFaqItem {
  question: string;
  answer: string;
}

export interface ToolWorkflowLink {
  prompt: string;
  targetSlug: ToolSlug;
  ctaLabel: string;
}

export interface ToolDefinition {
  slug: ToolSlug;
  route: `/${ToolSlug}`;
  indexLabel: string;
  shortName: string;
  navName: string;
  cardSummary: string;
  metaTitle: string;
  metaDescription: string;
  h1: string;
  lead: string;
  primaryKeyword: string;
  canvasAriaLabel: string;
  howItWorksSummary: string;
  howItWorksSteps: { stage: string; detail: string }[];
  browserSupportNotes: string[];
  practicalLimits: string[];
  faqs: ToolFaqItem[];
  nextSteps: ToolWorkflowLink[];
}

export const SITE_NAME = 'FrameFlow Studio';

export function normalizeSiteUrl(raw?: string): string {
  const trimmed = (raw || '').trim().replace(/\/$/, '');
  if (!trimmed) return 'https://webcodecsapi.vercel.app';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    return new URL(withScheme).origin;
  } catch {
    return 'https://webcodecsapi.vercel.app';
  }
}

export const DEFAULT_SITE_URL = normalizeSiteUrl(process.env.NEXT_PUBLIC_SITE_URL);

export const HUB_SEO = {
  title: 'Private Browser Video Tools — No Upload | FrameFlow Studio',
  description:
    'Free, zero-upload browser video tools powered by WebCodecs. Extract 4K frames, compress to exact MB, crop 9:16, reverse clips, scrub GPS metadata, and fix seekability locally.',
  h1: 'Private Browser Video Tools — Instant, Local, Zero Uploads',
  lead: 'Seven focused video utilities running directly inside your browser via WebCodecs. Your video files never leave your device, carry no watermarks, and require no account.',
  faqs: [
    {
      question: 'Do my videos get uploaded to a server when using FrameFlow Studio?',
      answer:
        'No. Every FrameFlow Studio utility decodes, edits, and encodes video locally inside your web browser using WebCodecs and HTML5 canvas APIs. Your files never leave your computer or phone.',
    },
    {
      question: 'Are there watermarks, file count caps, or sign-up gates?',
      answer:
        'No. All seven tools export clean media without watermarks or accounts. The only real-world limits are your browser codec support and available device RAM.',
    },
    {
      question: 'Which browsers work best with FrameFlow Studio?',
      answer:
        'Modern Chromium browsers (Chrome, Edge, Brave, Opera) and Safari 16.4+ offer full hardware-accelerated WebCodecs support for fast MP4 H.264 exports. Firefox supports frame extraction and falls back smoothly when hardware encoding differs.',
    },
  ] as ToolFaqItem[],
};

export const TOOLS_REGISTRY: ToolDefinition[] = [
  {
    slug: 'extract-frames-from-video',
    route: '/extract-frames-from-video',
    indexLabel: '01',
    shortName: '4K Frame Extractor',
    navName: 'Extract',
    cardSummary:
      'Step frame-by-frame, capture 5-frame bursts, and save native-resolution PNG, JPG, or WebP stills individually or as a ZIP.',
    metaTitle: 'Extract High-Res Frames from Video (PNG, JPG & WebP)',
    metaDescription:
      'Extract crisp native-resolution frames from 4K MP4 or WebM videos in your browser. Step frame-by-frame, grab 5-frame bursts, and download PNG, JPG, WebP, or ZIP locally.',
    h1: 'Extract High-Resolution Frames from Video (PNG, JPG & WebP)',
    lead: 'Step cleanly frame-by-frame (-1F / +1F, -5F / +5F) or capture a 5-frame smart burst at full native resolution without screenshot compression blur.',
    primaryKeyword: 'extract frames from video',
    canvasAriaLabel: 'Interactive 4K video frame extractor preview canvas',
    howItWorksSummary:
      'FrameFlow loads your local MP4, MOV, or WebM directly into the browser media pipeline and draws the exact decoded video frame onto an offscreen canvas at native pixel dimensions. Because frames are read straight from the video decoder rather than captured as a screen grab, you get sharp PNG, JPG, or WebP images without UI overlays or upload delays.',
    howItWorksSteps: [
      {
        stage: 'Load & Inspect',
        detail:
          'Select or drop any browser-playable video. FrameFlow reads native resolution, duration, and file size locally via an object URL.',
      },
      {
        stage: 'Step & Smart Burst',
        detail:
          'Use -1F / +1F or keyboard Left/Right arrows to land on the exact moment, or trigger a 5-frame burst centered on the playhead.',
      },
      {
        stage: 'Export & Cleanup',
        detail:
          'Save individual frames or bundle all captures into a ZIP (loaded lazily on demand). Resetting immediately revokes temporary object URLs.',
      },
    ],
    browserSupportNotes: [
      'Works across Chrome, Edge, Safari, and Firefox for any video codec your browser can play natively (H.264, VP9, AV1; HEVC on supported devices).',
      'PNG export preserves lossless detail; WebP and JPG let you control file size via the optional quality slider.',
    ],
    practicalLimits: [
      'Exact frame stepping estimates frame intervals from the configured FPS (default 30 fps; adjustable under Advanced Controls for 24, 25, or 60 fps footage).',
      'Capturing dozens of full 4K uncompressed PNG frames holds image blobs in tab RAM—download your ZIP and clear captures periodically on mobile devices.',
    ],
    faqs: [
      {
        question: 'How do I get a clear picture from a video without screenshot blur?',
        answer:
          'Load your video into FrameFlow, pause near the moment you want, step forward or backward one frame at a time with the Left and Right arrow keys, and click Capture Frame in PNG format. Because the frame is read directly at native video resolution, it avoids display scaling and screenshot compression.',
      },
      {
        question: 'Can I extract frames from a 4K MP4 without uploading it anywhere?',
        answer:
          'Yes. The extractor reads your local file directly inside your browser tab with zero server uploads, making it fast even for multi-hundred-megabyte 4K recordings.',
      },
      {
        question: 'How does batch ZIP frame export work?',
        answer:
          'Use Capture 5-Frame Burst or capture multiple individual timestamps, then click Download All as ZIP. FrameFlow lazily loads a lightweight ZIP builder in-browser and packages every captured image cleanly.',
      },
    ],
    nextSteps: [
      {
        prompt: 'Need to send the video clip on Discord or WhatsApp?',
        targetSlug: 'compress-video-to-exact-size',
        ctaLabel: 'Compress Video to Under 10MB',
      },
      {
        prompt: 'Want to reframe the clip for vertical Reels or Shorts?',
        targetSlug: 'crop-video-aspect-ratio',
        ctaLabel: 'Crop Video to 9:16',
      },
    ],
  },
  {
    slug: 'compress-video-to-exact-size',
    route: '/compress-video-to-exact-size',
    indexLabel: '02',
    shortName: 'Exact-Size Compressor',
    navName: 'Compress',
    cardSummary:
      'Compress MP4 and WebM clips to 10MB for Discord, 16MB for WhatsApp, 25MB for Email, or any custom MB budget with honest bitrate math.',
    metaTitle: 'Compress Video to Exact MB (10MB Discord, 16MB, 25MB)',
    metaDescription:
      'Compress MP4 or WebM videos to exact MB limits (10MB Discord, 16MB WhatsApp, 25MB Email) locally in your browser with WebCodecs. No upload, no watermark.',
    h1: 'Compress Video to Exact MB Size (10MB Discord, 16MB WhatsApp, 25MB Email)',
    lead: 'Calculate exact video and audio bitrates from clip duration, check visual quality advisories upfront, and encode a clean MP4 locally.',
    primaryKeyword: 'compress video to exact file size online',
    canvasAriaLabel: 'Target file-size video compressor preview and bitrate calculator',
    howItWorksSummary:
      'FrameFlow calculates the precise video and audio bitrate budget from your clip duration and chosen megabyte target, reserving 3.5% for MP4 container overhead so files stay under strict platform upload caps. It then re-encodes frames using your browser hardware WebCodecs H.264 encoder and muxes a fast-start MP4 entirely on your device.',
    howItWorksSteps: [
      {
        stage: 'Inspect & Calculate Bitrate',
        detail:
          'Choose 10MB (Discord), 16MB (WhatsApp), 25MB (Email), or a custom MB cap. FrameFlow immediately computes target video bitrate and warns honestly if quality will degrade.',
      },
      {
        stage: 'WebCodecs Re-Encode',
        detail:
          'Frames are decoded, optionally scaled to even dimensions (e.g., 720p), and encoded with backpressure control so the browser stays responsive.',
      },
      {
        stage: 'Fast-Start MP4 Export',
        detail:
          'The compressed stream is muxed cleanly with mp4-muxer, preserving AAC audio when enabled and supported.',
      },
    ],
    browserSupportNotes: [
      'Requires WebCodecs VideoEncoder (supported in Chrome 94+, Edge 94+, Brave, and Safari 16.4+) for hardware-accelerated H.264 MP4 compression.',
      'Audio preservation uses WebCodecs AudioEncoder (AAC) when available in your browser; if unsupported, FrameFlow clearly notifies you and allows clean video-only export.',
    ],
    practicalLimits: [
      'Very long clips (e.g., 10+ minutes) squeezed into 10MB require extremely low bitrates—FrameFlow flags this before encoding and recommends stepping down resolution to 720p or 540p.',
      'Browser RAM limits apply to in-memory MP4 muxing; clips under 300MB and under 5 minutes compress most reliably.',
    ],
    faqs: [
      {
        question: 'How do I compress a video under 10MB for Discord for free without watermarks?',
        answer:
          'Drop your video into FrameFlow, click the 10 MB (Discord) preset, verify the bitrate quality readout (lower the resolution scale under Advanced Controls if the clip is long), and click Compress Video. Your finished MP4 downloads locally with no watermark.',
      },
      {
        question: 'Why does the compressor warn me before encoding very small target sizes?',
        answer:
          'Physics and video codecs have hard limits. If a 4-minute 4K clip is forced into 10MB, the resulting bitrate produces severe blockiness unless resolution is lowered. FrameFlow calculates bits-per-pixel upfront so you never waste time encoding an unusable file.',
      },
      {
        question: 'Does compression keep my audio track synchronized?',
        answer:
          'Yes. When Keep Audio is enabled and your browser supports AAC WebCodecs encoding, FrameFlow decodes the audio track and muxes it alongside the re-encoded video with aligned timestamps.',
      },
    ],
    nextSteps: [
      {
        prompt: 'Sharing publicly and want location and camera tags removed?',
        targetSlug: 'remove-video-metadata',
        ctaLabel: 'Scrub GPS & Metadata',
      },
      {
        prompt: 'Need a crisp thumbnail still from your compressed clip?',
        targetSlug: 'extract-frames-from-video',
        ctaLabel: 'Extract 4K Frames',
      },
    ],
  },
  {
    slug: 'crop-video-aspect-ratio',
    route: '/crop-video-aspect-ratio',
    indexLabel: '03',
    shortName: 'Aspect Ratio & Cropper',
    navName: 'Crop',
    cardSummary:
      'Reframe horizontal clips into 9:16 Reels/Shorts, 1:1 Square, 4:5 Portrait, or 16:9 Landscape with an interactive crop box and live preview.',
    metaTitle: 'Crop Video & Change Aspect Ratio (9:16, 1:1, 4:5, 16:9)',
    metaDescription:
      'Crop video to 9:16 Reels/Shorts, 1:1 Square, 4:5 Portrait, or 16:9 Landscape directly in your browser. Interactive crop box, zero uploads, no watermark.',
    h1: 'Crop Video & Change Aspect Ratio (9:16 Shorts/Reels, 1:1, 4:5, 16:9)',
    lead: 'Drag and resize the interactive crop frame directly over your video, lock social aspect ratios, and export an even-dimension MP4 locally.',
    primaryKeyword: 'crop video to 9:16 online',
    canvasAriaLabel: 'Interactive video aspect ratio cropper preview',
    howItWorksSummary:
      'FrameFlow lets you position a pixel-accurate crop region over your video using instant presets for 9:16 vertical video, 1:1 square posts, 4:5 portrait feeds, or 16:9 widescreen. Every crop coordinate is automatically rounded to even pixel dimensions required by H.264 encoders before exporting cleanly via WebCodecs.',
    howItWorksSteps: [
      {
        stage: 'Pick Aspect Preset',
        detail:
          'Choose 9:16, 1:1, 4:5, 16:9, or Free crop. FrameFlow centers the optimal non-distorted frame automatically.',
      },
      {
        stage: 'Position Over Live Video',
        detail:
          'Drag the crop box or resize handles while scrubbing the video timeline to make sure your subject stays centered.',
      },
      {
        stage: 'Encode Clean MP4',
        detail:
          'Only the cropped pixel region is drawn and encoded via WebCodecs, yielding crisp framing with optional audio preservation.',
      },
    ],
    browserSupportNotes: [
      'Interactive preview and crop framing work in all modern desktop and mobile browsers.',
      'Direct H.264 MP4 export requires WebCodecs VideoEncoder (Chrome, Edge, Brave, Safari 16.4+), with automatic software fallback if hardware acceleration is unavailable.',
    ],
    practicalLimits: [
      'Output width and height are rounded to the nearest even pixel (e.g., 1080x1920) to guarantee compatibility across Instagram, TikTok, YouTube Shorts, and QuickTime.',
      'Cropping re-encodes the video frames; keep clips under 5 minutes for fastest turnaround in browser memory.',
    ],
    faqs: [
      {
        question: 'How do I convert a 16:9 horizontal video to 9:16 vertical without uploading?',
        answer:
          'Open your horizontal MP4 in FrameFlow, select the 9:16 Reels / Shorts preset, drag the framing box left or right to keep your subject centered, and click Export Cropped MP4. All processing happens locally on your machine.',
      },
      {
        question: 'Does cropping stretch or distort my video?',
        answer:
          'No. FrameFlow crops exact source pixels matching your chosen aspect ratio rather than stretching the image, so proportions stay completely natural.',
      },
      {
        question: 'Are exported cropped videos compatible with YouTube Shorts and Instagram Reels?',
        answer:
          'Yes. FrameFlow enforces even pixel dimensions and standard H.264 MP4 fast-start muxing, which uploads cleanly to YouTube Shorts, Instagram Reels, and TikTok.',
      },
    ],
    nextSteps: [
      {
        prompt: 'Cropped your 9:16 Reel? Strip GPS location and camera tags before posting.',
        targetSlug: 'remove-video-metadata',
        ctaLabel: 'Remove Video Metadata',
      },
      {
        prompt: 'File slightly too large for Discord or messaging apps?',
        targetSlug: 'compress-video-to-exact-size',
        ctaLabel: 'Compress to Exact MB',
      },
    ],
  },
  {
    slug: 'reverse-and-speed-video',
    route: '/reverse-and-speed-video',
    indexLabel: '04',
    shortName: 'Speed, Reverse & Boomerang',
    navName: 'Speed',
    cardSummary:
      'Change video playback speed from 0.25x slow motion to 4x timelapse, play clips in reverse, or generate seamless boomerang loops locally.',
    metaTitle: 'Video Speed Changer, Reverse & Boomerang Maker (Free)',
    metaDescription:
      'Speed up or slow down MP4 videos (0.25x to 4x), reverse video playback, or make seamless boomerang loops directly in your browser without watermarks or uploads.',
    h1: 'Video Speed Changer, Reverse & Boomerang Maker (No Watermark)',
    lead: 'Adjust playback from 0.25x slow motion to 4x fast-forward, reverse clips backwards, or create forward-and-back boomerang loops in your browser.',
    primaryKeyword: 'reverse video online no watermark',
    canvasAriaLabel: 'Video speed changer, reverse, and boomerang preview workspace',
    howItWorksSummary:
      'FrameFlow retimes video frames locally using WebCodecs. For Speed adjustments, frames are resampled at your target playback rate from 0.25x to 4x; for Reverse and Boomerang modes, FrameFlow captures compact frame snapshots sequentially and encodes them backwards one frame at a time so GPU decoder pools never deadlock.',
    howItWorksSteps: [
      {
        stage: 'Select Mode & Speed',
        detail:
          'Pick Speed (0.25x–4x), Reverse, or Boomerang loop. Inspect the exact output duration and frame budget before exporting.',
      },
      {
        stage: 'Memory-Safe Frame Processing',
        detail:
          'Frames are encoded sequentially and closed immediately after each encode call to prevent browser tab crashes.',
      },
      {
        stage: 'Audio & Export Handling',
        detail:
          'Reverse, boomerang, and extreme speeds mute audio cleanly by default to avoid distorted artifacts, outputting a clean MP4.',
      },
    ],
    browserSupportNotes: [
      'Uses WebCodecs VideoEncoder and mp4-muxer for smooth H.264 MP4 output on Chrome, Edge, Brave, and Safari 16.4+.',
      'Live speed preview works immediately inside the browser video player before you commit to exporting.',
    ],
    practicalLimits: [
      'Reverse and Boomerang buffer compressed frame snapshots in memory before encoding backwards; for smooth speed and RAM safety, keep Reverse/Boomerang clips under 15 seconds.',
      'Audio is muted automatically when reversing or changing playback speed so there are no harsh clicks or pitch distortion.',
    ],
    faqs: [
      {
        question: 'How do I make a seamless boomerang loop from an MP4 online without watermarks?',
        answer:
          'Load a short clip (ideally 2 to 8 seconds), switch to Boomerang mode, optionally adjust playback speed, and click Export Video. FrameFlow plays your frames forward and then smoothly backwards into a single clean MP4.',
      },
      {
        question: 'Why is audio muted in Reverse and Boomerang modes?',
        answer:
          'Reversing compressed audio or looping it back-to-front usually produces garbled speech and loud clicks at the turnaround point. Muting audio produces a clean visual clip ready for music or sound effects.',
      },
      {
        question: 'Can I make 0.5x slow motion or 2x timelapse videos in my browser?',
        answer:
          'Yes. Select Speed mode and pick 0.25x, 0.5x, 0.75x, 1.25x, 1.5x, 2x, or 4x. FrameFlow recalculates output duration immediately and encodes a smooth MP4.',
      },
    ],
    nextSteps: [
      {
        prompt: 'Turn your boomerang into a vertical 9:16 clip for Stories or Shorts.',
        targetSlug: 'crop-video-aspect-ratio',
        ctaLabel: 'Crop to 9:16 Aspect Ratio',
      },
      {
        prompt: 'Need to shrink the exported clip to fit under 10MB?',
        targetSlug: 'compress-video-to-exact-size',
        ctaLabel: 'Compress Video to Exact MB',
      },
    ],
  },
  {
    slug: 'remove-video-metadata',
    route: '/remove-video-metadata',
    indexLabel: '05',
    shortName: 'Metadata & GPS Scrubber',
    navName: 'Metadata',
    cardSummary:
      'Inspect real MP4, MOV, and WebM container atoms including GPS coordinates, timestamps, and device tags, then export a freshly muxed clean copy.',
    metaTitle: 'Remove Video Metadata & GPS Location (100% Local)',
    metaDescription:
      'Inspect and strip GPS coordinates, camera device tags, creation timestamps, and container metadata from MP4 or MOV videos locally in your browser. Zero uploads.',
    h1: 'Video Metadata & GPS Location Scrubber (100% Local Privacy)',
    lead: 'Inspect actual container atoms directly from your file bytes, verify detected GPS or device tags honestly, and export a freshly muxed clean MP4.',
    primaryKeyword: 'remove metadata from video online',
    canvasAriaLabel: 'Video metadata and GPS atom inspector and scrubber',
    howItWorksSummary:
      'FrameFlow reads your video file binary headers directly in browser memory to parse ISO BMFF boxes (ftyp, moov, mvhd, udta, meta, ©xyz GPS, loci, camera tags) or WebM EBML headers. When you click Scrub Metadata, FrameFlow builds a brand-new minimal MP4 container via WebCodecs and mp4-muxer that excludes all user-data, GPS, and device atoms, then re-inspects the output to verify removal.',
    howItWorksSteps: [
      {
        stage: 'Binary Atom Inspection',
        detail:
          'Safely scans MP4/MOV or WebM container headers with strict bounds checking and lists every tag actually detected—never inventing fake tags.',
      },
      {
        stage: 'Clean Container Rebuild',
        detail:
          'Re-encodes and muxes video (and optional AAC audio) into a fresh minimal MP4 without udta, meta, ©xyz, or creation-date user metadata.',
      },
      {
        stage: 'Before & After Verification',
        detail:
          'Automatically runs the same binary inspector on the cleaned output so you can verify zero sensitive tags remain before downloading.',
      },
    ],
    browserSupportNotes: [
      'Binary metadata inspection works in every modern browser (Chrome, Firefox, Safari, Edge) regardless of codec support.',
      'Clean MP4 export uses WebCodecs VideoEncoder + mp4-muxer; preserves AAC audio when supported.',
    ],
    practicalLimits: [
      'Only container-level metadata (GPS atoms, device strings, timestamps, encoder signatures) is stripped. Visual identifiers burned into the video pixels (like street signs or watermarks) remain unless cropped.',
      'Rebuilding a clean container re-encodes frames locally; very large files (>300MB) take proportionally longer depending on device hardware.',
    ],
    faqs: [
      {
        question: 'How do I remove GPS location and camera info from an MP4 without uploading it?',
        answer:
          'Drop your MP4 or MOV into the Metadata Scrubber. FrameFlow immediately inspects container atoms like ©xyz GPS coordinates, creation timestamps, and camera model strings, then creates a fresh minimal MP4 stripped of those atoms entirely inside your browser.',
      },
      {
        question: 'What if the inspector shows zero sensitive tags on my video?',
        answer:
          'FrameFlow reports container bytes honestly. Many social media downloads or screen recordings already omit GPS atoms—if none are present, FrameFlow tells you clearly instead of manufacturing fake privacy alerts.',
      },
      {
        question: 'Can I verify that metadata was actually removed before downloading?',
        answer:
          'Yes. After scrubbing finishes, FrameFlow automatically inspects the newly created MP4 buffer and displays a side-by-side before-and-after metadata summary.',
      },
    ],
    nextSteps: [
      {
        prompt: 'Want to shrink the cleaned video for email or chat?',
        targetSlug: 'compress-video-to-exact-size',
        ctaLabel: 'Compress to Exact MB',
      },
      {
        prompt: 'Have a screen recording whose timeline scrubber is broken?',
        targetSlug: 'fix-unseekable-video',
        ctaLabel: 'Fix Unseekable Video',
      },
    ],
  },
  {
    slug: 'fix-unseekable-video',
    route: '/fix-unseekable-video',
    indexLabel: '06',
    shortName: 'Unseekable Video Fixer',
    navName: 'Fix Seek',
    cardSummary:
      'Diagnose unseekable WebM screen recordings, missing duration headers, or trailing moov atoms, and rebuild a clean fast-start seekable MP4.',
    metaTitle: 'Fix Unseekable WebM & Broken-Timeline MP4 in Browser',
    metaDescription:
      'Repair unseekable WebM screen recordings, missing duration headers, and broken MP4 seek bars directly in your browser. Rebuilds clean fast-start MP4 locally.',
    h1: 'Fix Unseekable & Broken-Timeline Videos in Your Browser',
    lead: 'Diagnose missing WebM Cues indexes, Infinity duration headers, and late MP4 moov atoms, then rebuild a clean fast-start seekable MP4 locally.',
    primaryKeyword: 'fix unseekable webm video online',
    canvasAriaLabel: 'Unseekable video diagnostics and fast-start MP4 fixer workspace',
    howItWorksSummary:
      'Browser screen recordings (MediaRecorder WebM files) and interrupted captures often omit seek indexes (Cues) or write container metadata at the end of the file, preventing fast-forward and rewind. FrameFlow runs container and playback diagnostics locally and—whenever your browser can decode the stream—rebuilds a properly indexed, Fast-Start MP4 with moov placed upfront for instant seeking.',
    howItWorksSteps: [
      {
        stage: 'Container & Seek Diagnostics',
        detail:
          'Checks EBML Cues/Duration headers, MP4 moov-before-mdat fast-start placement, fragmented moof boxes, and HTML5 player duration/seekability.',
      },
      {
        stage: 'Stream Recovery & Rebuild',
        detail:
          'When decodable, plays/steps through the stream cleanly and re-encodes frames into a fresh MP4 with exact timestamps and fast-start indexing.',
      },
      {
        stage: 'Transparent Failure Reporting',
        detail:
          'If a file is truncated before its header or uses an unsupported codec, FrameFlow states clearly why browser repair is not possible instead of hanging.',
      },
    ],
    browserSupportNotes: [
      'Works best on WebM screen recordings (Chrome/Edge/Firefox MediaRecorder) and MP4 clips with late moov atoms or fragmented moof tracks.',
      'Requires WebCodecs VideoEncoder to output a Fast-Start H.264 MP4.',
    ],
    practicalLimits: [
      'A browser can only repair videos whose underlying video frames can still be decoded by the browser media engine. Severely truncated MP4 files missing their moov atom entirely require a desktop recovery tool such as untrunc or FFmpeg with a reference clip.',
      'For WebM files with Infinity duration, FrameFlow probes the true playback length before rebuilding; very long recordings may take several seconds to resolve duration.',
    ],
    faqs: [
      {
        question: 'Why can I not fast-forward or rewind a WebM screen recording?',
        answer:
          'Browser MediaRecorder writes WebM streams sequentially without going back to insert a Duration header or Cues seek table at the start of the file. Rebuilding the recording into a Fast-Start MP4 adds a complete keyframe index so every player can scrub smoothly.',
      },
      {
        question: 'Can this tool repair any corrupted MP4 file?',
        answer:
          'Be cautious of tools that claim 100% repair. FrameFlow can fix seekability, missing WebM Cues, fragmented MP4s, and trailing moov boxes whenever your browser can decode the video stream. If an MP4 file is physically cut off with no moov index at all, browser decoders cannot read it and FrameFlow will tell you honestly.',
      },
      {
        question: 'What does Fast-Start (moov before mdat) mean?',
        answer:
          'In an MP4 file, the moov box acts as the table of contents. Placing moov before the mdat media payload allows browsers and messaging apps to display duration and jump to any timestamp immediately without downloading the entire file first.',
      },
    ],
    nextSteps: [
      {
        prompt: 'Want to compress the repaired MP4 under 10MB for Discord?',
        targetSlug: 'compress-video-to-exact-size',
        ctaLabel: 'Compress Video to Exact MB',
      },
      {
        prompt: 'Need clean still frames from your fixed screen recording?',
        targetSlug: 'extract-frames-from-video',
        ctaLabel: 'Extract Frames from Video',
      },
    ],
  },
  {
    slug: 'webcodecs-frame-xray-lab',
    route: '/webcodecs-frame-xray-lab',
    indexLabel: '07',
    shortName: 'Frame & GOP X-Ray Lab',
    navName: 'X-Ray Lab',
    cardSummary:
      'Visualize every I-frame keyframe and P/B delta packet on a live bitstream EKG, click any bar to hardware-decode that frame with NAL hex telemetry, and benchmark your browser WebCodecs codec matrix.',
    metaTitle: 'WebCodecs Frame, GOP & Keyframe Bitstream X-Ray Lab',
    metaDescription:
      'Inspect MP4 and WebM I-frame keyframes, GOP intervals, NAL packet hex, and real hardware WebCodecs VideoDecoder/VideoEncoder support directly inside your browser.',
    h1: 'WebCodecs Frame, GOP & Hardware Codec X-Ray Lab',
    lead: 'Demux MP4, MOV, WebM, and MKV video packets locally in browser memory, click any frame on the bitrate EKG to hardware-decode it via WebCodecs, and benchmark your device GPU codecs.',
    primaryKeyword: 'webcodecs frame gop keyframe analyzer online',
    canvasAriaLabel: 'Interactive WebCodecs bitstream packet timeline and frame decoder workspace',
    howItWorksSummary:
      'FrameFlow parses raw ISO BMFF sample tables (stsz, stss, stco, ctts, moof) or Matroska EBML clusters completely client-side to map every compressed video chunk. Selecting any bar locates its nearest preceding IDR keyframe, feeds strictly that minimal packet slice through WebCodecs VideoDecoder, measures actual hardware decode latency, and displays the decoded frame alongside its leading bitstream hex and NAL type.',
    howItWorksSteps: [
      {
        stage: 'Demux Bitstream Packet Map',
        detail:
          'Reads compressed video sample offsets, byte sizes, timestamps, and keyframe flags locally in milliseconds with zero server uploads.',
      },
      {
        stage: 'Interactive EKG Frame Decode',
        detail:
          'Click any bar along the timeline or jump between keyframes to decode that exact frame slice via VideoDecoder and inspect NAL headers.',
      },
      {
        stage: 'Live Codec Matrix & 1s Keyframe Export',
        detail:
          'Benchmark real hardware vs software support across H.264, HEVC, VP8, VP9, and AV1 on your device, or re-encode long-GOP clips to 1-second keyframes.',
      },
    ],
    browserSupportNotes: [
      'Container demuxing, GOP statistics, and NAL hex inspection work across all modern browsers even if hardware decoding for a specific codec is absent.',
      'Interactive frame decoding and live hardware benchmarks require WebCodecs VideoDecoder / VideoEncoder (Chrome 94+, Edge 94+, Brave, Safari 16.4+).',
    ],
    practicalLimits: [
      'In-memory packet parsing supports files up to 300 MB safely inside standard desktop and mobile browser tabs.',
      'Long-GOP videos with 250+ frames between keyframes decode the full slice from the preceding I-frame when clicking a late delta frame—this mirrors how real video players seek.',
    ],
    faqs: [
      {
        question: 'What does the blue vs slate packet chart show in the X-Ray Lab?',
        answer:
          'Each vertical bar represents an actual compressed video packet in your file. Blue bars mark self-contained keyframes (I-frames), while slate bars show smaller predictive delta frames (P/B-frames). Clicking any bar decodes that exact frame via WebCodecs.',
      },
      {
        question: 'How does the Live Device Codec Matrix work without guessing?',
        answer:
          'It queries your browser’s native VideoDecoder.isConfigSupported and VideoEncoder.isConfigSupported APIs directly across H.264, HEVC, VP8, VP9, and AV1 for both prefer-hardware and prefer-software acceleration.',
      },
      {
        question: 'Why would I export a Tight 1s-Keyframe MP4 from the X-Ray Lab?',
        answer:
          'Videos encoded with 5-second or 10-second gaps between keyframes feel sluggish when scrubbing in editors or chat apps. Rebuilding with 1-second keyframes makes timeline seeking snappy.',
      },
    ],
    nextSteps: [
      {
        prompt: 'Found a clip with broken seek headers or Infinity WebM duration?',
        targetSlug: 'fix-unseekable-video',
        ctaLabel: 'Open Unseekable Video Fixer',
      },
      {
        prompt: 'Need to shrink the analyzed video under Discord’s 10MB cap?',
        targetSlug: 'compress-video-to-exact-size',
        ctaLabel: 'Compress Video to Exact MB',
      },
    ],
  },
];

export function getToolBySlug(slug: ToolSlug): ToolDefinition {
  const found = TOOLS_REGISTRY.find((t) => t.slug === slug);
  if (!found) {
    throw new Error(`Unknown tool slug: ${slug}`);
  }
  return found;
}
