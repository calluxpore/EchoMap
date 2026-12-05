export interface GpsFix {
  lat: number;
  lng: number;
  accuracyMeters: number | null;
  simulated: boolean;
}

export interface SimulatedLocationPreset {
  id: string;
  label: string;
  lat: number;
  lng: number;
  accuracyMeters: number;
}

export const SIMULATED_PRESETS: SimulatedLocationPreset[] = [
  {
    id: 'north-entrance',
    label: 'North Entrance Ramp (Dehradun)',
    lat: 30.2689,
    lng: 78.0061,
    accuracyMeters: 8,
  },
  {
    id: 'pharmacy-corner',
    label: 'Corner Pharmacy Crossing',
    lat: 30.2705,
    lng: 78.0085,
    accuracyMeters: 10,
  },
  {
    id: 'transit-stop',
    label: 'East Gate Bus Shelter',
    lat: 30.2676,
    lng: 78.0074,
    accuracyMeters: 11,
  },
];

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const WORKLET_CODE = `
class Pcm16DownsamplerProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) return true;
    const channel = input[0];
    this.port.postMessage(channel);
    return true;
  }
}
registerProcessor('pcm16-downsampler', Pcm16DownsamplerProcessor);
`;

function downsampleToInt16Pcm(input: Float32Array, inputSampleRate: number, targetSampleRate = 16000): {
  pcmBuffer: ArrayBuffer;
  rms: number;
} {
  let sumSq = 0;
  for (let i = 0; i < input.length; i += 1) {
    sumSq += input[i] * input[i];
  }
  const rms = Math.sqrt(sumSq / Math.max(input.length, 1));

  const ratio = inputSampleRate / targetSampleRate;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const int16 = new Int16Array(outputLength);

  for (let i = 0; i < outputLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let acc = 0;
    let count = 0;
    for (let j = start; j < end; j += 1) {
      acc += input[j];
      count += 1;
    }
    const sample = count > 0 ? acc / count : input[start] ?? 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    int16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  return { pcmBuffer: int16.buffer, rms };
}

export interface MicStreamHandle {
  setMuted: (muted: boolean) => void;
  stop: () => Promise<void>;
}

export async function startMicStream(
  onPcm16Base64: (base64: string) => void,
  onLevel?: (level: number) => void
): Promise<MicStreamHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video: false,
  });

  const audioCtx = new AudioContext();
  const source = audioCtx.createMediaStreamSource(stream);
  let muted = false;
  let cleanupNode: () => void = () => {};

  const handleFloatChunk = (samples: Float32Array) => {
    if (muted) {
      onLevel?.(0);
      return;
    }
    const { pcmBuffer, rms } = downsampleToInt16Pcm(samples, audioCtx.sampleRate, 16000);
    onLevel?.(Math.min(1, rms * 4));
    onPcm16Base64(arrayBufferToBase64(pcmBuffer));
  };

  if (audioCtx.audioWorklet) {
    const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
    const moduleUrl = URL.createObjectURL(blob);
    try {
      await audioCtx.audioWorklet.addModule(moduleUrl);
      const workletNode = new AudioWorkletNode(audioCtx, 'pcm16-downsampler');
      workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
        handleFloatChunk(event.data);
      };
      source.connect(workletNode);
      cleanupNode = () => {
        workletNode.port.onmessage = null;
        workletNode.disconnect();
      };
    } finally {
      URL.revokeObjectURL(moduleUrl);
    }
  } else {
    const processor = audioCtx.createScriptProcessor(4096, 1, 1);
    processor.onaudioprocess = (event) => {
      handleFloatChunk(event.inputBuffer.getChannelData(0));
    };
    source.connect(processor);
    processor.connect(audioCtx.destination);
    cleanupNode = () => {
      processor.onaudioprocess = null;
      processor.disconnect();
    };
  }

  return {
    setMuted(nextMuted: boolean) {
      muted = nextMuted;
      if (muted) {
        onLevel?.(0);
      }
    },
    async stop() {
      cleanupNode();
      source.disconnect();
      stream.getTracks().forEach((track) => track.stop());
      await audioCtx.close().catch(() => undefined);
    },
  };
}

export class PcmAudioPlayer {
  private audioCtx: AudioContext | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();

  private ensureContext(): AudioContext {
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      this.audioCtx = new AudioContext({ sampleRate: 24000 });
      this.nextStartTime = this.audioCtx.currentTime;
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  enqueueBase64Pcm24k(base64: string): void {
    const ctx = this.ensureContext();
    const bytes = base64ToUint8Array(base64);
    const sampleCount = Math.floor(bytes.byteLength / 2);
    if (sampleCount === 0) return;

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const float32 = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i += 1) {
      const int16 = view.getInt16(i * 2, true);
      float32[i] = int16 / 32768;
    }

    const audioBuffer = ctx.createBuffer(1, sampleCount, 24000);
    audioBuffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    if (this.nextStartTime < now) {
      this.nextStartTime = now + 0.02;
    }
    source.start(this.nextStartTime);
    this.nextStartTime += audioBuffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
    };
  }

  interrupt(): void {
    for (const source of this.activeSources) {
      try {
        source.stop();
      } catch {
        // Ignore already stopped sources
      }
    }
    this.activeSources.clear();
    if (this.audioCtx) {
      this.nextStartTime = this.audioCtx.currentTime;
    }
  }

  async close(): Promise<void> {
    this.interrupt();
    if (this.audioCtx && this.audioCtx.state !== 'closed') {
      await this.audioCtx.close().catch(() => undefined);
    }
    this.audioCtx = null;
  }
}

