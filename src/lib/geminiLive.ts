import {
  Behavior,
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  TurnCoverage,
  Type,
  type FunctionCall,
  type FunctionDeclaration,
  type LiveConnectConfig,
  type LiveServerMessage,
  type ProactivityConfig,
  type Session,
} from '@google/genai';
import { MEMORY_CATEGORIES, type MemoryCategory } from '../../shared/types';
import { PcmAudioPlayer } from './media';

export interface PinMemoryArgs {
  title: string;
  description: string;
  category: MemoryCategory;
  spokenTranscript: string;
}

export interface EchoMapLiveCallbacks {
  onStatusChange: (status: 'connecting' | 'connected' | 'disconnected' | 'error', detail?: string) => void;
  onCaption: (text: string) => void;
  onPinMemory: (args: PinMemoryArgs) => Promise<{ id: string }>;
  onVoicePinFallback?: (transcript: string) => Promise<void>;
  onPinError?: (message: string) => void;
}

const ECHOMAP_SYSTEM_INSTRUCTION =
  'You are EchoMap, a calm, concise assistive memory companion. CRITICAL: Whenever the user asks to remember, pin, save, mark, or note anything (e.g. "remember this", "pin this location", "save this"), you MUST invoke the pin_memory tool. NEVER say "done", "pinned", or "saved" unless you have called pin_memory. Also observe the camera stream even when the user is silent and proactively call pin_memory when a clear, helpful visual cue (such as an accessible entrance, ramp, sign, landmark, medication, doorway, desk, or spatial object) enters the frame. Keep all spoken confirmations under 15 words, for example: "Pinned the pharmacy entrance on your map."';

export async function captionImageWithGemini(
  apiKey: string,
  jpegBase64: string
): Promise<PinMemoryArgs> {
  const ai = new GoogleGenAI({ apiKey });
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: [
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType: 'image/jpeg',
              data: jpegBase64,
            },
          },
          {
            text: 'Look at this camera frame and describe it as an assistive spatial memory pin. Return JSON with keys: "title" (short clear title under 60 characters), "description" (concise 1-sentence visual caption of what is visible, landmarks, signs, lighting, or objects), and "category" (exactly one of: "accessibility", "landmark", "object", "personal").',
          },
        ],
      },
    ],
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          category: { type: Type.STRING, enum: [...MEMORY_CATEGORIES] },
        },
        required: ['title', 'description', 'category'],
      },
    },
  });

  const text = response.text?.trim() ?? '';
  const parsed = JSON.parse(text) as Partial<PinMemoryArgs>;
  return {
    title:
      typeof parsed.title === 'string' && parsed.title.trim()
        ? parsed.title.trim().slice(0, 60)
        : 'Captured Scene',
    description:
      typeof parsed.description === 'string' && parsed.description.trim()
        ? parsed.description.trim()
        : 'Visual spatial memory captured by Gemini.',
    category: normalizeCategory(parsed.category),
    spokenTranscript: '',
  };
}

const PIN_MEMORY_DECLARATION: FunctionDeclaration = {
  name: 'pin_memory',
  description:
    'Pin a spatial memory on the user map when asked to remember something or when a helpful landmark, entrance, accessibility feature, or important object is observed.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {
      title: {
        type: Type.STRING,
        description: 'Short clear title under 60 characters (e.g. "Accessible Ramp - North Entrance").',
      },
      description: {
        type: Type.STRING,
        description: 'Concise visual description of key landmarks, lighting, colors, or spatial cues.',
      },
      category: {
        type: Type.STRING,
        enum: [...MEMORY_CATEGORIES],
        description: 'Category of memory: accessibility, landmark, object, or personal.',
      },
      spokenTranscript: {
        type: Type.STRING,
        description: 'What the user said or the brief spoken note associated with this pin.',
      },
    },
    required: ['title', 'description', 'category'],
  },
};

const PIN_INTENT_PATTERN = /\b(pin|remember|save|mark|bookmark)\b/i;

