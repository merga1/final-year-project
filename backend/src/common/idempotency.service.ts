import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { IdempotencyKey } from './idempotency-key.entity';

@Injectable()
export class IdempotencyService {
  constructor(
    @InjectRepository(IdempotencyKey)
    private readonly repo: Repository<IdempotencyKey>,
  ) {}

  /**
   * Replays a stored JSON response when the same user repeats a mutation
   * with the same Idempotency-Key. First call runs `work` and stores the result.
   */
  async run<T>(
    key: string | undefined,
    userId: string,
    scope: string,
    work: () => Promise<T>,
  ): Promise<T> {
    const normalized = key?.trim();
    if (!normalized) return work();

    const existing = await this.repo.findOneBy({ userId, scope, key: normalized });
    if (existing?.responseJson) {
      return JSON.parse(existing.responseJson) as T;
    }

    const result = await work();
    await this.repo.save(
      this.repo.create({
        userId,
        scope,
        key: normalized,
        responseJson: JSON.stringify(result),
      }),
    );
    return result;
  }
}
