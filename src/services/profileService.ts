import { AppError } from '../lib/AppError.js';
import * as profileRepository from '../repositories/profileRepository.js';
import type { Profile } from '../repositories/profileRepository.js';
import type { UserSummary } from './authService.js';
import type { ProfileUpdateInput } from './authValidation.js';

// PATCH /api/me 응답: 기존 필드(id, username, name, nickname)는 그대로 두고 statusMessage 만 더한다.
export function toUpdateResponse(profile: Profile): UserSummary & { nickname: string | null; statusMessage: string | null } {
  return { id: profile.id, username: profile.username, name: profile.name, nickname: profile.nickname, statusMessage: profile.statusMessage };
}

// userId 는 인증된 req.user.id 만 받는다. (service role 이라 RLS 가 막아주지 않는다)
export async function updateMyProfile(
  userId: string,
  input: ProfileUpdateInput,
): Promise<UserSummary & { nickname: string | null; statusMessage: string | null }> {
  const profile = await profileRepository.updateById(userId, input);
  if (!profile) {
    throw new AppError(404, 'PROFILE_NOT_FOUND', '프로필을 찾을 수 없어요');
  }
  return toUpdateResponse(profile);
}
