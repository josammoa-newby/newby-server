import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AppError } from '../lib/AppError.js';
import { toProfile } from '../repositories/profileRepository.js';
import type { ProfileRow } from '../repositories/profileRepository.js';
import { AVATAR_PATTERN } from './avatar.js';
import { PROFILE_UPDATABLE_FIELDS, validateAvatar, validateProfileUpdate } from './authValidation.js';
import { toUpdateResponse } from './profileService.js';

function rejectsAvatar(value: unknown) {
  assert.throws(
    () => validateProfileUpdate({ avatar: value }),
    (err: unknown) => err instanceof AppError && err.status === 400 && err.code === 'VALIDATION_ERROR' && err.message.includes('avatar'),
    `거절되어야 함: ${JSON.stringify(value)}`,
  );
}

describe('avatar 검증', () => {
  it('허용 범위: 최소 0-0-0, 최대 6-6-9, 예시 2-0-5', () => {
    for (const v of ['0-0-0', '6-6-9', '2-0-5', '3-4-7']) {
      assert.deepEqual(validateProfileUpdate({ avatar: v }), { avatar: v });
    }
  });

  it('전체 조합(7 x 7 x 10)이 모두 통과하고 정규식과 같은 규칙이다', () => {
    let count = 0;
    for (let a = 0; a <= 6; a++) for (let b = 0; b <= 6; b++) for (let c = 0; c <= 9; c++) {
      assert.equal(validateAvatar(`${a}-${b}-${c}`), `${a}-${b}-${c}`);
      count++;
    }
    assert.equal(count, 490);
    assert.ok(AVATAR_PATTERN.test('0-0-0'));
  });

  it('범위 밖 값은 400: 표정 7, 부리 7, 악세서리 10', () => {
    for (const v of ['7-0-0', '0-7-0', '0-0-10', '9-9-9', '-1-0-0']) rejectsAvatar(v);
  });

  it('형식 오류는 400', () => {
    for (const v of ['2-0', '2-0-5-1', '205', '2_0_5', '2 0 5', 'a-b-c', '2-0-x', '02-0-5', '2--5', 'duck_01', '2.0-0-5', '2-\n0-5']) rejectsAvatar(v);
  });

  it('앞뒤 공백은 제거하고 저장한다', () => {
    assert.deepEqual(validateProfileUpdate({ avatar: ' 2-0-5 ' }), { avatar: '2-0-5' });
    assert.deepEqual(validateProfileUpdate({ avatar: '2-0-5\n' }), { avatar: '2-0-5' });
  });

  it('null 이나 빈 문자열이면 값을 비운다(null)', () => {
    assert.deepEqual(validateProfileUpdate({ avatar: null }), { avatar: null });
    assert.deepEqual(validateProfileUpdate({ avatar: '' }), { avatar: null });
    assert.deepEqual(validateProfileUpdate({ avatar: '   ' }), { avatar: null });
  });

  it('문자열이 아니면 400', () => {
    for (const v of [205, 2, 0, true, false, {}, [], ['2-0-5'], [2, 0, 5]]) rejectsAvatar(v);
  });

  it('avatar 는 수정 가능 필드이고 다른 필드와 같이 보낼 수 있다', () => {
    assert.ok((PROFILE_UPDATABLE_FIELDS as readonly string[]).includes('avatar'));
    assert.deepEqual(validateProfileUpdate({ name: '김뉴비', avatar: '1-2-3' }), { name: '김뉴비', avatar: '1-2-3' });
  });

  it('avatar 를 보내지 않으면 결과에 avatar 키가 없다 (다른 값 수정이 avatar 를 지우지 않는다)', () => {
    assert.ok(!('avatar' in validateProfileUpdate({ name: '김뉴비' })));
  });
});

describe('avatar 응답', () => {
  const row: ProfileRow = {
    id: 'u1', username: 'newby', name: '홍길동', nickname: null, status_message: null, avatar: null, email: 'a@b.c',
    job: null, work_style: null, boss_style: null, marketing_agreed: false, created_at: '2026-12-01T00:00:00Z',
  };

  it('고르지 않았으면 기본값을 채우지 않고 null 그대로 내려준다', () => {
    assert.equal(toProfile(row).avatar, null);
    assert.equal(toUpdateResponse(toProfile(row)).avatar, null);
  });

  it('저장된 값은 그대로 내려준다', () => {
    assert.equal(toProfile({ ...row, avatar: '2-0-5' }).avatar, '2-0-5');
    assert.equal(toUpdateResponse(toProfile({ ...row, avatar: '6-6-9' })).avatar, '6-6-9');
  });
});
