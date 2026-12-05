import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Eye,
  EyeOff,
  KeyRound,
  MapPin,
  Mic,
  MicOff,
  Play,
  RefreshCw,
  Settings,
  ShieldCheck,
  Square,
  Trash2,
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
import { useLiveAnnouncer } from '../components/LiveAnnouncer';

type SessionStatus = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'error';

const API_KEY_STORAGE_KEY = 'echomap_gemini_api_key';

export function CapturePage() {
  const { announce } = useLiveAnnouncer();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const simCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const micHandleRef = useRef<MicStreamHandle | null>(null);
  const frameLoopStopRef = useRef<(() => void) | null>(null);
  const liveClientRef = useRef<EchoMapLiveClient | null>(null);
  const apiKeyInputRef = useRef<HTMLInputElement | null>(null);

  const [sessionStatus, setSessionStatus] = useState<SessionStatus>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('Standby — ready to stream');
  const [muted, setMuted] = useState<boolean>(false);
  const [micLevel, setMicLevel] = useState<number>(0);
  const [caption, setCaption] = useState<string>(
    'Say "Pin this" or show an entrance/landmark to save a spatial memory.'
  );
  const [showSettings, setShowSettings] = useState<boolean>(true);
  const [apiKey, setApiKey] = useState<string>(() => {
    try {
      return window.localStorage.getItem(API_KEY_STORAGE_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [showApiKey, setShowApiKey] = useState<boolean>(false);
  const [saveThumbnails, setSaveThumbnails] = useState<boolean>(true);
  const [simulateMode, setSimulateMode] = useState<boolean>(false);
  const [simPresetId, setSimPresetId] = useState<string>(SIMULATED_PRESETS[0].id);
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

      setLastPinnedMemory(saved);
      announce(`Pinned ${saved.title} to EchoMap.`);
      setCaption(`Pinned: ${saved.title} — ${saved.description}`);
      return { id: saved.id };
    },
    [announce, getActiveVisualSource]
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
    setStatusMessage('Standby — session stopped');
  }, []);

  useEffect(() => {
    return () => {
      void stopLiveSession();
    };
  }, [stopLiveSession]);

  const handleApiKeyChange = (nextKey: string) => {
    setApiKey(nextKey);
    try {
      if (nextKey.trim()) {
        window.localStorage.setItem(API_KEY_STORAGE_KEY, nextKey);
      } else {
        window.localStorage.removeItem(API_KEY_STORAGE_KEY);
      }
    } catch {
      // Ignore storage failures
    }
  };

  const handleClearApiKey = () => {
    setApiKey('');
    try {
      window.localStorage.removeItem(API_KEY_STORAGE_KEY);
    } catch {
      // Ignore storage failures
    }
    announce('Cleared Gemini API key.');
    apiKeyInputRef.current?.focus();
  };

  const startLiveSession = async () => {
    if (sessionStatus === 'connecting' || sessionStatus === 'connected') {
      await stopLiveSession();
      return;
    }

    const trimmedKey = apiKey.trim();
    if (!trimmedKey) {
      setShowSettings(true);
      setSessionStatus('error');
      const msg = 'Enter your Gemini API key in Settings to start Gemini 4 Live.';
      setStatusMessage(msg);
      announce(msg);
      window.requestAnimationFrame(() => apiKeyInputRef.current?.focus());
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
            setStatusMessage('Gemini 4 Live active (1 FPS video + 16kHz audio)');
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
      const thumbCaptured = src && saveThumbnailsRef.current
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

  const isLive = sessionStatus === 'connected' || sessionStatus === 'connecting';

  return (
    <main id="main-content" className="capture-layout" aria-label="Mobile Capture Mode">
      <div className="capture-stage">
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

        <div className="capture-hud-top">
          <div className="hud-pill" role="status" aria-live="polite">
            <Camera size={18} aria-hidden="true" />
            <span>{statusMessage}</span>
          </div>

          <div className="hud-pill mono-num">
            <MapPin size={18} aria-hidden="true" />
            {gpsFix ? (
              <span>
                {gpsFix.lat.toFixed(4)}, {gpsFix.lng.toFixed(4)}{' '}
                {gpsFix.accuracyMeters !== null ? `±${gpsFix.accuracyMeters}m` : ''}
                {gpsFix.simulated ? ' (Sim)' : ''}
              </span>
            ) : (
              <span>{gpsError ?? 'Acquiring GPS…'}</span>
            )}
            {!simulateMode && (
              <button
                type="button"
                className="hud-gps-btn"
                onClick={() => void handleRequestGps()}
                disabled={gpsRequesting}
                aria-label={gpsFix ? 'Refresh GPS lock' : 'Enable or retry GPS location'}
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>{gpsRequesting ? 'Locating…' : gpsFix ? 'Refresh' : 'Retry GPS'}</span>
              </button>
            )}
          </div>

          <div className="hud-pill" aria-label="Microphone audio level">
            <Mic size={16} aria-hidden="true" />
            <div className="mic-meter" aria-hidden="true">
              <div
                className="mic-meter-fill"
                style={{ width: `${Math.round(micLevel * 100)}%` }}
              />
            </div>
          </div>
        </div>

        {(cameraError || !cameraReady) && !simulateMode && (
          <div className="capture-caption-bar" style={{ bottom: '84px' }}>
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
                  style={{ minWidth: 36, minHeight: 36 }}
                  aria-label="Dismiss last pin preview"
                  onClick={() => setLastPinnedMemory(null)}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
              <p className="capture-pin-preview-desc">{lastPinnedMemory.description}</p>
            </div>
          </aside>
        )}

        <div className="capture-caption-bar" aria-live="polite">
          <strong>Companion:</strong> {caption}
        </div>
      </div>

      <section className="capture-dock" aria-label="Capture controls">
        <div className="capture-primary-row">
          <button
            type="button"
            className={`capture-btn ${isLive ? 'active-danger' : 'primary'}`}
            onClick={() => void startLiveSession()}
          >
            {isLive ? <Square size={22} aria-hidden="true" /> : <Play size={22} aria-hidden="true" />}
            <span>{isLive ? 'Stop Gemini Live' : 'Start Gemini 4 Live'}</span>
          </button>

          <button
            type="button"
            className="capture-btn"
            onClick={handleToggleMute}
            aria-pressed={muted}
          >
            {muted ? <MicOff size={20} aria-hidden="true" /> : <Mic size={20} aria-hidden="true" />}
            <span>{muted ? 'Unmute' : 'Mute'}</span>
          </button>

          <button
            type="button"
            className="capture-btn"
            onClick={() => void handleQuickPin()}
            disabled={quickPinBusy}
          >
            <MapPin size={20} aria-hidden="true" />
            <span>{quickPinBusy ? 'Pinning…' : 'Quick Pin'}</span>
          </button>

          <button
            type="button"
            className="capture-btn"
            onClick={() => setShowSettings((prev) => !prev)}
            aria-expanded={showSettings}
            aria-controls="capture-settings-panel"
          >
            <Settings size={20} aria-hidden="true" />
            <span>Settings</span>
          </button>
        </div>

        {showSettings && (
          <div id="capture-settings-panel" className="capture-settings-panel">
            <div className="api-key-field">
              <label htmlFor="gemini-api-key-input" className="api-key-label">
                <KeyRound size={16} aria-hidden="true" />
                <span>Gemini API Key</span>
              </label>
              <div className="api-key-row">
                <input
                  ref={apiKeyInputRef}
                  id="gemini-api-key-input"
                  name="geminiApiKey"
                  type={showApiKey ? 'text' : 'password'}
                  className="api-key-input"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Paste your Gemini API key…"
                  value={apiKey}
                  onChange={(e) => handleApiKeyChange(e.target.value)}
                />
                <button
                  type="button"
                  className="capture-btn"
                  aria-pressed={showApiKey}
                  aria-label={showApiKey ? 'Hide Gemini API key' : 'Show Gemini API key'}
                  onClick={() => setShowApiKey((prev) => !prev)}
                >
                  {showApiKey ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                  <span>{showApiKey ? 'Hide' : 'Show'}</span>
                </button>
                {apiKey && (
                  <button
                    type="button"
                    className="capture-btn"
                    aria-label="Clear Gemini API key"
                    onClick={handleClearApiKey}
                  >
                    <Trash2 size={18} aria-hidden="true" />
                    <span>Clear</span>
                  </button>
                )}
              </div>
              <small className="toggle-subtext">
                Stored only in this browser for testing. Never written to the server.
              </small>
            </div>

            <label className="toggle-label" htmlFor="simulate-mode-checkbox">
              <span>
                Simulate GPS &amp; Webcam
                <span className="toggle-subtext">
                  Test full pipeline from a laptop without mobile HTTPS
                </span>
              </span>
              <input
                id="simulate-mode-checkbox"
                name="simulateMode"
                type="checkbox"
                checked={simulateMode}
                onChange={(e) => setSimulateMode(e.target.checked)}
              />
            </label>

            <label className="toggle-label" htmlFor="save-thumbnails-checkbox">
              <span>
                <ShieldCheck size={16} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: 6 }} />
                Save Thumbnails
                <span className="toggle-subtext">
                  On by default — saves a snapshot thumbnail with each pin
                </span>
              </span>
              <input
                id="save-thumbnails-checkbox"
                name="saveThumbnails"
                type="checkbox"
                checked={saveThumbnails}
                onChange={(e) => setSaveThumbnails(e.target.checked)}
              />
            </label>

            {simulateMode && (
              <label className="toggle-label" htmlFor="sim-location-select">
                <span>Simulated Location</span>
                <select
                  id="sim-location-select"
                  name="simPresetId"
                  aria-label="Simulated Location Preset"
                  className="sim-select"
                  value={simPresetId}
                  onChange={(e) => setSimPresetId(e.target.value)}
                >
                  {SIMULATED_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
