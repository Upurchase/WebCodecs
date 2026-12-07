/**
 * Defensive, zero-dependency binary container inspector for ISO BMFF (MP4 / MOV)
 * and EBML (WebM / Matroska) video files.
 *
 * Designed specifically for reliability:
 * - Strictly bounds-checks every box/atom size so malformed or truncated atoms
 *   never crash or loop infinitely.
 * - Never relies on fragile UMD global scripts or unguarded DataStream properties.
 * - Reports honest findings: container brand, moov/mdat fast-start placement,
 *   fragmented moof tracks, creation date, encoder software, and GPS/location atoms.
 */

export interface MetadataTag {
  key: string;
  label: string;
  value: string;
  category: 'location' | 'device' | 'container' | 'timing';
  sensitive: boolean;
}

export interface ContainerInspection {
  format:
    | 'MP4 / ISO BMFF'
    | 'QuickTime MOV'
    | 'WebM / Matroska'
    | 'AVI (RIFF)'
    | 'Ogg Video'
    | 'Flash Video (FLV)'
    | 'MPEG-TS / PS'
    | 'Unknown';
  majorBrand: string | null;
  topLevelBoxes: string[];
  hasMoov: boolean;
  hasMdat: boolean;
  isFastStart: boolean | null;
  isFragmented: boolean;
  hasWebmCues: boolean | null;
  hasWebmDuration: boolean | null;
  codecHints: string[];
  tags: MetadataTag[];
  sensitiveTagCount: number;
  warnings: string[];
  seekabilityDiagnosis: {
    status: 'healthy' | 'suboptimal' | 'unseekable-likely' | 'unknown';
    summary: string;
    canRebuildInBrowser: boolean;
  };
}

const MP4_EPOCH_OFFSET_SECONDS = 2082844800; // Seconds between 1904-01-01 and 1970-01-01

function readAscii(view: DataView, offset: number, length: number): string {
  if (offset < 0 || offset + length > view.byteLength) return '';
  let out = '';
  for (let i = 0; i < length; i++) {
    const code = view.getUint8(offset + i);
    out += code >= 32 && code <= 126 ? String.fromCharCode(code) : '.';
  }
  return out;
}

function readCleanUtf8(bytes: Uint8Array, offset: number, length: number): string {
  if (offset < 0 || offset + length > bytes.byteLength || length <= 0) return '';
  try {
    const slice = bytes.subarray(offset, offset + length);
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(slice);
    return decoded.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  } catch {
    return '';
  }
}

/**
 * Parse ISO 6709 GPS string such as "+37.3318-122.0312+015.00/" found in MP4/MOV ©xyz atoms.
 */
