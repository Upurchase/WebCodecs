/**
 * Lightweight, zero-dependency EBML (WebM & Matroska .mkv) Video Track Demuxer.
 *
 * Enables hardware/software WebCodecs `VideoDecoder` playback, previewing, and transcoding
 * for `.mkv` and `.webm` files (H.264/AVC, H.265/HEVC, VP8, VP9, AV1) even on browsers or
 * devices where `<video>` fails due to unsupported audio tracks (e.g., AC3/DTS in MKV) or
 * missing EBML Duration/Cues headers.
 */

import type { DemuxedMp4VideoTrack, DemuxedSample } from './mp4-demuxer';

export interface EbmlHeaderProbeResult {
  codec: string;
  codecFamily: 'avc' | 'hevc' | 'vp9' | 'av1' | 'vp8';
  codedWidth: number;
  codedHeight: number;
  displayWidth: number;
  displayHeight: number;
  rotationDegrees: 0 | 90 | 180 | 270;
  durationSeconds: number;
  description?: Uint8Array;
}

interface EbmlElement {
  id: number;
  dataStart: number;
  dataSize: number; // -1 if unknown size
  end: number;
}

function readEbmlId(bytes: Uint8Array, offset: number, limit: number): { id: number; len: number } | null {
  if (offset < 0 || offset >= limit) return null;
  const first = bytes[offset];
  if (first === 0) return null;
  let len = 1;
  let mask = 0x80;
  while (len <= 4 && (first & mask) === 0) {
    mask >>= 1;
    len++;
  }
  if (len > 4 || offset + len > limit) return null;
  let id = 0;
  for (let i = 0; i < len; i++) {
    id = id * 256 + bytes[offset + i];
  }
  return { id, len };
}

function readEbmlVintSize(
  bytes: Uint8Array,
  offset: number,
  limit: number,
  keepLeadingBit = false
): { value: number; len: number; isUnknown: boolean } | null {
  if (offset < 0 || offset >= limit) return null;
  const first = bytes[offset];
  if (first === 0) return null;
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && (first & mask) === 0) {
    mask >>= 1;
    len++;
  }
  if (len > 8 || offset + len > limit) return null;

  let value = keepLeadingBit ? first : first & (mask - 1);
  let allOnes = (first & (mask - 1)) === mask - 1;
  for (let i = 1; i < len; i++) {
    const b = bytes[offset + i];
    if (b !== 0xff) allOnes = false;
    value = value * 256 + b;
  }
  return { value: allOnes ? -1 : value, len, isUnknown: allOnes };
}

function readSignedVint(bytes: Uint8Array, offset: number, limit: number): { value: number; len: number } | null {
  const res = readEbmlVintSize(bytes, offset, limit, false);
  if (!res) return null;
  const bias = Math.pow(2, res.len * 7 - 1) - 1;
  return { value: res.value - bias, len: res.len };
}

function readEbmlElement(bytes: Uint8Array, offset: number, limit: number): EbmlElement | null {
  const idRes = readEbmlId(bytes, offset, limit);
  if (!idRes) return null;
  const sizeRes = readEbmlVintSize(bytes, offset + idRes.len, limit, false);
  if (!sizeRes) return null;
  const dataStart = offset + idRes.len + sizeRes.len;
  const end = sizeRes.isUnknown ? limit : Math.min(limit, dataStart + sizeRes.value);
  return {
    id: idRes.id,
    dataStart,
    dataSize: sizeRes.value,
    end,
  };
}

function readUint(bytes: Uint8Array, start: number, end: number): number {
  let v = 0;
  for (let i = start; i < end; i++) {
    v = v * 256 + bytes[i];
  }
  return v;
}

function readFloat(bytes: Uint8Array, start: number, end: number): number {
  const len = end - start;
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, len);
  if (len === 4) return view.getFloat32(0, false);
  if (len === 8) return view.getFloat64(0, false);
  return 0;
}

function readAsciiString(bytes: Uint8Array, start: number, end: number): string {
  let out = '';
  for (let i = start; i < end; i++) {
    const c = bytes[i];
    if (c === 0) break;
    out += String.fromCharCode(c);
  }
  return out;
}

