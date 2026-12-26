/**
 * Audio utility functions for Voice Live API
 */

import type { VoiceLiveEvent } from '../types';

export interface PcmAudioMetrics {
  /** Duration in milliseconds. */
  durationMs: number;
  /** Maximum absolute sample level, normalized to the range 0–1. */
  peak: number;
}

/**
 * Summarize interleaved signed PCM16 samples without retaining or modifying the buffer.
 * The buffer uses the same native-endian Int16 representation as the capture pipeline.
 *
 * @param buffer - Complete PCM16 frames
 * @param sampleRate - Frames per second
 * @param channels - Interleaved channels per frame (default 1)
 * @throws RangeError if the sample rate, channel count, or frame alignment is invalid
 */
export function summarizePcmAudio(
  buffer: ArrayBuffer,
  sampleRate: number,
  channels = 1
): PcmAudioMetrics {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('Sample rate must be a positive finite number');
  }
  if (!Number.isSafeInteger(channels) || channels <= 0) {
    throw new RangeError('Channels must be a positive safe integer');
  }
  if (buffer.byteLength % Int16Array.BYTES_PER_ELEMENT !== 0) {
    throw new RangeError('PCM16 buffer must contain complete samples');
  }

  const samples = new Int16Array(buffer);
  if (samples.length % channels !== 0) {
    throw new RangeError('PCM16 buffer must contain complete frames');
  }

  let peak = 0;
  for (const sample of samples) {
    peak = Math.max(peak, Math.abs(sample));
  }
  return { durationMs: (samples.length / channels / sampleRate) * 1000, peak: peak / 32768 };
}

/**
 * Convert ArrayBuffer to base64 string safely (without stack overflow)
 * Uses chunking to avoid spreading large arrays
 *
 * @param buffer - Audio data as ArrayBuffer
 * @returns Base64 encoded string
 *
 * @example
 * ```tsx
 * const { startCapture } = useAudioCapture({
 *   sampleRate: 24000,
 *   onAudioData: (audioData) => {
 *     const base64 = arrayBufferToBase64(audioData);
 *     sendEvent({ type: 'input_audio_buffer.append', audio: base64 });
 *   }
 * });
 * ```
 */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const uint8Array = new Uint8Array(buffer);
  const chunkSize = 0x8000; // 32KB chunks to avoid stack overflow
  let binary = '';

  for (let i = 0; i < uint8Array.length; i += chunkSize) {
    const chunk = uint8Array.subarray(i, Math.min(i + chunkSize, uint8Array.length));
    binary += String.fromCharCode(...Array.from(chunk));
  }

  return btoa(binary);
}

/**
 * Helper to create audio data callback for Voice Live API
 * Automatically handles base64 encoding
 *
 * @param sendEvent - The sendEvent function from useVoiceLive hook
 * @returns Callback function for useAudioCapture
 *
 * @example
 * ```tsx
 * const { sendEvent } = useVoiceLive(config);
 * const { startCapture } = useAudioCapture({
 *   sampleRate: 24000,
 *   onAudioData: createAudioDataCallback(sendEvent)
 * });
 * ```
 */
export function createAudioDataCallback(sendEvent: (event: VoiceLiveEvent) => void) {
  return (audioData: ArrayBuffer) => {
    const base64Audio = arrayBufferToBase64(audioData);
    sendEvent({
      type: 'input_audio_buffer.append',
      audio: base64Audio,
    });
  };
}

/**
 * Build getUserMedia constraints for microphone capture with the SDK's defaults
 * (echo cancellation, noise suppression, auto gain control, mono). Used by both the
 * WebSocket capture pipeline (`useAudioCapture`) and the WebRTC transport.
 *
 * @param overrides - Caller constraints merged over the defaults (`true`/`undefined` = defaults)
 * @param sampleRate - Optional capture sample rate (WebSocket transport)
 */
export function buildMicConstraints(
  overrides?: MediaTrackConstraints | boolean,
  sampleRate?: number
): MediaStreamConstraints {
  const base: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: 1,
    ...(sampleRate !== undefined && { sampleRate }),
  };
  if (overrides === undefined || typeof overrides === 'boolean') {
    return { audio: base };
  }
  return { audio: { ...base, ...overrides } };
}
