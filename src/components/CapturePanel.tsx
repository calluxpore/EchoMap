import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MapPin,
  Mic,
  MicOff,
  Navigation,
  Play,
  RefreshCw,
  Square,
  X,
} from 'lucide-react';
import type { Memory, MemoryCategory } from '../../shared/types';
import { createMemory } from '../lib/api';
import {
  captionImageWithGemini,
  EchoMapLiveClient,
  type PinMemoryArgs,
} from '../lib/geminiLive';
import {
  captureFrameFromSource,
  requestSingleGpsFix,
  SIMULATED_PRESETS,
  startCameraFrameLoop,
  startMicStream,
  startSimulatedCamera,
  watchLiveGps,
  type GpsFix,
  type MicStreamHandle,
} from '../lib/media';
import { useLiveAnnouncer } from './LiveAnnouncer';

type SessionStatus = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'error';

export interface CapturePanelProps {
  apiKey: string;
  saveThumbnails: boolean;
  simulateMode: boolean;
  simPresetId: string;
  onOpenSettings: (focusApiKey?: boolean) => void;
  onGpsChange: (fix: GpsFix | null) => void;
  onMemoryCreatedLocal: (memory: Memory) => void;
  onInspectMemoryOnMap: (memory: Memory) => void;
  onLiveStatusChange?: (isLive: boolean) => void;
}

