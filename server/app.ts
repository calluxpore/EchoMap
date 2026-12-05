import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  MEMORY_CATEGORIES,
  type CreateMemoryInput,
  type MemoryCategory,
  type WsMessage,
} from '../shared/types.js';
import { MemoryStore } from './store.js';

export interface EchoMapServerOptions {
  storePath?: string;
  seedIfMissing?: boolean;
}

export interface EchoMapServerHandle {
  app: express.Express;
  server: http.Server;
  wss: WebSocketServer;
  store: MemoryStore;
  broadcast: (message: WsMessage) => void;
  close: () => Promise<void>;
}

function isValidCategory(value: unknown): value is MemoryCategory {
  return typeof value === 'string' && (MEMORY_CATEGORIES as readonly string[]).includes(value);
}

function validateMemoryBody(body: unknown): { ok: true; data: CreateMemoryInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const obj = body as Record<string, unknown>;
  if (typeof obj.title !== 'string' || obj.title.trim().length === 0) {
    return { ok: false, error: 'Field "title" is required and must be a non-empty string.' };
  }
  if (typeof obj.description !== 'string' || obj.description.trim().length === 0) {
    return { ok: false, error: 'Field "description" is required and must be a non-empty string.' };
  }
  if (!isValidCategory(obj.category)) {
    return {
      ok: false,
      error: `Field "category" must be one of: ${MEMORY_CATEGORIES.join(', ')}.`,
    };
  }
  if (typeof obj.lat !== 'number' || !Number.isFinite(obj.lat) || obj.lat < -90 || obj.lat > 90) {
    return { ok: false, error: 'Field "lat" must be a finite latitude between -90 and 90.' };
  }
  if (typeof obj.lng !== 'number' || !Number.isFinite(obj.lng) || obj.lng < -180 || obj.lng > 180) {
    return { ok: false, error: 'Field "lng" must be a finite longitude between -180 and 180.' };
  }

  return {
    ok: true,
    data: {
      title: obj.title,
      description: obj.description,
      category: obj.category,
      spokenTranscript: typeof obj.spokenTranscript === 'string' ? obj.spokenTranscript : '',
      lat: obj.lat,
      lng: obj.lng,
      accuracyMeters:
        typeof obj.accuracyMeters === 'number' && Number.isFinite(obj.accuracyMeters)
          ? obj.accuracyMeters
          : null,
      thumbnailDataUrl:
        typeof obj.thumbnailDataUrl === 'string' && obj.thumbnailDataUrl.startsWith('data:image/')
          ? obj.thumbnailDataUrl
          : null,
    },
  };
}

export function createEchoMapServer(options: EchoMapServerOptions = {}): EchoMapServerHandle {
  const store = new MemoryStore(options.storePath, {
    seedIfMissing: options.seedIfMissing ?? false,
  });

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const broadcast = (message: WsMessage) => {
    const serialized = JSON.stringify(message);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized);
      }
    }
  };

  wss.on('connection', (socket) => {
    const welcome: WsMessage = { type: 'connected', count: store.list().length };
    socket.send(JSON.stringify(welcome));
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/memories', (_req, res) => {
    res.json({ memories: store.list() });
  });

  app.post('/api/memories', (req, res) => {
    const validation = validateMemoryBody(req.body);
    if (!validation.ok) {
      res.status(400).json({ error: validation.error });
      return;
    }
    const created = store.create(validation.data);
    broadcast({ type: 'memory:created', payload: created });
    res.status(201).json(created);
  });

  app.delete('/api/memories/:id', (req, res) => {
    const { id } = req.params;
    const deleted = store.delete(id);
    if (!deleted) {
      res.status(404).json({ error: `Memory "${id}" not found.` });
      return;
    }
    broadcast({ type: 'memory:deleted', payload: { id } });
    res.json({ deleted: true, id });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
          next();
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const close = async () => {
    for (const client of wss.clients) {
      client.terminate();
    }
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve, reject) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close((err) => (err ? reject(err) : resolve()));
    });
  };

  return { app, server, wss, store, broadcast, close };
}