function normalizeCategory(value: unknown): MemoryCategory {
  if (typeof value === 'string' && (MEMORY_CATEGORIES as readonly string[]).includes(value)) {
    return value as MemoryCategory;
  }
  return 'landmark';
}

export class EchoMapLiveClient {
  private session: Session | null = null;
  private readonly player = new PcmAudioPlayer();
  private readonly callbacks: EchoMapLiveCallbacks;
  private closedIntentionally = false;
  private pendingUserTranscript = '';
  private lastToolPinAt = 0;

  constructor(callbacks: EchoMapLiveCallbacks) {
    this.callbacks = callbacks;
  }

  async connect(apiKey: string, model = 'gemini-4-live'): Promise<void> {
    this.closedIntentionally = false;
    this.callbacks.onStatusChange('connecting');

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: 'v1beta' },
    });

    const proactivity = {
      proactiveAudio: true,
      proactiveVideo: true,
    } as ProactivityConfig & { proactiveVideo: boolean };

    const baseConfig: LiveConnectConfig = {
      responseModalities: [Modality.AUDIO],
      realtimeInputConfig: {
        turnCoverage: TurnCoverage.TURN_INCLUDES_AUDIO_ACTIVITY_AND_ALL_VIDEO,
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      systemInstruction: ECHOMAP_SYSTEM_INSTRUCTION,
      tools: [{ functionDeclarations: [PIN_MEMORY_DECLARATION] }],
    };

    const primaryConfig: LiveConnectConfig = {
      ...baseConfig,
      proactivity,
      thinkingConfig: {
        thinkingLevel: ThinkingLevel.LOW,
      },
    };

    try {
      this.session = await this.connectWithConfig(ai, model, primaryConfig);
    } catch (err) {
      const setupErr = err as { code?: number; reason?: string };
      const isInvalidArgument =
        setupErr?.code === 1007 ||
        (setupErr?.reason ?? '').toLowerCase().includes('invalid argument');

      if (!isInvalidArgument || this.closedIntentionally) {
        throw new Error(setupErr?.reason || 'Unable to establish Gemini 4 Live session.');
      }

      try {
        this.session = await this.connectWithConfig(ai, model, baseConfig);
      } catch (fallbackErr) {
        const fb = fallbackErr as { reason?: string };
        throw new Error(fb?.reason || 'Unable to establish Gemini 4 Live session.');
      }
    }

    this.callbacks.onStatusChange('connected');
  }

  private async connectWithConfig(
    ai: GoogleGenAI,
    model: string,
    config: LiveConnectConfig
  ): Promise<Session> {
    let setupResolved = false;

    return await new Promise<Session>((resolve, reject) => {
      let sessionRef: Session | null = null;

      void ai.live
        .connect({
          model,
          config,
          callbacks: {
            onopen: () => {
              // Wait for setupComplete before resolving and streaming audio/video.
            },
            onmessage: (message: LiveServerMessage) => {
              if (!setupResolved && message.setupComplete) {
                setupResolved = true;
                if (sessionRef) {
                  resolve(sessionRef);
                }
              }
              void this.handleMessage(message);
            },
            onerror: (event: ErrorEvent) => {
              const reason = event.message || 'Live session error';
              if (!setupResolved) {
                setupResolved = true;
                reject({ reason });
              } else {
                this.callbacks.onStatusChange('error', reason);
              }
            },
            onclose: (event: CloseEvent) => {
              this.session = null;
              const reason = event.reason || `Closed (${event.code})`;
              if (!setupResolved) {
                setupResolved = true;
                reject({ code: event.code, reason });
              } else if (!this.closedIntentionally) {
                this.callbacks.onStatusChange('disconnected', reason);
              }
            },
          },
        })
        .then((session) => {
          sessionRef = session;
          if (setupResolved) {
            resolve(session);
          }
        })
        .catch((err: unknown) => {
          if (!setupResolved) {
            setupResolved = true;
            reject({
              reason: err instanceof Error ? err.message : 'Live connection failed',
            });
          }
        });
    });
  }

  private async handleMessage(message: LiveServerMessage): Promise<void> {
    if (message.serverContent?.interrupted) {
      this.player.interrupt();
    }

    const inTranscript = message.serverContent?.inputTranscription?.text;
    if (inTranscript) {
      this.pendingUserTranscript = `${this.pendingUserTranscript} ${inTranscript}`.trim();
    }

    const collectedCalls: FunctionCall[] = [...(message.toolCall?.functionCalls ?? [])];
    const parts = message.serverContent?.modelTurn?.parts ?? [];
    for (const part of parts) {
      if (part.inlineData?.data && part.inlineData.mimeType?.startsWith('audio/pcm')) {
        this.player.enqueueBase64Pcm24k(part.inlineData.data);
      }
      if (part.text) {
        this.callbacks.onCaption(part.text);
      }
      if (part.functionCall) {
        collectedCalls.push(part.functionCall);
      }
    }

    const outTranscript = message.serverContent?.outputTranscription?.text;
    if (outTranscript) {
      this.callbacks.onCaption(outTranscript);
    }

    for (const call of collectedCalls) {
      if (call.name !== 'pin_memory') continue;
      const rawArgs = (call.args ?? {}) as Record<string, unknown>;
      const args: PinMemoryArgs = {
        title: typeof rawArgs.title === 'string' && rawArgs.title.trim() ? rawArgs.title.trim() : 'Pinned Location',
        description:
          typeof rawArgs.description === 'string' && rawArgs.description.trim()
            ? rawArgs.description.trim()
            : 'Visual memory captured by EchoMap.',
        category: normalizeCategory(rawArgs.category),
        spokenTranscript:
          typeof rawArgs.spokenTranscript === 'string' && rawArgs.spokenTranscript.trim()
            ? rawArgs.spokenTranscript.trim()
            : this.pendingUserTranscript,
      };

      try {
        this.lastToolPinAt = Date.now();
        this.pendingUserTranscript = '';
        const created = await this.callbacks.onPinMemory(args);
        if (this.session && call.id) {
          this.session.sendToolResponse({
            functionResponses: [
              {
                id: call.id,
                name: call.name,
                response: { status: 'pinned', memoryId: created.id },
              },
            ],
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save pin';
        this.callbacks.onPinError?.(msg);
        if (this.session && call.id) {
          this.session.sendToolResponse({
            functionResponses: [
              {
                id: call.id,
                name: call.name,
                response: {
                  status: 'error',
                  message: msg,
                },
              },
            ],
          });
        }
      }
    }

    if (message.serverContent?.turnComplete || message.serverContent?.generationComplete) {
      const transcript = this.pendingUserTranscript.trim();
      this.pendingUserTranscript = '';
      if (
        transcript &&
        PIN_INTENT_PATTERN.test(transcript) &&
        Date.now() - this.lastToolPinAt > 6000 &&
        this.callbacks.onVoicePinFallback
      ) {
        this.lastToolPinAt = Date.now();
        try {
          await this.callbacks.onVoicePinFallback(transcript);
        } catch (err) {
          this.callbacks.onPinError?.(
            err instanceof Error ? err.message : 'Failed to save voice pin'
          );
        }
      }
    }
  }

  sendAudioChunk(base64Pcm16k: string): void {
    if (!this.session) return;
    this.session.sendRealtimeInput({
      audio: {
        data: base64Pcm16k,
        mimeType: 'audio/pcm;rate=16000',
      },
    });
  }

  sendVideoFrame(base64Jpeg: string): void {
    if (!this.session) return;
    this.session.sendRealtimeInput({
      video: {
        data: base64Jpeg,
        mimeType: 'image/jpeg',
      },
    });
  }

  async disconnect(): Promise<void> {
    this.closedIntentionally = true;
    try {
      this.session?.close();
    } catch {
      // Ignore close errors
    }
    this.session = null;
    await this.player.close();
    this.callbacks.onStatusChange('disconnected');
  }
}