export function CapturePanel({
  apiKey,
  saveThumbnails,
  simulateMode,
  simPresetId,
  onOpenSettings,
  onGpsChange,
  onMemoryCreatedLocal,
  onInspectMemoryOnMap,
  onLiveStatusChange,
}: CapturePanelProps) {
  const { announce } = useLiveAnnouncer();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const simCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const micHandleRef = useRef<MicStreamHandle | null>(null);
  const frameLoopStopRef = useRef<(() => void) | null>(null);
  const liveClientRef = useRef<EchoMapLiveClient | null>(null);

  const [sessionStatus, setSessionStatus] = useState<SessionStatus>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('Standby');
  const [muted, setMuted] = useState<boolean>(false);
  const [micLevel, setMicLevel] = useState<number>(0);
  const [caption, setCaption] = useState<string>(
    'Say "Pin this" or tap Quick Pin to capture a spatial memory.'
  );

  const [cameraReady, setCameraReady] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [gpsFix, setGpsFix] = useState<GpsFix | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsRetryKey, setGpsRetryKey] = useState<number>(0);
  const [gpsRequesting, setGpsRequesting] = useState<boolean>(false);
  const [quickPinBusy, setQuickPinBusy] = useState<boolean>(false);
  const [lastPinnedMemory, setLastPinnedMemory] = useState<Memory | null>(null);

  const gpsRef = useRef<GpsFix | null>(null);
  gpsRef.current = gpsFix;
  const saveThumbnailsRef = useRef<boolean>(saveThumbnails);
  saveThumbnailsRef.current = saveThumbnails;
  const simulateModeRef = useRef<boolean>(simulateMode);
  simulateModeRef.current = simulateMode;

  const isLive = sessionStatus === 'connected' || sessionStatus === 'connecting';

  useEffect(() => {
    onLiveStatusChange?.(isLive);
  }, [isLive, onLiveStatusChange]);

  useEffect(() => {
    onGpsChange(gpsFix);
  }, [gpsFix, onGpsChange]);

  const getActiveVisualSource = useCallback((): HTMLVideoElement | HTMLCanvasElement | null => {
    if (simulateModeRef.current && simCanvasRef.current) {
      return simCanvasRef.current;
    }
    if (videoRef.current && videoRef.current.videoWidth > 0) {
      return videoRef.current;
    }
    return simCanvasRef.current;
  }, []);

  // GPS tracking or simulation (sequenced after camera setup to avoid iOS Safari prompt collisions)
  useEffect(() => {
    if (simulateMode) {
      setGpsError(null);
      const preset =
        SIMULATED_PRESETS.find((item) => item.id === simPresetId) ?? SIMULATED_PRESETS[0];
      setGpsFix({
        lat: preset.lat,
        lng: preset.lng,
        accuracyMeters: preset.accuracyMeters,
        simulated: true,
      });
      return () => undefined;
    }

    if (!cameraReady && cameraError === null) {
      return () => undefined;
    }

    const stopWatch = watchLiveGps(
      (fix) => {
        setGpsError(null);
        setGpsFix(fix);
      },
      (message) => {
        setGpsError(message);
      }
    );
    return stopWatch;
  }, [simulateMode, simPresetId, cameraReady, cameraError, gpsRetryKey]);

  const handleRequestGps = useCallback(async () => {
    if (simulateModeRef.current) return;
    setGpsRequesting(true);
    setGpsError(null);
    try {
      const fix = await requestSingleGpsFix();
      setGpsFix(fix);
      gpsRef.current = fix;
      setGpsRetryKey((k) => k + 1);
      announce('GPS location locked.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to access GPS location.';
      setGpsError(msg);
      announce(msg);
    } finally {
      setGpsRequesting(false);
    }
  }, [announce]);

  // Camera preview or synthetic simulated feed
  useEffect(() => {
    let cancelled = false;
    let stopSim: (() => void) | null = null;

    const stopPhysicalCamera = () => {
      cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
      cameraStreamRef.current = null;
    };

    if (simulateMode) {
      stopPhysicalCamera();
      setCameraError(null);
      setCameraReady(true);
      if (simCanvasRef.current) {
        stopSim = startSimulatedCamera(simCanvasRef.current, () => {
          const preset =
            SIMULATED_PRESETS.find((item) => item.id === simPresetId) ?? SIMULATED_PRESETS[0];
          return `${preset.label} (${preset.lat.toFixed(4)}, ${preset.lng.toFixed(4)})`;
        });
      }
      return () => {
        stopSim?.();
      };
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraReady(false);
      setCameraError('Camera API unavailable. Enable Simulate GPS & Webcam to test.');
      return () => undefined;
    }

    void navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        cameraStreamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
        setCameraError(null);
        setCameraReady(true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setCameraReady(false);
        setCameraError(
          err instanceof Error
            ? `${err.message}. Turn on Simulate GPS & Webcam to test on desktop.`
            : 'Camera access unavailable.'
        );
      });

    return () => {
      cancelled = true;
      stopPhysicalCamera();
    };
  }, [simulateMode, simPresetId]);

  const persistMemoryPin = useCallback(
    async (
      args: PinMemoryArgs,
      overrideThumbnailDataUrl?: string | null
    ): Promise<{ id: string }> => {
      const activeGps = gpsRef.current ?? {
        lat: SIMULATED_PRESETS[0].lat,
        lng: SIMULATED_PRESETS[0].lng,
        accuracyMeters: SIMULATED_PRESETS[0].accuracyMeters,
        simulated: true,
      };

      let thumbnailDataUrl: string | null = null;
      if (saveThumbnailsRef.current) {
        if (overrideThumbnailDataUrl !== undefined) {
          thumbnailDataUrl = overrideThumbnailDataUrl;
        } else {
          const src = getActiveVisualSource();
          if (src) {
            thumbnailDataUrl = captureFrameFromSource(src, 320, 0.65)?.dataUrl ?? null;
          }
        }
      }

      const saved = await createMemory({
        title: args.title,
        description: args.description,
        category: args.category,
        spokenTranscript: args.spokenTranscript,
        lat: activeGps.lat,
        lng: activeGps.lng,
        accuracyMeters: activeGps.accuracyMeters,
        thumbnailDataUrl,
      });

      onMemoryCreatedLocal(saved);
      setLastPinnedMemory(saved);
      announce(`Pinned ${saved.title} to EchoMap.`);
      setCaption(`Pinned: ${saved.title} — ${saved.description}`);
      return { id: saved.id };
    },
    [announce, getActiveVisualSource, onMemoryCreatedLocal]
  );

  const stopLiveSession = useCallback(async () => {
    frameLoopStopRef.current?.();
    frameLoopStopRef.current = null;

    if (micHandleRef.current) {
      await micHandleRef.current.stop();
      micHandleRef.current = null;
    }

    if (liveClientRef.current) {
      await liveClientRef.current.disconnect();
      liveClientRef.current = null;
    }

    setMicLevel(0);
    setSessionStatus('idle');
    setStatusMessage('Standby');
  }, []);

  useEffect(() => {
    return () => {
      void stopLiveSession();
    };
  }, [stopLiveSession]);

  const startLiveSession = async () => {
    if (sessionStatus === 'connecting' || sessionStatus === 'connected') {
      await stopLiveSession();
      return;
    }

    const trimmedKey = apiKey.trim();
    if (!trimmedKey) {
      onOpenSettings(true);
      setSessionStatus('error');
      const msg = 'Enter your Gemini API key in Settings to start Gemini 4 Live.';
      setStatusMessage(msg);
      announce(msg);
      return;
    }

    setSessionStatus('connecting');
    setStatusMessage('Connecting to Gemini 4 Live…');

    if (!simulateModeRef.current && !gpsRef.current) {
      try {
        const fix = await requestSingleGpsFix();
        setGpsFix(fix);
        gpsRef.current = fix;
        setGpsError(null);
        setGpsRetryKey((k) => k + 1);
      } catch {
        // Continue live session even if GPS is still unavailable
      }
    }

    try {
      const client = new EchoMapLiveClient({
        onStatusChange: (status, detail) => {
          setSessionStatus(status);
          if (status === 'connected') {
            setStatusMessage('Gemini 4 Live active');
            announce('Gemini 4 Live session connected.');
          } else if (status === 'error') {
            setStatusMessage(detail || 'Live session error');
          } else if (status === 'disconnected') {
            setStatusMessage(detail ? `Disconnected: ${detail}` : 'Disconnected');
          }
        },
        onCaption: (text) => {
          setCaption(text);
        },
        onPinMemory: persistMemoryPin,
        onPinError: (msg) => {
          setStatusMessage(`Pin failed: ${msg}`);
          announce(`Failed to save pin: ${msg}`);
        },
        onVoicePinFallback: async (transcript) => {
          const src = getActiveVisualSource();
          const captured = src ? captureFrameFromSource(src, 640, 0.75) : null;
          const thumbCaptured =
            src && saveThumbnailsRef.current
              ? captureFrameFromSource(src, 320, 0.65)?.dataUrl ?? null
              : null;

          if (captured) {
            const geminiPin = await captionImageWithGemini(trimmedKey, captured.base64);
            await persistMemoryPin(
              { ...geminiPin, spokenTranscript: transcript },
              thumbCaptured
            );
            return;
          }

          await persistMemoryPin(
            {
              title: `Voice Pin (${new Date().toLocaleTimeString()})`,
              description: 'Spatial memory saved from voice command.',
              category: 'landmark',
              spokenTranscript: transcript,
            },
            thumbCaptured
          );
        },
      });

      liveClientRef.current = client;
      await client.connect(trimmedKey, 'gemini-4-live');

      // Start 1 FPS JPEG streaming (never stored on disk)
      frameLoopStopRef.current = startCameraFrameLoop(
        getActiveVisualSource,
        (base64Jpeg) => {
          liveClientRef.current?.sendVideoFrame(base64Jpeg);
        },
        1
      );

      // Start 16kHz PCM microphone streaming if available
      try {
        const mic = await startMicStream(
          (base64Pcm) => {
            liveClientRef.current?.sendAudioChunk(base64Pcm);
          },
          (level) => setMicLevel(level)
        );
        mic.setMuted(muted);
        micHandleRef.current = mic;
      } catch (micErr) {
        setStatusMessage(
          micErr instanceof Error
            ? `Video live (mic unavailable: ${micErr.message})`
            : 'Video live (mic unavailable)'
        );
      }
    } catch (err) {
      await stopLiveSession();
      setSessionStatus('error');
      const msg = err instanceof Error ? err.message : 'Unable to start Gemini 4 Live session.';
      setStatusMessage(msg);
      announce(msg);
    }
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    micHandleRef.current?.setMuted(next);
    announce(next ? 'Microphone muted' : 'Microphone unmuted');
  };

  const handleQuickPin = async () => {
    setQuickPinBusy(true);
    try {
      if (!simulateModeRef.current && !gpsRef.current) {
        try {
          const fix = await requestSingleGpsFix();
          setGpsFix(fix);
          gpsRef.current = fix;
          setGpsError(null);
          setGpsRetryKey((k) => k + 1);
        } catch {
          // Fall back if user has denied GPS
        }
      }

      const preset =
        SIMULATED_PRESETS.find((item) => item.id === simPresetId) ?? SIMULATED_PRESETS[0];
      const src = getActiveVisualSource();
      const captured = src ? captureFrameFromSource(src, 640, 0.75) : null;
      const thumbCaptured =
        src && saveThumbnailsRef.current
          ? captureFrameFromSource(src, 320, 0.65)?.dataUrl ?? null
          : null;

      const trimmedKey = apiKey.trim();
      if (trimmedKey && captured) {
        setCaption('Generating Gemini visual caption…');
        try {
          const geminiPin = await captionImageWithGemini(trimmedKey, captured.base64);
          await persistMemoryPin(geminiPin, thumbCaptured);
          return;
        } catch (geminiErr) {
          const fallbackMsg =
            geminiErr instanceof Error ? geminiErr.message : 'Vision captioning failed';
          setStatusMessage(`Quick Pin saved without AI caption (${fallbackMsg})`);
        }
      }

      const category: MemoryCategory = simulateMode ? 'accessibility' : 'landmark';
      await persistMemoryPin(
        {
          title: simulateMode ? preset.label : `Quick Spatial Pin (${new Date().toLocaleTimeString()})`,
          description: simulateMode
            ? 'Simulated capture pin from EchoMap desktop test mode.'
            : 'Manual spatial memory captured from EchoMap viewfinder.',
          category,
          spokenTranscript: '',
        },
        thumbCaptured
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Quick pin failed.';
      setStatusMessage(msg);
      announce(msg);
    } finally {
      setQuickPinBusy(false);
    }
  };

  return (
    <section className="capture-pane" aria-label="Live Capture Studio">
      <div className="capture-sidebar" role="region" aria-label="Capture controls">
        <button
          type="button"
          className={`capture-btn ${isLive ? 'active-danger' : 'primary'}`}
          onClick={() => void startLiveSession()}
        >
          {isLive ? <Square size={20} aria-hidden="true" /> : <Play size={20} aria-hidden="true" />}
          <span>{isLive ? 'Stop Live' : 'Start Live'}</span>
        </button>

        <button
          type="button"
          className="capture-btn"
          onClick={() => void handleQuickPin()}
          disabled={quickPinBusy}
        >
          <MapPin size={19} aria-hidden="true" />
          <span>{quickPinBusy ? 'Pinning…' : 'Quick Pin'}</span>
        </button>

        <button
          type="button"
          className="capture-btn"
          onClick={handleToggleMute}
          aria-pressed={muted}
        >
          {muted ? <MicOff size={19} aria-hidden="true" /> : <Mic size={19} aria-hidden="true" />}
          <span>{muted ? 'Unmute' : 'Mute'}</span>
        </button>

        {!simulateMode && (
          <button
            type="button"
            className="capture-btn"
            onClick={() => void handleRequestGps()}
            disabled={gpsRequesting}
            aria-label={gpsFix ? 'Refresh GPS lock' : 'Enable or retry GPS location'}
          >
            <RefreshCw size={18} aria-hidden="true" />
            <span>{gpsRequesting ? 'Locating…' : gpsFix ? 'Refresh GPS' : 'Retry GPS'}</span>
          </button>
        )}
      </div>

      <div className="capture-stage-col">
        <div className="capture-telemetry-bar">
          <div className="hud-status-group" role="status" aria-live="polite">
            <span
              className={`hud-dot${sessionStatus === 'connected' ? ' live' : sessionStatus === 'error' ? ' error' : ''}`}
              aria-hidden="true"
            />
            <span className="hud-status-text">{statusMessage}</span>
          </div>

          <div className="hud-telemetry-group">
            <span className="hud-gps-readout mono-num" title={gpsError ?? 'Live GPS fix'}>
              <MapPin size={14} aria-hidden="true" />
              {gpsFix ? (
                <span>
                  {gpsFix.lat.toFixed(4)}, {gpsFix.lng.toFixed(4)}
                  {gpsFix.accuracyMeters !== null ? ` ±${gpsFix.accuracyMeters}m` : ''}
                  {gpsFix.simulated ? ' (Sim)' : ''}
                </span>
              ) : (
                <span>{gpsError ?? 'Acquiring GPS…'}</span>
              )}
            </span>

            <div className="hud-mic-wrap" aria-label="Microphone audio level">
              <Mic size={14} aria-hidden="true" />
              <div className="mic-meter" aria-hidden="true">
                <div
                  className="mic-meter-fill"
                  style={{ width: `${Math.round(micLevel * 100)}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="capture-viewport">
          {simulateMode ? (
            <canvas
              ref={simCanvasRef}
              width={960}
              height={540}
              className="capture-media"
              aria-label="Simulated rear camera viewfinder"
            />
          ) : (
            <video
              ref={videoRef}
              className="capture-media"
              playsInline
              muted
              autoPlay
              aria-label="Live rear camera viewfinder"
            />
          )}

          {(cameraError || !cameraReady) && !simulateMode && (
            <div className="capture-camera-warning">
              {cameraError ?? 'Initializing camera…'}
            </div>
          )}

          {lastPinnedMemory && (
            <aside className="capture-pin-preview" aria-label="Last captured pin preview">
              {lastPinnedMemory.thumbnailDataUrl && (
                <img
                  src={lastPinnedMemory.thumbnailDataUrl}
                  alt={`Captured thumbnail for ${lastPinnedMemory.title}`}
                  className="capture-pin-preview-thumb"
                />
              )}
              <div className="capture-pin-preview-body">
                <div className="capture-pin-preview-header">
                  <strong>{lastPinnedMemory.title}</strong>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ minWidth: 32, minHeight: 32 }}
                    aria-label="Dismiss last pin preview"
                    onClick={() => setLastPinnedMemory(null)}
                  >
                    <X size={15} aria-hidden="true" />
                  </button>
                </div>
                <p className="capture-pin-preview-desc">{lastPinnedMemory.description}</p>
                <div className="capture-pin-preview-actions">
                  <button
                    type="button"
                    className="btn-inline-action"
                    onClick={() => onInspectMemoryOnMap(lastPinnedMemory)}
                  >
                    <Navigation size={13} aria-hidden="true" />
                    <span>View on map</span>
                  </button>
                </div>
              </div>
            </aside>
          )}
        </div>

        <div className="capture-companion-bar" aria-live="polite">
          <span className="companion-label">Companion</span>
          <span className="companion-text">{caption}</span>
        </div>
      </div>
    </section>
  );
}
