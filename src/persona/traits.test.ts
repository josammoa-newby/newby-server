import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getTraits, getTypeKey } from './traits.js';
import { getTypeName } from './scoring.js';

const D = '고칠 점은 그 자리에서 바로 말해요';
const I = '고칠 점은 돌려서 은근히 말해요';
const C = '일을 맡긴 뒤에도 중간중간 확인해요';
const A = '일을 맡기면 끝까지 믿고 기다려요';
const R = '보고는 결론부터 듣고 싶어 해요';
const P = '보고는 과정부터 차근차근 듣고 싶어 해요';

describe('getTraits', () => {
  const cases: [string, string[]][] = [
    ['DCR', [D, C, R]],
    ['DCP', [D, C, P]],
    ['DAR', [D, A, R]],
    ['DAP', [D, A, P]],
    ['ICR', [I, C, R]],
    ['ICP', [I, C, P]],
    ['IAR', [I, A, R]],
    ['IAP', [I, A, P]],
  ];
  for (const [prefix, expected] of cases) {
    it(`${prefix} → 의도한 3줄 (4번째 글자는 영향 없음)`, () => {
      assert.deepEqual(getTraits(`${prefix}T`), expected);
      assert.deepEqual(getTraits(`${prefix}W`), expected);
    });
  }

  it("'?' 나 알 수 없는 글자는 해당 줄만 건너뛴다", () => {
    assert.deepEqual(getTraits('?CRT'), [C, R]);
    assert.deepEqual(getTraits('D?RT'), [D, R]);
    assert.deepEqual(getTraits('DC?T'), [D, C]);
    assert.deepEqual(getTraits('XYZ?'), []);
    assert.deepEqual(getTraits(''), []);
  });
});

describe('getTypeKey', () => {
  it('앞 두 글자이며 TYPE_NAMES 의 키와 같다', () => {
    for (const code of ['DCRT', 'DARW', 'ICPT', 'IAPW']) {
      assert.equal(getTypeKey(code), code.slice(0, 2));
      assert.notEqual(getTypeName(code), null);
    }
  });

  it("앞 두 글자 중 '?' 가 있으면 null", () => {
    assert.equal(getTypeKey('?CRT'), null);
    assert.equal(getTypeKey('D?RT'), null);
    assert.equal(getTypeKey('DC??'), 'DC');
    assert.equal(getTypeKey(''), null);
  });
});