export function captureFrameFromSource(
  source: HTMLVideoElement | HTMLCanvasElement,
  maxWidth = 640,
  quality = 0.7
): { base64: string; dataUrl: string } | null {
  const sourceWidth =
    source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const sourceHeight =
    source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!sourceWidth || !sourceHeight) {
    return null;
  }

  const scale = Math.min(1, maxWidth / sourceWidth);
  const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
  const targetHeight = Math.max(1, Math.round(sourceHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(source, 0, 0, targetWidth, targetHeight);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  return { base64, dataUrl };
}

export function startCameraFrameLoop(
  getSource: () => HTMLVideoElement | HTMLCanvasElement | null,
  onJpegBase64: (base64: string) => void,
  fps = 1
): () => void {
  const intervalMs = Math.max(250, Math.round(1000 / fps));
  const timer = window.setInterval(() => {
    const source = getSource();
    if (!source) return;
    const frame = captureFrameFromSource(source, 640, 0.7);
    if (frame) {
      onJpegBase64(frame.base64);
    }
  }, intervalMs);
  return () => window.clearInterval(timer);
}

export function startSimulatedCamera(
  canvas: HTMLCanvasElement,
  getLabel: () => string
): () => void {
  let frameCount = 0;
  const draw = () => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    frameCount += 1;

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(1, '#1e293b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Simulated building facade + blue awning + accessible ramp
    ctx.fillStyle = '#334155';
    ctx.fillRect(w * 0.14, h * 0.18, w * 0.72, h * 0.56);

    ctx.fillStyle = '#2563eb';
    ctx.fillRect(w * 0.2, h * 0.26, w * 0.6, h * 0.12);

    ctx.fillStyle = '#0ea5e9';
    ctx.beginPath();
    ctx.moveTo(w * 0.12, h * 0.74);
    ctx.lineTo(w * 0.88, h * 0.74);
    ctx.lineTo(w * 0.78, h * 0.58);
    ctx.lineTo(w * 0.22, h * 0.58);
    ctx.closePath();
    ctx.fill();

    // Doorway & accessible sign
    ctx.fillStyle = '#0b1120';
    ctx.fillRect(w * 0.42, h * 0.38, w * 0.16, h * 0.24);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3;
    ctx.strokeRect(w * 0.42, h * 0.38, w * 0.16, h * 0.24);

    // Viewfinder reticles & HUD text
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 2;
    ctx.strokeRect(w * 0.06, h * 0.08, w * 0.88, h * 0.84);

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 18px system-ui, sans-serif';
    ctx.fillText('SIMULATED CAMERA FEED (1 FPS)', w * 0.09, h * 0.14);

    ctx.fillStyle = '#bae6fd';
    ctx.font = '15px system-ui, sans-serif';
    ctx.fillText(getLabel(), w * 0.09, h * 0.86);

    const pulse = 6 + (frameCount % 4) * 2;
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(w * 0.88, h * 0.13, pulse, 0, Math.PI * 2);
    ctx.fill();
  };

  draw();
  const timer = window.setInterval(draw, 500);
  return () => window.clearInterval(timer);
}

function formatGeolocationError(err: GeolocationPositionError): string {
  if (err.code === 1) {
    return 'Location denied — allow in Safari Website Settings, then tap Retry GPS.';
  }
  if (err.code === 2) {
    return 'GPS signal unavailable — move near a window or tap Retry GPS.';
  }
  if (err.code === 3) {
    return 'GPS timed out — tap Retry GPS.';
  }
  return err.message || 'Location permission denied or unavailable.';
}

function toGpsFix(pos: GeolocationPosition): GpsFix {
  return {
    lat: pos.coords.latitude,
    lng: pos.coords.longitude,
    accuracyMeters: Number.isFinite(pos.coords.accuracy)
      ? Math.round(pos.coords.accuracy)
      : null,
    simulated: false,
  };
}

export function requestSingleGpsFix(): Promise<GpsFix> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('Geolocation is unavailable in this browser.'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => resolve(toGpsFix(pos)),
      (err) => reject(new Error(formatGeolocationError(err))),
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 15000,
      }
    );
  });
}

export function watchLiveGps(
  onFix: (fix: GpsFix) => void,
  onError: (message: string) => void
): () => void {
  if (!('geolocation' in navigator)) {
    onError('Geolocation is unavailable in this browser. Turn on Simulate GPS and camera in Settings to try EchoMap.');
    return () => undefined;
  }

  let bestFix: GpsFix | null = null;
  let bestFixAt = 0;

  const watchId = navigator.geolocation.watchPosition(
    (pos) => {
      const next = toGpsFix(pos);
      const now = Date.now();
      const hasRecentSharpFix =
        bestFix !== null &&
        bestFix.accuracyMeters !== null &&
        bestFix.accuracyMeters <= 35 &&
        now - bestFixAt < 30000;

      // Avoid overwriting a recent high-accuracy GPS lock with a coarse Wi-Fi/cell estimate
      if (hasRecentSharpFix && (next.accuracyMeters === null || next.accuracyMeters > 100)) {
        return;
      }

      if (
        bestFix === null ||
        next.accuracyMeters === null ||
        bestFix.accuracyMeters === null ||
        next.accuracyMeters <= bestFix.accuracyMeters ||
        now - bestFixAt >= 30000
      ) {
        bestFix = next;
        bestFixAt = now;
      }

      onFix(next);
    },
    (err) => {
      onError(formatGeolocationError(err));
    },
    {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 20000,
    }
  );

  return () => navigator.geolocation.clearWatch(watchId);
}