export function parseIso6709Location(raw: string): string | null {
  const match = raw.match(/([+-]\d{1,3}(?:\.\d+)?)([+-]\d{1,3}(?:\.\d+)?)(?:([+-]\d+(?:\.\d+)?))?/);
  if (!match) return null;
  const lat = Number.parseFloat(match[1]);
  const lon = Number.parseFloat(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const latDir = lat >= 0 ? 'N' : 'S';
  const lonDir = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}° ${latDir}, ${Math.abs(lon).toFixed(4)}° ${lonDir}`;
}

function isEbmlSignature(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  );
}

/**
 * Search for a short byte signature inside a Uint8Array cleanly.
 */
function indexOfSignature(haystack: Uint8Array, needle: number[], maxScanBytes?: number): number {
  const limit = Math.min(haystack.byteLength, maxScanBytes ?? haystack.byteLength) - needle.length;
  for (let i = 0; i <= limit; i++) {
    let matched = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

/**
 * Inspect an MP4/MOV or WebM container buffer safely without throwing on malformed input.
 */
export function inspectContainerBuffer(buffer: ArrayBuffer, fileName = ''): ContainerInspection {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const warnings: string[] = [];
  const tags: MetadataTag[] = [];
  const codecHints = new Set<string>();
  const topLevelBoxes: string[] = [];

  if (bytes.byteLength < 12) {
    return {
      format: 'Unknown',
      majorBrand: null,
      topLevelBoxes: [],
      hasMoov: false,
      hasMdat: false,
      isFastStart: null,
      isFragmented: false,
      hasWebmCues: null,
      hasWebmDuration: null,
      codecHints: [],
      tags: [],
      sensitiveTagCount: 0,
      warnings: ['File is too small (<12 bytes) to contain a valid video header.'],
      seekabilityDiagnosis: {
        status: 'unknown',
        summary: 'File header is incomplete or empty.',
        canRebuildInBrowser: false,
      },
    };
  }

  // 1. Check EBML (WebM / Matroska)
  if (isEbmlSignature(bytes)) {
    // EBML Element IDs:
    // Segment Cues: 0x1C 0x53 0xBB 0x6B
    // First Cluster: 0x1F 0x43 0xB6 0x75
    // Duration float element inside Segment Info: 0x44 0x89 (must appear before first Cluster)
    const firstClusterOffset = indexOfSignature(bytes, [0x1f, 0x43, 0xb6, 0x75], Math.min(bytes.byteLength, 64 * 1024));
    const headerRegionLimit =
      firstClusterOffset > 0 ? firstClusterOffset : Math.min(bytes.byteLength, 4096);
    const hasCues = indexOfSignature(bytes, [0x1c, 0x53, 0xbb, 0x6b]) !== -1;
    const hasDuration = indexOfSignature(bytes, [0x44, 0x89], headerRegionLimit) !== -1;

    const asciiSample = readCleanUtf8(bytes, 0, Math.min(bytes.byteLength, 64 * 1024));
    if (asciiSample.includes('V_VP8')) codecHints.add('VP8');
    if (asciiSample.includes('V_VP9')) codecHints.add('VP9');
    if (asciiSample.includes('V_AV1')) codecHints.add('AV1');
    if (asciiSample.includes('V_MPEG4/ISO/AVC')) codecHints.add('H.264 (AVC)');
    if (asciiSample.includes('V_MPEGH/ISO/HEVC')) codecHints.add('H.265 (HEVC)');
    if (asciiSample.includes('A_OPUS')) codecHints.add('Opus');
    if (asciiSample.includes('A_VORBIS')) codecHints.add('Vorbis');
    if (asciiSample.includes('A_AAC')) codecHints.add('AAC');
    if (asciiSample.includes('A_AC3') || asciiSample.includes('A_EAC3')) codecHints.add('AC-3 / E-AC-3');

    tags.push({
      key: 'ebml.container',
      label: 'Container Format',
      value: asciiSample.toLowerCase().includes('matroska') ? 'Matroska (MKV)' : 'WebM (EBML)',
      category: 'container',
      sensitive: false,
    });

    if (asciiSample.includes('Chrome') || asciiSample.includes('Firefox') || asciiSample.includes('Lavf')) {
      const appMatch = asciiSample.match(/(Chrome|Firefox|Lavf[\d.]+|Chromium)/);
      if (appMatch) {
        tags.push({
          key: 'ebml.writingApp',
          label: 'Writing Application',
          value: appMatch[1],
          category: 'device',
          sensitive: true,
        });
      }
    }

    const seekStatus = !hasCues || !hasDuration ? 'unseekable-likely' : 'healthy';
    const seekSummary = !hasCues
      ? 'WebM Cues seek index was not detected (common in browser MediaRecorder screen captures). Rebuilding into a fast-start MP4 restores instant timeline scrubbing.'
      : !hasDuration
        ? 'WebM header lacks an explicit Duration element, which causes players to display unknown length until the end.'
        : 'WebM Cues index and duration header are present.';

    return {
      format: 'WebM / Matroska',
      majorBrand: 'webm',
      topLevelBoxes: ['EBML', 'Segment', ...(hasCues ? ['Cues'] : [])],
      hasMoov: false,
      hasMdat: false,
      isFastStart: hasCues,
      isFragmented: false,
      hasWebmCues: hasCues,
      hasWebmDuration: hasDuration,
      codecHints: Array.from(codecHints),
      tags,
      sensitiveTagCount: tags.filter((t) => t.sensitive).length,
      warnings,
      seekabilityDiagnosis: {
        status: seekStatus,
        summary: seekSummary,
        canRebuildInBrowser: true,
      },
    };
  }

  // 1b. Detect non-ISO / non-EBML common video containers (AVI, Ogg, FLV, MPEG-TS/PS) cleanly
  const riffHead = readAscii(view, 0, 4);
  const aviTag = readAscii(view, 8, 4);
  if (riffHead === 'RIFF' && aviTag === 'AVI ') {
    return {
      format: 'AVI (RIFF)',
      majorBrand: 'AVI',
      topLevelBoxes: ['RIFF', 'hdrl', 'movi'],
      hasMoov: false,
      hasMdat: false,
      isFastStart: null,
      isFragmented: false,
      hasWebmCues: null,
      hasWebmDuration: null,
      codecHints: ['AVI Video'],
      tags: [],
      sensitiveTagCount: 0,
      warnings: ['AVI containers rely on native browser <video> support and may need desktop conversion if using legacy DivX/Xvid codecs.'],
      seekabilityDiagnosis: {
        status: 'unknown',
        summary: 'AVI container detected. Standard MP4/WebM/MKV containers offer broader WebCodecs hardware support.',
        canRebuildInBrowser: false,
      },
    };
  }
  if (riffHead === 'OggS') {
    return {
      format: 'Ogg Video',
      majorBrand: 'Ogg',
      topLevelBoxes: ['OggS'],
      hasMoov: false,
      hasMdat: false,
      isFastStart: null,
      isFragmented: false,
      hasWebmCues: null,
      hasWebmDuration: null,
      codecHints: ['Theora / Vorbis / Opus'],
      tags: [],
      sensitiveTagCount: 0,
      warnings: [],
      seekabilityDiagnosis: {
        status: 'healthy',
        summary: 'Ogg container detected. Browser playback support varies by OS.',
        canRebuildInBrowser: true,
      },
    };
  }
  if (bytes[0] === 0x46 && bytes[1] === 0x4c && bytes[2] === 0x56) {
    return {
      format: 'Flash Video (FLV)',
      majorBrand: 'FLV',
      topLevelBoxes: ['FLV'],
      hasMoov: false,
      hasMdat: false,
      isFastStart: null,
      isFragmented: false,
      hasWebmCues: null,
      hasWebmDuration: null,
      codecHints: ['FLV Stream'],
      tags: [],
      sensitiveTagCount: 0,
      warnings: ['Legacy FLV containers are not natively playable in modern browser WebCodecs pipelines.'],
      seekabilityDiagnosis: {
        status: 'unknown',
        summary: 'Legacy Flash Video (FLV) detected.',
        canRebuildInBrowser: false,
      },
    };
  }
  if ((bytes[0] === 0x47 && bytes.byteLength > 376 && bytes[188] === 0x47 && bytes[376] === 0x47) ||
      (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0xba)) {
    return {
      format: 'MPEG-TS / PS',
      majorBrand: 'MPEG',
      topLevelBoxes: ['TS/PS'],
      hasMoov: false,
      hasMdat: false,
      isFastStart: null,
      isFragmented: false,
      hasWebmCues: null,
      hasWebmDuration: null,
      codecHints: ['MPEG Transport/Program Stream'],
      tags: [],
      sensitiveTagCount: 0,
      warnings: ['MPEG-TS/PS broadcast streams have limited browser <video> decoder support.'],
      seekabilityDiagnosis: {
        status: 'unknown',
        summary: 'MPEG-TS/PS stream detected.',
        canRebuildInBrowser: false,
      },
    };
  }

  // 2. Parse ISO BMFF (MP4 / MOV) top-level and nested metadata boxes safely
  let offset = 0;
  let iterations = 0;
  const maxIterations = 512;
  let majorBrand: string | null = null;
  let moovOffset = -1;
  let mdatOffset = -1;
  let isFragmented = false;

  const inspectSubBoxes = (start: number, end: number, depth: number) => {
    if (depth > 5) return;
    let cursor = start;
    let subIter = 0;

    while (cursor + 8 <= end && subIter < 256) {
      subIter++;
      const size32 = view.getUint32(cursor, false);
      const boxType = readAscii(view, cursor + 4, 4);
      let boxSize = size32;
      let headerSize = 8;

      if (size32 === 1 && cursor + 16 <= end) {
        // 64-bit extended box size
        const hi = view.getUint32(cursor + 8, false);
        const lo = view.getUint32(cursor + 12, false);
        boxSize = hi * 4294967296 + lo;
        headerSize = 16;
      } else if (size32 === 0) {
        boxSize = end - cursor;
      }

      if (boxSize < headerSize || cursor + boxSize > end) {
        warnings.push(`Skipped truncated or out-of-bounds box "${boxType}" at byte ${cursor}.`);
        break;
      }

      const payloadStart = cursor + headerSize;
      const payloadEnd = cursor + boxSize;

      // mvhd: Movie Header Box (creation/modification timestamps)
      if (boxType === 'mvhd' && payloadStart + 20 <= payloadEnd) {
        const version = view.getUint8(payloadStart);
        let creationSec = 0;
        if (version === 0 && payloadStart + 12 <= payloadEnd) {
          creationSec = view.getUint32(payloadStart + 4, false);
        } else if (version === 1 && payloadStart + 20 <= payloadEnd) {
          const hi = view.getUint32(payloadStart + 4, false);
          const lo = view.getUint32(payloadStart + 8, false);
          creationSec = hi * 4294967296 + lo;
        }
        if (creationSec > MP4_EPOCH_OFFSET_SECONDS) {
          const unixMs = (creationSec - MP4_EPOCH_OFFSET_SECONDS) * 1000;
          const date = new Date(unixMs);
          if (!Number.isNaN(date.getTime()) && date.getUTCFullYear() >= 1995 && date.getUTCFullYear() <= 2100) {
            tags.push({
              key: 'mvhd.creationTime',
              label: 'Container Creation Timestamp',
              value: date.toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
              category: 'timing',
              sensitive: true,
            });
          }
        }
      }

      // Codec hints inside stsd or box types
      if (boxType === 'avc1' || boxType === 'avc3') codecHints.add('H.264 (AVC)');
      if (boxType === 'hvc1' || boxType === 'hev1') codecHints.add('H.265 (HEVC)');
      if (boxType === 'vp09') codecHints.add('VP9');
      if (boxType === 'av01') codecHints.add('AV1');
      if (boxType === 'mp4a') codecHints.add('AAC');

      // GPS location atoms: ©xyz (0xA9 78 79 7A) or loci
      const rawTypeByte0 = view.getUint8(cursor + 4);
      const suffix3 = readAscii(view, cursor + 5, 3);
      if (rawTypeByte0 === 0xa9 && suffix3 === 'xyz') {
        const rawText = readCleanUtf8(bytes, payloadStart, Math.min(128, payloadEnd - payloadStart));
        const parsedCoords = parseIso6709Location(rawText);
        tags.push({
          key: 'udta.xyz',
          label: 'GPS Coordinates (ISO 6709 ©xyz)',
          value: parsedCoords || rawText || 'Present in container',
          category: 'location',
          sensitive: true,
        });
      } else if (boxType === 'loci') {
        const rawText = readCleanUtf8(bytes, payloadStart + 4, Math.min(128, payloadEnd - payloadStart - 4));
        tags.push({
          key: 'udta.loci',
          label: 'Location Atom (loci)',
          value: rawText || 'Location metadata present',
          category: 'location',
          sensitive: true,
        });
      } else if (rawTypeByte0 === 0xa9 && suffix3 === 'too') {
        const rawText = readCleanUtf8(bytes, payloadStart, Math.min(128, payloadEnd - payloadStart));
        if (rawText) {
          tags.push({
            key: 'ilst.encoder',
            label: 'Encoding Software (©too)',
            value: rawText.replace(/^data\s*/i, '').trim() || rawText,
            category: 'device',
            sensitive: true,
          });
        }
      } else if (rawTypeByte0 === 0xa9 && (suffix3 === 'mak' || suffix3 === 'mod' || suffix3 === 'swr')) {
        const rawText = readCleanUtf8(bytes, payloadStart, Math.min(128, payloadEnd - payloadStart));
        if (rawText) {
          const labelMap: Record<string, string> = {
            mak: 'Camera Manufacturer (©mak)',
            mod: 'Camera Model (©mod)',
            swr: 'Device Firmware (©swr)',
          };
          tags.push({
            key: `udta.${suffix3}`,
            label: labelMap[suffix3] || `Device Tag (©${suffix3})`,
            value: rawText,
            category: 'device',
            sensitive: true,
          });
        }
      } else if (boxType === 'udta' || boxType === 'meta') {
        // Also scan inside udta/meta for Apple QuickTime keys like com.apple.quicktime.location.ISO6709
        const scanLen = Math.min(payloadEnd - payloadStart, 32 * 1024);
        const textChunk = readCleanUtf8(bytes, payloadStart, scanLen);
        if (textChunk.includes('location.ISO6709')) {
          const locMatch = parseIso6709Location(textChunk);
          if (locMatch && !tags.some((t) => t.category === 'location')) {
            tags.push({
              key: 'quicktime.location',
              label: 'QuickTime GPS Location',
              value: locMatch,
              category: 'location',
              sensitive: true,
            });
          }
        }
        if (textChunk.includes('com.apple.quicktime.model') && !tags.some((t) => t.key === 'udta.mod')) {
          tags.push({
            key: 'quicktime.model',
            label: 'QuickTime Device Metadata',
            value: 'Apple QuickTime device keys detected inside meta atom',
            category: 'device',
            sensitive: true,
          });
        }
      }

      // Recurse into standard container boxes
      if (['moov', 'trak', 'mdia', 'minf', 'stbl', 'udta', 'ilst'].includes(boxType)) {
        inspectSubBoxes(payloadStart, payloadEnd, depth + 1);
      } else if (boxType === 'meta' && payloadStart + 4 < payloadEnd) {
        // FullBox meta has 4-byte version/flags header before child boxes
        inspectSubBoxes(payloadStart + 4, payloadEnd, depth + 1);
      } else if (boxType === 'stsd' && payloadStart + 8 < payloadEnd) {
        inspectSubBoxes(payloadStart + 8, payloadEnd, depth + 1);
      }

      cursor += boxSize;
    }
  };

  while (offset + 8 <= bytes.byteLength && iterations < maxIterations) {
    iterations++;
    const size32 = view.getUint32(offset, false);
    const boxType = readAscii(view, offset + 4, 4);
    let boxSize = size32;
    let headerSize = 8;

    if (size32 === 1 && offset + 16 <= bytes.byteLength) {
      const hi = view.getUint32(offset + 8, false);
      const lo = view.getUint32(offset + 12, false);
      boxSize = hi * 4294967296 + lo;
      headerSize = 16;
    } else if (size32 === 0) {
      boxSize = bytes.byteLength - offset;
    }

    if (boxSize < headerSize || offset + boxSize > bytes.byteLength) {
      warnings.push(`Stopped parsing at byte ${offset}: box "${boxType}" exceeds file length.`);
      break;
    }

    topLevelBoxes.push(boxType);

    if (boxType === 'ftyp' && offset + 12 <= bytes.byteLength) {
      majorBrand = readAscii(view, offset + 8, 4).trim();
    } else if (boxType === 'moov') {
      moovOffset = offset;
      inspectSubBoxes(offset + headerSize, offset + boxSize, 1);
    } else if (boxType === 'mdat') {
      if (mdatOffset === -1) mdatOffset = offset;
    } else if (boxType === 'moof') {
      isFragmented = true;
    } else if (boxType === 'udta' || boxType === 'meta') {
      inspectSubBoxes(offset + headerSize, offset + boxSize, 1);
    }

    offset += boxSize;
  }

  const isIsoBmff = topLevelBoxes.includes('ftyp') || topLevelBoxes.includes('moov');
  if (!isIsoBmff) {
    const ext = fileName.split('.').pop()?.toUpperCase() || 'Unknown';
    return {
      format: 'Unknown',
      majorBrand: null,
      topLevelBoxes,
      hasMoov: false,
      hasMdat: false,
      isFastStart: null,
      isFragmented: false,
      hasWebmCues: null,
      hasWebmDuration: null,
      codecHints: [],
      tags: [
        {
          key: 'file.ext',
          label: 'Detected Extension',
          value: ext,
          category: 'container',
          sensitive: false,
        },
      ],
      sensitiveTagCount: 0,
      warnings: [
        'Container is not a standard ISO BMFF (MP4/MOV) or WebM header. Browser playback fallback will determine whether frames can be decoded.',
      ],
      seekabilityDiagnosis: {
        status: 'unknown',
        summary: 'Unrecognized binary header. If your browser can play this clip, FrameFlow can attempt to re-encode a clean MP4.',
        canRebuildInBrowser: true,
      },
    };
  }

  const format: ContainerInspection['format'] =
    majorBrand === 'qt' || majorBrand === 'qt  ' ? 'QuickTime MOV' : 'MP4 / ISO BMFF';

  if (majorBrand) {
    tags.unshift({
      key: 'ftyp.brand',
      label: 'Major Brand (ftyp)',
      value: majorBrand,
      category: 'container',
      sensitive: false,
    });
  }

  const hasMoov = moovOffset !== -1;
  const hasMdat = mdatOffset !== -1;
  const isFastStart = hasMoov && hasMdat ? moovOffset < mdatOffset : null;

  if (codecHints.has('H.265 (HEVC)')) {
    warnings.push(
      'HEVC / H.265 video track detected. Some desktop browsers cannot decode HEVC natively—if playback fails, convert or test in Safari/Chrome with hardware HEVC support.'
    );
  }

  let seekStatus: ContainerInspection['seekabilityDiagnosis']['status'] = 'healthy';
  let seekSummary = 'MP4 moov index is placed before media data (Fast-Start enabled) for instant seeking.';

  if (!hasMoov) {
    seekStatus = 'unseekable-likely';
    seekSummary =
      'Missing moov atom index. A truncated MP4 without a moov atom usually cannot be played or repaired solely in a browser.';
  } else if (isFragmented) {
    seekStatus = 'suboptimal';
    seekSummary =
      'Fragmented MP4 (moof) detected. Rebuilding into a single contiguous Fast-Start MP4 improves timeline scrubbing across editors and messaging apps.';
  } else if (isFastStart === false) {
    seekStatus = 'suboptimal';
    seekSummary =
      'MP4 moov index sits at the end of the file (after mdat). Rebuilding moves the index to the front (Fast-Start) for faster web streaming and seeking.';
  }

  // Deduplicate tags by key
  const uniqueTags = Array.from(new Map(tags.map((t) => [t.key, t])).values());

  return {
    format,
    majorBrand,
    topLevelBoxes,
    hasMoov,
    hasMdat,
    isFastStart,
    isFragmented,
    hasWebmCues: null,
    hasWebmDuration: null,
    codecHints: Array.from(codecHints),
    tags: uniqueTags,
    sensitiveTagCount: uniqueTags.filter((t) => t.sensitive).length,
    warnings,
    seekabilityDiagnosis: {
      status: seekStatus,
      summary: seekSummary,
      canRebuildInBrowser: hasMoov,
    },
  };
}

/**
 * Zero out ISO BMFF creation_time and modification_time fields inside mvhd, tkhd, and mdhd boxes.
 * Setting epoch-0 timestamps conforms to ISO/IEC 14496-12 and prevents newly muxed MP4 exports
 * from leaking the local device clock timestamp after metadata scrubbing.
 */
export function zeroMp4Timestamps(buffer: ArrayBuffer): ArrayBuffer {
  const copy = buffer.slice(0);
  const view = new DataView(copy);

  const walk = (start: number, end: number, depth: number) => {
    if (depth > 5) return;
    let cursor = start;
    let iter = 0;
    while (cursor + 8 <= end && iter < 512) {
      iter++;
      const size32 = view.getUint32(cursor, false);
      const boxType = readAscii(view, cursor + 4, 4);
      let boxSize = size32;
      let headerSize = 8;
      if (size32 === 1 && cursor + 16 <= end) {
        const hi = view.getUint32(cursor + 8, false);
        const lo = view.getUint32(cursor + 12, false);
        boxSize = hi * 4294967296 + lo;
        headerSize = 16;
      } else if (size32 === 0) {
        boxSize = end - cursor;
      }

      if (boxSize < headerSize || cursor + boxSize > end) break;

      const payloadStart = cursor + headerSize;
      const payloadEnd = cursor + boxSize;

      if (boxType === 'mvhd' || boxType === 'tkhd' || boxType === 'mdhd') {
        if (payloadStart + 12 <= payloadEnd) {
          const version = view.getUint8(payloadStart);
          if (version === 0 && payloadStart + 12 <= payloadEnd) {
            // 32-bit creation_time (offset +4) and modification_time (offset +8)
            view.setUint32(payloadStart + 4, 0, false);
            view.setUint32(payloadStart + 8, 0, false);
          } else if (version === 1 && payloadStart + 20 <= payloadEnd) {
            // 64-bit creation_time (+4..+11) and modification_time (+12..+19)
            view.setUint32(payloadStart + 4, 0, false);
            view.setUint32(payloadStart + 8, 0, false);
            view.setUint32(payloadStart + 12, 0, false);
            view.setUint32(payloadStart + 16, 0, false);
          }
        }
      } else if (['moov', 'trak', 'mdia'].includes(boxType)) {
        walk(payloadStart, payloadEnd, depth + 1);
      }

      cursor += boxSize;
    }
  };

  walk(0, copy.byteLength, 0);
  return copy;
}

