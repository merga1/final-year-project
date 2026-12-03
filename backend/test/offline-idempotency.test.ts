process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-suite-strong-jwt-secret-key-2026';

import 'reflect-metadata';
import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { IdempotencyService } from '../src/common/idempotency.service';
import { IdempotencyKey } from '../src/common/idempotency-key.entity';
import { InMemoryRepository } from './helpers/in-memory-repo';

describe('Phase 2 Task 2.6 idempotent mutation replay', () => {
  it('runs work once and replays the stored JSON for the same key', async () => {
    const repo = new InMemoryRepository<IdempotencyKey>();
    const service = new IdempotencyService(repo as any);
    let calls = 0;
    const first = await service.run('key-1', 'user-1', 'POST /tickets', async () => {
      calls += 1;
      return { id: 'ticket-1', status: 'pending' };
    });
    const second = await service.run('key-1', 'user-1', 'POST /tickets', async () => {
      calls += 1;
      return { id: 'ticket-2', status: 'pending' };
    });
    assert.equal(calls, 1);
    assert.deepEqual(second, first);
  });

  it('does not replay a key that belongs to another user or scope', async () => {
    const repo = new InMemoryRepository<IdempotencyKey>();
    const service = new IdempotencyService(repo as any);
    await service.run('shared', 'user-1', 'POST /tickets', async () => ({ id: 'a' }));
    const other = await service.run('shared', 'user-2', 'POST /tickets', async () => ({ id: 'b' }));
    assert.equal(other.id, 'b');
  });
});
