import fs from 'node:fs';
import path from 'node:path';
import type { CreateMemoryInput, Memory } from '../shared/types.js';

export interface MemoryStoreOptions {
  seedIfMissing?: boolean;
}

const SEED_MEMORIES: Memory[] = [
  {
    id: 'mem_1733371200000',
    title: 'Accessible Ramp - North Entrance',
    description: 'Step-free concrete ramp next to the blue awning, well-lit.',
    category: 'accessibility',
    spokenTranscript: 'Remember this is the step-free entrance for next time.',
    lat: 30.2689,
    lng: 78.0061,
    accuracyMeters: 12,
    thumbnailDataUrl: null,
    createdAt: '2026-12-05T09:30:00Z',
  },
  {
    id: 'mem_1733370900000',
    title: 'Corner Pharmacy Signpost',
    description: 'Green illuminated cross sign at the main pedestrian crossing.',
    category: 'landmark',
    spokenTranscript: 'Pinned the pharmacy corner landmark on your map.',
    lat: 30.2705,
    lng: 78.0085,
    accuracyMeters: 9,
    thumbnailDataUrl: null,
    createdAt: '2026-12-05T09:25:00Z',
  },
  {
    id: 'mem_1733370600000',
    title: 'Key Locker - Lobby Desk',
    description: 'Brass drop box beside the reception counter on the left wall.',
    category: 'object',
    spokenTranscript: 'Saved the lobby key locker location.',
    lat: 30.2672,
    lng: 78.004,
    accuracyMeters: 15,
    thumbnailDataUrl: null,
    createdAt: '2026-12-05T09:20:00Z',
  },
];

export class MemoryStore {
  private readonly filePath: string;
  private memories: Memory[];
  private lastTimestamp = 0;

  constructor(
    filePath: string = path.resolve(process.cwd(), 'data/memories.json'),
    options: MemoryStoreOptions = {}
  ) {
    this.filePath = filePath;
    this.memories = this.loadInitial(Boolean(options.seedIfMissing));
  }

  private loadInitial(seedIfMissing: boolean): Memory[] {
    if (fs.existsSync(this.filePath)) {
      try {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed as Memory[];
        }
      } catch {
        // Fall through to empty or seeded state if file is unreadable
      }
    }

    const initial = seedIfMissing ? SEED_MEMORIES.map((item) => ({ ...item })) : [];
    this.memories = initial;
    if (seedIfMissing) {
      this.persist();
    }
    return initial;
  }

  list(): Memory[] {
    return [...this.memories].sort((a, b) => {
      const timeDiff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
      if (timeDiff !== 0) {
        return timeDiff;
      }
      return b.id.localeCompare(a.id);
    });
  }

  create(input: CreateMemoryInput): Memory {
    let now = Date.now();
    if (now <= this.lastTimestamp) {
      now = this.lastTimestamp + 1;
    }
    this.lastTimestamp = now;

    const memory: Memory = {
      id: `mem_${now}`,
      title: input.title.trim(),
      description: input.description.trim(),
      category: input.category,
      spokenTranscript: (input.spokenTranscript ?? '').trim(),
      lat: input.lat,
      lng: input.lng,
      accuracyMeters:
        typeof input.accuracyMeters === 'number' && Number.isFinite(input.accuracyMeters)
          ? Math.round(input.accuracyMeters)
          : null,
      thumbnailDataUrl:
        typeof input.thumbnailDataUrl === 'string' && input.thumbnailDataUrl.length > 0
          ? input.thumbnailDataUrl
          : null,
      createdAt: new Date(now).toISOString(),
    };

    this.memories.push(memory);
    this.persist();
    return memory;
  }

  delete(id: string): boolean {
    const index = this.memories.findIndex((item) => item.id === id);
    if (index === -1) {
      return false;
    }
    this.memories.splice(index, 1);
    this.persist();
    return true;
  }

  persist(): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tempPath = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(this.memories, null, 2), 'utf-8');
    fs.renameSync(tempPath, this.filePath);
  }
}