function buildAvcCodecFromPrivate(avcC: Uint8Array): string {
  if (avcC.length >= 4) {
    return `avc1.${avcC[1].toString(16).padStart(2, '0')}${avcC[2].toString(16).padStart(2, '0')}${avcC[3].toString(16).padStart(2, '0')}`;
  }
  return 'avc1.4d002a';
}

function buildHevcCodecFromPrivate(hvcC: Uint8Array): string {
  if (hvcC.length >= 13) {
    const byte1 = hvcC[1];
    const space = (byte1 >> 6) & 0x03;
    const tierFlag = (byte1 >> 5) & 0x01;
    const profileIdc = byte1 & 0x1f;
    const spacePrefix = ['', 'A', 'B', 'C'][space] || '';
    const compat =
      ((hvcC[2] << 24) | (hvcC[3] << 16) | (hvcC[4] << 8) | hvcC[5]) >>> 0;
    let reversedCompat = 0;
    for (let i = 0; i < 32; i++) {
      if ((compat >>> i) & 1) reversedCompat |= 1 << (31 - i);
    }
    let lastNonZero = 6;
    for (let i = 11; i >= 6; i--) {
      if (hvcC[i] !== 0) {
        lastNonZero = i;
        break;
      }
    }
    const constraintParts: string[] = [];
    for (let i = 6; i <= lastNonZero; i++) {
      constraintParts.push(hvcC[i].toString(16).toUpperCase());
    }
    return `hvc1.${spacePrefix}${profileIdc}.${(reversedCompat >>> 0).toString(16)}.${tierFlag === 1 ? 'H' : 'L'}${hvcC[12]}.${constraintParts.join('.')}`;
  }
  return 'hvc1.1.6.L120.90';
}

function mapMatroskaCodec(
  codecId: string,
  codecPrivate?: Uint8Array
): {
  codec: string;
  codecFamily: EbmlHeaderProbeResult['codecFamily'];
  description?: Uint8Array;
} | null {
  if (codecId === 'V_VP8') {
    return { codec: 'vp8', codecFamily: 'vp8' };
  }
  if (codecId === 'V_VP9') {
    return { codec: 'vp09.00.31.08', codecFamily: 'vp9' };
  }
  if (codecId === 'V_AV1') {
    let codec = 'av01.0.04M.08';
    if (codecPrivate && codecPrivate.length >= 4) {
      const seqProfile = (codecPrivate[1] >> 5) & 0x07;
      const seqLevel = codecPrivate[1] & 0x1f;
      const tier = (codecPrivate[2] >> 7) & 0x01;
      const highBitDepth = (codecPrivate[2] >> 6) & 0x01;
      const bitDepth = highBitDepth ? 10 : 8;
      codec = `av01.${seqProfile}.${String(seqLevel).padStart(2, '0')}${tier ? 'H' : 'M'}.${String(bitDepth).padStart(2, '0')}`;
    }
    return { codec, codecFamily: 'av1' };
  }
  if (codecId === 'V_MPEG4/ISO/AVC') {
    return {
      codec: codecPrivate ? buildAvcCodecFromPrivate(codecPrivate) : 'avc1.4d002a',
      codecFamily: 'avc',
      description: codecPrivate,
    };
  }
  if (codecId === 'V_MPEGH/ISO/HEVC') {
    return {
      codec: codecPrivate ? buildHevcCodecFromPrivate(codecPrivate) : 'hvc1.1.6.L120.90',
      codecFamily: 'hevc',
      description: codecPrivate,
    };
  }
  return null;
}

interface ParsedEbmlTrackMetadata {
  header: EbmlHeaderProbeResult;
  trackNumber: number;
  timecodeScaleNs: number;
  segmentDataStart: number;
  segmentEnd: number;
}

