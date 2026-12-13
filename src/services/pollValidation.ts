import { AppError } from '../lib/AppError.js';
import { POLL_CHOICES } from './pollView.js';
import type { PollChoice } from './pollView.js';

function invalid(message: string): never {
  throw new AppError(400, 'VALIDATION_ERROR', message);
}

// body 는 { choice: 'a' | 'b' } 만 허용한다. 다른 값이나 추가 필드는 400.
export function validateVote(body: unknown): PollChoice {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) invalid('요청 본문이 올바르지 않습니다.');
  const record = body as Record<string, unknown>;
  const extra = Object.keys(record).filter((key) => key !== 'choice');
  if (extra.length > 0) invalid(`허용하지 않는 필드가 있습니다: ${extra.join(', ')}`);
  if (typeof record.choice !== 'string' || !(POLL_CHOICES as readonly string[]).includes(record.choice)) {
    invalid("choice 는 'a' 또는 'b' 여야 합니다.");
  }
  return record.choice as PollChoice;
}
