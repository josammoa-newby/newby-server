import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DiaryRow } from '../repositories/diaryRepository.js';
import { summarizeByDate, toDiary } from './diaryView.js';

const row = (overrides: Partial<DiaryRow> = {}): DiaryRow => ({
  id: 'id1', date: '2026-10-24', title: '첫 출근', content: '내용', mood: '뿌듯', source: 'manual', message_id: null,
  created_at: '2026-10-24T00:00:00+00:00', updated_at: '2026-10-24T00:00:00+00:00', analysis: null, analyzed_at: null, ...overrides,
});

describe('toDiary', () => {
  it('title 을 응답에 포함하고 없으면 null', () => {
    assert.equal(toDiary(row()).title, '첫 출근');
    assert.equal(toDiary(row({ title: null })).title, null);
  });

  it('다른 필드는 기존대로 매핑한다', () => {
    const d = toDiary(row());
    assert.deepEqual(
      { id: d.id, date: d.date, content: d.content, mood: d.mood, source: d.source, messageId: d.messageId, analysis: d.analysis },
      { id: 'id1', date: '2026-10-24', content: '내용', mood: '뿌듯', source: 'manual', messageId: null, analysis: null },
    );
  });
});

describe('summarizeByDate (캘린더 집계)', () => {
  it('일기가 있는 날짜만, 날짜 오름차순으로 센다', () => {
    assert.deepEqual(summarizeByDate(['2026-10-03', '2026-10-01', '2026-10-03', '2026-10-03']), [
      { date: '2026-10-01', count: 1 },
      { date: '2026-10-03', count: 3 },
    ]);
  });
  it('없으면 빈 배열', () => assert.deepEqual(summarizeByDate([]), []));
  it('응답에 date, count 만 있다', () => {
    assert.deepEqual(Object.keys(summarizeByDate(['2026-10-01'])[0]).sort(), ['count', 'date']);
  });
});