function parseEbmlHeaderAndTrackInfo(bytes: Uint8Array): ParsedEbmlTrackMetadata | null {
  if (
    bytes.byteLength < 16 ||
    bytes[0] !== 0x1a ||
    bytes[1] !== 0x45 ||
    bytes[2] !== 0xdf ||
    bytes[3] !== 0xa3
  ) {
    return null;
  }

  let cursor = 0;
  let segmentEl: EbmlElement | null = null;
  let guard = 0;

  while (cursor < bytes.byteLength && guard < 32) {
    guard++;
    const el = readEbmlElement(bytes, cursor, bytes.byteLength);
    if (!el) break;
    if (el.id === 0x18538067) {
      segmentEl = el;
      break;
    }
    if (el.end <= cursor) break;
    cursor = el.end;
  }
  if (!segmentEl) return null;

  let timecodeScaleNs = 1_000_000; // Default 1ms
  let rawDuration = 0;

  interface CandidateTrack {
    trackNumber: number;
    trackType: number;
    codecId: string;
    codecPrivate?: Uint8Array;
    pixelWidth: number;
    pixelHeight: number;
  }

  let matchedVideoTrack: CandidateTrack | null = null;

  let segCursor = segmentEl.dataStart;
  let segGuard = 0;
  while (segCursor < segmentEl.end && segGuard < 256) {
    segGuard++;
    const el = readEbmlElement(bytes, segCursor, segmentEl.end);
    if (!el) break;

    if (el.id === 0x1549a966) {
      // Info
      let c = el.dataStart;
      while (c < el.end) {
        const sub = readEbmlElement(bytes, c, el.end);
        if (!sub) break;
        if (sub.id === 0x2ad7b1) {
          timecodeScaleNs = readUint(bytes, sub.dataStart, sub.end) || 1_000_000;
        } else if (sub.id === 0x4489) {
          rawDuration = readFloat(bytes, sub.dataStart, sub.end);
        }
        if (sub.end <= c) break;
        c = sub.end;
      }
    } else if (el.id === 0x1654ae6b) {
      // Tracks
      let c = el.dataStart;
      while (c < el.end) {
        const entry = readEbmlElement(bytes, c, el.end);
        if (!entry) break;
        if (entry.id === 0xae) {
          const track: CandidateTrack = {
            trackNumber: 0,
            trackType: 0,
            codecId: '',
            pixelWidth: 0,
            pixelHeight: 0,
          };
          let tc = entry.dataStart;
          while (tc < entry.end) {
            const field = readEbmlElement(bytes, tc, entry.end);
            if (!field) break;
            if (field.id === 0xd7) track.trackNumber = readUint(bytes, field.dataStart, field.end);
            else if (field.id === 0x83) track.trackType = readUint(bytes, field.dataStart, field.end);
            else if (field.id === 0x86) track.codecId = readAsciiString(bytes, field.dataStart, field.end);
            else if (field.id === 0x63a2) track.codecPrivate = bytes.slice(field.dataStart, field.end);
            else if (field.id === 0xe0) {
              // Video settings
              let vc = field.dataStart;
              while (vc < field.end) {
                const vf = readEbmlElement(bytes, vc, field.end);
                if (!vf) break;
                if (vf.id === 0xb0) track.pixelWidth = readUint(bytes, vf.dataStart, vf.end);
                else if (vf.id === 0xba) track.pixelHeight = readUint(bytes, vf.dataStart, vf.end);
                if (vf.end <= vc) break;
                vc = vf.end;
              }
            }
            if (field.end <= tc) break;
            tc = field.end;
          }
          if (track.trackType === 1 && track.pixelWidth > 0 && track.pixelHeight > 0 && !matchedVideoTrack) {
            matchedVideoTrack = track;
          }
        }
        if (entry.end <= c) break;
        c = entry.end;
      }
    } else if (el.id === 0x1f43b675) {
      // Stop header scan at first Cluster
      break;
    }

    if (el.end <= segCursor) break;
    segCursor = el.end;
  }

  if (!matchedVideoTrack) return null;
  const mapped = mapMatroskaCodec(matchedVideoTrack.codecId, matchedVideoTrack.codecPrivate);
  if (!mapped) return null;

  const durationSeconds = rawDuration > 0 ? (rawDuration * timecodeScaleNs) / 1_000_000_000 : 0;

  return {
    header: {
      codec: mapped.codec,
      codecFamily: mapped.codecFamily,
      codedWidth: matchedVideoTrack.pixelWidth,
      codedHeight: matchedVideoTrack.pixelHeight,
      displayWidth: matchedVideoTrack.pixelWidth,
      displayHeight: matchedVideoTrack.pixelHeight,
      rotationDegrees: 0,
      durationSeconds,
      description: mapped.description,
    },
    trackNumber: matchedVideoTrack.trackNumber,
    timecodeScaleNs,
    segmentDataStart: segmentEl.dataStart,
    segmentEnd: segmentEl.end,
  };
}

