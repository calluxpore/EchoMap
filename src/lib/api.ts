import type { CreateMemoryInput, Memory, WsMessage } from '../../shared/types';

export async function fetchMemories(): Promise<Memory[]> {
  const res = await fetch('/api/memories');
  if (!res.ok) {
    throw new Error(`Failed to fetch memories (${res.status})`);
  }
  const data = (await res.json()) as { memories: Memory[] };
  return data.memories;
}

export async function createMemory(input: CreateMemoryInput): Promise<Memory> {
  const res = await fetch('/api/memories', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Unknown error' }));
    throw new Error((err as { error?: string }).error || `Failed to create memory (${res.status})`);
  }
  return (await res.json()) as Memory;
}

export async function deleteMemory(id: string): Promise<void> {
  const res = await fetch(`/api/memories/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new Error(`Failed to delete memory (${res.status})`);
  }
}

export interface MemorySocketHandlers {
  onStatusChange?: (connected: boolean) => void;
  onMemoryCreated?: (memory: Memory) => void;
  onMemoryDeleted?: (id: string) => void;
}

export function connectMemorySocket(handlers: MemorySocketHandlers): () => void {
  let closedByCaller = false;
  let socket: WebSocket | null = null;
  let retryTimer: number | null = null;
  let attempt = 0;

  const connect = () => {
    if (closedByCaller) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    socket = new WebSocket(wsUrl);

    socket.onopen = () => {
      attempt = 0;
      handlers.onStatusChange?.(true);
    };

    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as WsMessage;
        if (msg.type === 'memory:created') {
          handlers.onMemoryCreated?.(msg.payload);
        } else if (msg.type === 'memory:deleted') {
          handlers.onMemoryDeleted?.(msg.payload.id);
        }
      } catch {
        // Ignore malformed messages
      }
    };

    socket.onclose = () => {
      handlers.onStatusChange?.(false);
      if (closedByCaller) return;
      const delay = Math.min(1000 * 2 ** attempt, 15000);
      attempt += 1;
      retryTimer = window.setTimeout(connect, delay);
    };

    socket.onerror = () => {
      socket?.close();
    };
  };

  connect();

  return () => {
    closedByCaller = true;
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
    }
    socket?.close();
  };
}
