import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { toProfile } from '../repositories/profileRepository.js';
import type { ProfileRow } from '../repositories/profileRepository.js';
import { toUpdateResponse } from './profileService.js';

const row: ProfileRow = {
  id: 'u1', username: 'newby', name: '홍길동', nickname: '하나', status_message: '오늘도 화이팅', avatar: '2-0-5', email: 'a@b.c',
  job: '개발', work_style: '꼼꼼', boss_style: '친절', marketing_agreed: true, created_at: '2026-12-01T00:00:00Z',
};

describe('기존 응답 필드 유지', () => {
  it('GET /api/auth/me: 기존 필드가 그대로 있고 avatar 가 더해진다', () => {
    const profile = toProfile(row);
    assert.deepEqual(Object.keys(profile).sort(), [
      'avatar', 'bossStyle', 'createdAt', 'email', 'id', 'job', 'marketingAgreed', 'name', 'nickname', 'statusMessage', 'username', 'workStyle',
    ]);
    assert.equal(profile.nickname, '하나');
    assert.equal(profile.statusMessage, '오늘도 화이팅');
    assert.equal(profile.email, 'a@b.c');
  });

  it('상태 메시지가 없으면 statusMessage 는 null', () => {
    assert.equal(toProfile({ ...row, status_message: null }).statusMessage, null);
  });

  it('PATCH /api/me: 기존 5개 필드(id, username, name, nickname, statusMessage)에 avatar 가 더해진다', () => {
    assert.deepEqual(toUpdateResponse(toProfile(row)), { id: 'u1', username: 'newby', name: '홍길동', nickname: '하나', statusMessage: '오늘도 화이팅', avatar: '2-0-5' });
  });
});
