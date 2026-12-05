export type MemoryCategory = 'accessibility' | 'landmark' | 'object' | 'personal';

export const MEMORY_CATEGORIES: readonly MemoryCategory[] = [
  'accessibility',
  'landmark',
  'object',
  'personal',
] as const;

export interface Memory {
  id: string;
  title: string;
  description: string;
  category: MemoryCategory;
  spokenTranscript: string;
  lat: number;
  lng: number;
  accuracyMeters: number | null;
  thumbnailDataUrl: string | null;
  createdAt: string;
}

export interface CreateMemoryInput {
  title: string;
  description: string;
  category: MemoryCategory;
  spokenTranscript?: string;
  lat: number;
  lng: number;
  accuracyMeters?: number | null;
  thumbnailDataUrl?: string | null;
}

export type WsMessage =
  | { type: 'connected'; count: number }
  | { type: 'memory:created'; payload: Memory }
  | { type: 'memory:deleted'; payload: { id: string } };
