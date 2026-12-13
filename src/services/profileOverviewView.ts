// 프로필 요약의 "이번 주" 계산. DB 를 쓰지 않는 순수 함수. (테스트하기 쉽게)
import { kstDate } from './progress.js';

export interface WeekRecord {
  date: string;
  hasDiary: boolean;
}

// 한국 시간 기준 이번 주 월요일 ~ 일요일 (YYYY-MM-DD 7개)
export function weekDates(now: Date): string[] {
  const today = kstDate(now);
  // today 는 한국 날짜 문자열이다. UTC 자정으로 해석해 요일(0 일요일 ~ 6 토요일)을 구한다.
  const day = new Date(`${today}T00:00:00Z`).getUTCDay();
  const sinceMonday = (day + 6) % 7;
  return Array.from({ length: 7 }, (_, i) => kstDate(now, i - sinceMonday));
}

// 오늘 이후 날짜는 일기가 있어도(미래 날짜 일기) hasDiary 를 false 로 한다.
export function buildWeekRecords(now: Date, diaryDates: readonly string[]): WeekRecord[] {
  const today = kstDate(now);
  const written = new Set(diaryDates);
  return weekDates(now).map((date) => ({ date, hasDiary: date <= today && written.has(date) }));
}
