import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AppError } from '../lib/AppError.js';
import { validateNickname, validateProfileUpdate, validateStatusMessage } from './authValidation.js';

const rejects = (fn: () => unknown) =>
  assert.throws(fn, (e) => e instanceof AppError && e.status === 400 && e.code === 'VALIDATION_ERROR');

describe('statusMessage 검증', () => {
  it('길이 경계: 0자(빈 문자열)는 null, 1자와 30자는 통과, 31자는 400', () => {
    assert.equal(validateStatusMessage(''), null);
    assert.equal(validateStatusMessage('가'), '가');
    assert.equal(validateStatusMessage('가'.repeat(30)), '가'.repeat(30));
    rejects(() => validateStatusMessage('가'.repeat(31)));
  });

  it('공백만 있으면 null, 앞뒤 공백은 제거하고 길이는 제거 후에 센다', () => {
    assert.equal(validateStatusMessage('   '), null);
    assert.equal(validateStatusMessage('  오늘도 화이팅  '), '오늘도 화이팅');
    assert.equal(validateStatusMessage(` ${'가'.repeat(30)} `), '가'.repeat(30));
  });

  it('null 은 null (상태 메시지 지우기)', () => {
    assert.equal(validateStatusMessage(null), null);
  });

  it('제어문자(줄바꿈, 탭, 널, DEL, 유니코드 줄 구분자)와 문자열이 아닌 값은 400', () => {
    for (const v of ['줄\n바꿈', '탭\t', '널\u0000', '삭제\u007f', ' ', '\r', 5, true, [], {}]) rejects(() => validateStatusMessage(v));
  });

  it('PATCH /api/me 가 statusMessage 를 받는다', () => {
    assert.deepEqual(validateProfileUpdate({ statusMessage: '  열심히 하는 중 ' }), { statusMessage: '열심히 하는 중' });
    assert.deepEqual(validateProfileUpdate({ statusMessage: '' }), { statusMessage: null });
    assert.deepEqual(validateProfileUpdate({ statusMessage: null }), { statusMessage: null });
    assert.deepEqual(validateProfileUpdate({ nickname: '하나', statusMessage: '안녕' }), { nickname: '하나', statusMessage: '안녕' });
    rejects(() => validateProfileUpdate({ statusMessage: '가'.repeat(31) }));
    rejects(() => validateProfileUpdate({ statusMessage: '한\n줄' }));
  });

  it('닉네임과 같은 규칙을 쓴다 (같은 헬퍼): 길이만 다르다', () => {
    assert.equal(validateNickname('가'.repeat(20)), '가'.repeat(20));
    rejects(() => validateNickname('가'.repeat(21)));
    assert.equal(validateStatusMessage('가'.repeat(21)), '가'.repeat(21));
  });

  it('기존 필드는 그대로 받는다', () => {
    assert.deepEqual(validateProfileUpdate({ name: ' 홍길동 ', job: '개발' }), { name: '홍길동', job: '개발' });
    rejects(() => validateProfileUpdate({ username: 'hack' }));
  });
});
