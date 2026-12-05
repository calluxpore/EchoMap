import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { Memory, WsMessage } from '../shared/types.js';
import { createEchoMapServer, type EchoMapServerHandle } from './app.js';

describe('EchoMap API and WebSocket server', () => {
  let tmpDir: string;
  let storePath: string;
  let handle: EchoMapServerHandle;
  let baseUrl: string;
  let wsUrl: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echomap-test-'));
    storePath = path.join(tmpDir, 'memories.json');
    handle = createEchoMapServer({ storePath, seedIfMissing: false });

    await new Promise<void>((resolve) => {
      handle.server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = handle.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
  });

  afterEach(async () => {
    await handle.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('POST /api/memories creates a valid memory with null thumbnail by default and GET /api/memories returns it', async () => {
    const payload = {
      title: 'Accessible Ramp - North Entrance',
      description: 'Step-free concrete ramp next to the blue awning, well-lit.',
      category: 'accessibility',
      spokenTranscript: 'Remember this is the step-free entrance for next time.',
      lat: 30.2689,
      lng: 78.0061,
      accuracyMeters: 12,
    };

    const postRes = await request(handle.app).post('/api/memories').send(payload).expect(201);
    const created = postRes.body as Memory;

    expect(created.id).toMatch(/^mem_\d+$/);
    expect(created.title).toBe(payload.title);
    expect(created.description).toBe(payload.description);
    expect(created.category).toBe('accessibility');
    expect(created.spokenTranscript).toBe(payload.spokenTranscript);
    expect(created.lat).toBe(30.2689);
    expect(created.lng).toBe(78.0061);
    expect(created.accuracyMeters).toBe(12);
    expect(created.thumbnailDataUrl).toBeNull();
    expect(Number.isNaN(Date.parse(created.createdAt))).toBe(false);

    const getRes = await request(handle.app).get('/api/memories').expect(200);
    expect(Array.isArray(getRes.body.memories)).toBe(true);
    expect(getRes.body.memories).toHaveLength(1);
    expect(getRes.body.memories[0]).toEqual(created);
  });

  it('POST /api/memories rejects invalid payloads with 400', async () => {
    await request(handle.app)
      .post('/api/memories')
      .send({
        title: '',
        description: 'Missing title',
        category: 'invalid_category',
        lat: 30.2689,
        lng: 78.0061,
      })
      .expect(400);
  });

  it('GET /api/memories returns multiple memories sorted newest-first and DELETE removes one', async () => {
    const first = await request(handle.app)
      .post('/api/memories')
      .send({
        title: 'First Landmark',
        description: 'Older memory',
        category: 'landmark',
        lat: 30.2689,
        lng: 78.0061,
      })
      .expect(201);

    const second = await request(handle.app)
      .post('/api/memories')
      .send({
        title: 'Second Object',
        description: 'Newer memory',
        category: 'object',
        lat: 30.2701,
        lng: 78.0072,
      })
      .expect(201);

    const listRes = await request(handle.app).get('/api/memories').expect(200);
    expect(listRes.body.memories.map((m: Memory) => m.id)).toEqual([
      second.body.id,
      first.body.id,
    ]);

    await request(handle.app).delete(`/api/memories/${first.body.id}`).expect(200);
    await request(handle.app).delete(`/api/memories/${first.body.id}`).expect(404);

    const afterDelete = await request(handle.app).get('/api/memories').expect(200);
    expect(afterDelete.body.memories).toHaveLength(1);
    expect(afterDelete.body.memories[0].id).toBe(second.body.id);
  });

  it('broadcasts memory:created and memory:deleted WebSocket payloads in real time', async () => {
    const messages: WsMessage[] = [];
    const ws = new WebSocket(wsUrl);

    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    ws.on('message', (data) => {
      messages.push(JSON.parse(data.toString()) as WsMessage);
    });

    // Wait for initial 'connected' message
    await new Promise((resolve) => setTimeout(resolve, 40));

    const createRes = await fetch(`${baseUrl}/api/memories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Pharmacy Side Door',
        description: 'Green neon cross above white door.',
        category: 'landmark',
        spokenTranscript: 'Pin the pharmacy entrance.',
        lat: 30.2705,
        lng: 78.0085,
        accuracyMeters: 7,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as Memory;

    await new Promise((resolve) => setTimeout(resolve, 50));

    const createdEvent = messages.find((m) => m.type === 'memory:created');
    expect(createdEvent).toBeDefined();
    if (createdEvent && createdEvent.type === 'memory:created') {
      expect(createdEvent.payload).toEqual(created);
    }

    const delRes = await fetch(`${baseUrl}/api/memories/${created.id}`, {
      method: 'DELETE',
    });
    expect(delRes.status).toBe(200);

    await new Promise((resolve) => setTimeout(resolve, 50));

    const deletedEvent = messages.find((m) => m.type === 'memory:deleted');
    expect(deletedEvent).toEqual({
      type: 'memory:deleted',
      payload: { id: created.id },
    });

    ws.close();
  });
});
