import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AppError } from '../lib/AppError.js';
import { validateAnalyzeBody, validateDiaryCalendarQuery, validateDiaryCreate, validateDiaryId, validateDiaryPatch } from './diaryValidation.js';

const isValidation = (err: unknown) => err instanceof AppError && err.status === 400 && err.code === 'VALIDATION_ERROR';

describe('validateAnalyzeBody', () => {
  it('본문이 없거나 비어 있으면 force: false', () => {
    assert.deepEqual(validateAnalyzeBody(undefined), { force: false });
    assert.deepEqual(validateAnalyzeBody(null), { force: false });
    assert.deepEqual(validateAnalyzeBody({}), { force: false });
  });

  it('force 는 boolean 만 받는다', () => {
    assert.deepEqual(validateAnalyzeBody({ force: true }), { force: true });
    assert.deepEqual(validateAnalyzeBody({ force: false }), { force: false });
    for (const force of ['true', 1, 0, null, [], {}]) {
      assert.throws(() => validateAnalyzeBody({ force }), isValidation, String(force));
    }
  });

  it('객체가 아닌 본문은 400', () => {
    for (const body of ['x', 1, true, []]) assert.throws(() => validateAnalyzeBody(body), isValidation);
  });
});

describe('validateDiaryId', () => {
  it('uuid 가 아니면 404 DIARY_NOT_FOUND', () => {
    assert.equal(validateDiaryId('11111111-1111-4111-8111-111111111111'), '11111111-1111-4111-8111-111111111111');
    assert.throws(
      () => validateDiaryId('abc'),
      (err: unknown) => err instanceof AppError && err.status === 404 && err.code === 'DIARY_NOT_FOUND',
    );
  });
});

describe('title 검증', () => {
  const create = (title: unknown) => validateDiaryCreate({ content: '내용', title }).title;

  it('앞뒤 공백을 제거한다', () => assert.equal(create('  첫 출근  '), '첫 출근'));
  it('없거나 null 이면 null', () => {
    assert.equal(validateDiaryCreate({ content: '내용' }).title, null);
    assert.equal(create(null), null);
  });
  it('빈 문자열과 공백뿐인 문자열은 null', () => {
    assert.equal(create(''), null);
    assert.equal(create('   '), null);
  });
  it('50자는 통과하고 51자는 400', () => {
    assert.equal(create('가'.repeat(50)), '가'.repeat(50));
    assert.throws(() => create('가'.repeat(51)), isValidation);
  });
  it('공백을 뺀 길이로 센다 (공백 포함 51자여도 trim 후 50자면 통과)', () => {
    assert.equal(create(` ${'가'.repeat(50)} `), '가'.repeat(50));
  });
  it('문자열이 아니면 400', () => {
    for (const t of [1, true, [], {}]) assert.throws(() => create(t), isValidation, String(t));
  });
  it('content 검증은 그대로다', () => {
    assert.throws(() => validateDiaryCreate({ title: '제목', content: '  ' }), isValidation);
  });

  it('PATCH: title 만 보내도 된다. 빈 문자열과 null 은 null 로 비운다', () => {
    assert.deepEqual(validateDiaryPatch({ title: ' 새 제목 ' }), { title: '새 제목' });
    assert.deepEqual(validateDiaryPatch({ title: '' }), { title: null });
    assert.deepEqual(validateDiaryPatch({ title: null }), { title: null });
  });
  it('PATCH: title 이 없으면 키도 없다 (바뀌지 않음)', () => {
    assert.deepEqual(validateDiaryPatch({ content: '내용' }), { content: '내용' });
  });
  it('PATCH: 51자는 400', () => assert.throws(() => validateDiaryPatch({ title: '가'.repeat(51) }), isValidation));
});

describe('validateDiaryCalendarQuery', () => {
  it('정상 범위', () => {
    assert.deepEqual(validateDiaryCalendarQuery({ from: '2026-10-01', to: '2026-10-31' }), { from: '2026-10-01', to: '2026-10-31' });
    assert.deepEqual(validateDiaryCalendarQuery({ from: '2026-10-05', to: '2026-10-05' }), { from: '2026-10-05', to: '2026-10-05' });
  });
  it('from, to 는 필수', () => {
    for (const q of [{}, { from: '2026-10-01' }, { to: '2026-10-31' }, undefined]) {
      assert.throws(() => validateDiaryCalendarQuery(q), isValidation);
    }
  });
  it('형식이 틀리거나 없는 날짜는 400', () => {
    for (const bad of ['2026-1-1', '20261001', '2026-02-30', 'x', 5]) {
      assert.throws(() => validateDiaryCalendarQuery({ from: bad, to: '2026-10-31' }), isValidation, String(bad));
      assert.throws(() => validateDiaryCalendarQuery({ from: '2026-10-01', to: bad }), isValidation, String(bad));
    }
  });
  it('from 이 to 보다 늦으면 400', () => {
    assert.throws(() => validateDiaryCalendarQuery({ from: '2026-10-02', to: '2026-10-01' }), isValidation);
  });
  it('양 끝 포함 62일까지 통과, 63일은 400', () => {
    assert.doesNotThrow(() => validateDiaryCalendarQuery({ from: '2026-10-01', to: '2026-12-01' })); // 31+30+1 = 62일
    assert.throws(() => validateDiaryCalendarQuery({ from: '2026-10-01', to: '2026-12-02' }), isValidation); // 63일
  });
  it('윤년과 연도 경계도 일 수로 센다', () => {
    assert.doesNotThrow(() => validateDiaryCalendarQuery({ from: '2027-12-15', to: '2028-02-14' })); // 17+31+14 = 62일
    assert.throws(() => validateDiaryCalendarQuery({ from: '2027-12-15', to: '2028-02-15' }), isValidation);
  });
});