/**
 * Fast header probe for `.mkv` and `.webm` files using only a <= 2 MB header slice.
 */
export async function probeEbmlMetadataFromFile(file: File): Promise<EbmlHeaderProbeResult | null> {
  if (file.size < 32) return null;
  const head = await file.slice(0, Math.min(file.size, 2 * 1024 * 1024)).arrayBuffer();
  const parsed = parseEbmlHeaderAndTrackInfo(new Uint8Array(head));
  return parsed ? parsed.header : null;
}

/**
 * Demux all video frames from an EBML (WebM / Matroska `.mkv`) ArrayBuffer into WebCodecs samples.
 * Returns a `DemuxedMp4VideoTrack`-compatible object (except `vp8` also supported).
 */
export function demuxEbmlVideoTrack(buffer: ArrayBuffer): (Omit<DemuxedMp4VideoTrack, 'codecFamily'> & {
  codecFamily: DemuxedMp4VideoTrack['codecFamily'] | 'vp8';
}) | null {
  const bytes = new Uint8Array(buffer);
  const meta = parseEbmlHeaderAndTrackInfo(bytes);
  if (!meta) return null;

  const samples: DemuxedSample[] = [];
  const scaleUsPerTick = meta.timecodeScaleNs / 1000;

  let segCursor = meta.segmentDataStart;
  let segGuard = 0;

  while (segCursor < meta.segmentEnd && segGuard < 50_000) {
    segGuard++;
    const el = readEbmlElement(bytes, segCursor, meta.segmentEnd);
    if (!el) break;

    if (el.id === 0x1f43b675) {
      // Cluster
      let clusterTimestampTicks = 0;
      let cc = el.dataStart;
      let clusterGuard = 0;

      while (cc < el.end && clusterGuard < 100_000) {
        clusterGuard++;
        const child = readEbmlElement(bytes, cc, el.end);
        if (!child) break;

        if (child.id === 0xe7) {
          clusterTimestampTicks = readUint(bytes, child.dataStart, child.end);
        } else if (child.id === 0xa3 || child.id === 0xa0) {
          // SimpleBlock (0xA3) or BlockGroup (0xA0) -> Block (0xA1)
          let blockStart = child.dataStart;
          let blockEnd = child.end;
          let isBlockGroup = false;
          let blockDurationTicks = 0;
          let hasReferenceBlock = false;

          if (child.id === 0xa0) {
            isBlockGroup = true;
            blockStart = -1;
            let bgc = child.dataStart;
            while (bgc < child.end) {
              const bgChild = readEbmlElement(bytes, bgc, child.end);
              if (!bgChild) break;
              if (bgChild.id === 0xa1) {
                blockStart = bgChild.dataStart;
                blockEnd = bgChild.end;
              } else if (bgChild.id === 0x9b) {
                blockDurationTicks = readUint(bytes, bgChild.dataStart, bgChild.end);
              } else if (bgChild.id === 0xfb) {
                hasReferenceBlock = true;
              }
              if (bgChild.end <= bgc) break;
              bgc = bgChild.end;
            }
          }

          if (blockStart >= 0 && blockStart + 4 <= blockEnd) {
            const trackVint = readEbmlVintSize(bytes, blockStart, blockEnd, false);
            if (trackVint && trackVint.value === meta.trackNumber) {
              const headerAfterTrack = blockStart + trackVint.len;
              if (headerAfterTrack + 3 <= blockEnd) {
                const relTime = new DataView(
                  bytes.buffer,
                  bytes.byteOffset + headerAfterTrack,
                  2
                ).getInt16(0, false);
                const flags = bytes[headerAfterTrack + 2];
                const lacing = (flags >> 1) & 0x03;
                const isKeyFrame = isBlockGroup ? !hasReferenceBlock : (flags & 0x80) !== 0;
                const payloadStart = headerAfterTrack + 3;
                const absTicks = Math.max(0, clusterTimestampTicks + relTime);
                const timestampUs = Math.round(absTicks * scaleUsPerTick);
                const durUs =
                  blockDurationTicks > 0 ? Math.round(blockDurationTicks * scaleUsPerTick) : 33_333;

                if (lacing === 0) {
                  const frameSize = blockEnd - payloadStart;
                  if (frameSize > 0) {
                    samples.push({
                      index: samples.length,
                      offset: payloadStart,
                      size: frameSize,
                      timestampUs,
                      durationUs: durUs,
                      isKeyFrame: isKeyFrame || samples.length === 0,
                    });
                  }
                } else if (payloadStart < blockEnd) {
                  // Handle Xiph (1), Fixed-size (2), or EBML (3) lacing cleanly
                  const frameCount = bytes[payloadStart] + 1;
                  let p = payloadStart + 1;
                  const frameSizes: number[] = [];

                  if (lacing === 1) {
                    let sum = 0;
                    for (let f = 0; f < frameCount - 1 && p < blockEnd; f++) {
                      let sz = 0;
                      while (p < blockEnd) {
                        const b = bytes[p++];
                        sz += b;
                        if (b !== 255) break;
                      }
                      frameSizes.push(sz);
                      sum += sz;
                    }
                    frameSizes.push(Math.max(0, blockEnd - p - sum));
                  } else if (lacing === 2) {
                    const totalPayload = blockEnd - p;
                    const each = Math.floor(totalPayload / frameCount);
                    for (let f = 0; f < frameCount; f++) frameSizes.push(each);
                  } else if (lacing === 3) {
                    let prevSize = 0;
                    let sum = 0;
                    for (let f = 0; f < frameCount - 1 && p < blockEnd; f++) {
                      if (f === 0) {
                        const firstSz = readEbmlVintSize(bytes, p, blockEnd, false);
                        if (!firstSz) break;
                        p += firstSz.len;
                        prevSize = firstSz.value;
                      } else {
                        const delta = readSignedVint(bytes, p, blockEnd);
                        if (!delta) break;
                        p += delta.len;
                        prevSize += delta.value;
                      }
                      frameSizes.push(prevSize);
                      sum += prevSize;
                    }
                    frameSizes.push(Math.max(0, blockEnd - p - sum));
                  }

                  let frameOff = p;
                  const subDurUs = Math.max(1000, Math.round(durUs / Math.max(1, frameSizes.length)));
                  for (let f = 0; f < frameSizes.length; f++) {
                    const sz = frameSizes[f];
                    if (sz > 0 && frameOff + sz <= blockEnd) {
                      samples.push({
                        index: samples.length,
                        offset: frameOff,
                        size: sz,
                        timestampUs: timestampUs + f * subDurUs,
                        durationUs: subDurUs,
                        isKeyFrame: (isKeyFrame && f === 0) || samples.length === 0,
                      });
                    }
                    frameOff += sz;
                  }
                }
              }
            }
          }
        }

        if (child.end <= cc) break;
        cc = child.end;
      }
    }

    if (el.end <= segCursor) break;
    segCursor = el.end;
  }

  if (samples.length === 0) return null;

  // Estimate frame durations cleanly from consecutive samples
  samples.sort((a, b) => a.timestampUs - b.timestampUs);
  for (let i = 0; i < samples.length - 1; i++) {
    const delta = samples[i + 1].timestampUs - samples[i].timestampUs;
    if (delta > 1000 && delta < 1_000_000) {
      samples[i].durationUs = delta;
    }
    samples[i].index = i;
  }
  samples[samples.length - 1].index = samples.length - 1;

  const last = samples[samples.length - 1];
  const computedDuration = (last.timestampUs + last.durationUs - samples[0].timestampUs) / 1_000_000;
  const durationSeconds = Math.max(meta.header.durationSeconds, computedDuration, samples.length / 30);

  return {
    codec: meta.header.codec,
    codecFamily: meta.header.codecFamily,
    description: meta.header.description,
    codedWidth: meta.header.codedWidth,
    codedHeight: meta.header.codedHeight,
    displayWidth: meta.header.displayWidth,
    displayHeight: meta.header.displayHeight,
    rotationDegrees: 0,
    timescale: 1000,
    durationSeconds,
    samples,
  };
}
