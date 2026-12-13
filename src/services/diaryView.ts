// 일기 행을 API 응답 모양으로 바꾸는 순수 함수. DB 를 쓰지 않는다. (테스트하기 쉽게)
import type { DiaryRow } from '../repositories/diaryRepository.js';
import { toAnalysis } from './diaryAnalysis.js';
import type { DiaryAnalysis } from './diaryAnalysis.js';

export interface Diary {
  id: string;
  date: string;
  // 없으면 null
  title: string | null;
  content: string;
  mood: string | null;
  source: 'manual' | 'ai_message';
  messageId: string | null;
  createdAt: string;
  updatedAt: string;
  // AI 분석. 아직 분석하지 않았거나 content/mood 가 수정돼 비워졌으면 null
  analysis: DiaryAnalysis | null;
}

export function toDiary(row: DiaryRow): Diary {
  return {
    id: row.id,
    date: row.date,
    title: row.title,
    content: row.content,
    mood: row.mood,
    source: row.source,
    messageId: row.message_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    analysis: toAnalysis(row.analysis, row.analyzed_at),
  };
}

export interface CalendarDay {
  date: string;
  count: number;
}

// 날짜 목록을 날짜별 개수로 센다. 일기가 있는 날짜만, 날짜 오름차순.
export function summarizeByDate(dates: readonly string[]): CalendarDay[] {
  const counts = new Map<string, number>();
  for (const date of dates) counts.set(date, (counts.get(date) ?? 0) + 1);
  return [...counts.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([date, count]) => ({ date, count }));
}
