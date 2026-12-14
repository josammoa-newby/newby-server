// 사용자(신입)에게 보여주는 결과 화면 문구. 사용자 표시용이며 AI 프롬프트에 쓰지 않는다.
// (AI 프롬프트용 문장은 rules.ts 의 LETTER_SENTENCES 를 쓴다.)
// 코드 앞 세 글자(directness, control, reporting)의 글자별로 한 줄씩 정해진다.
export const TRAIT_LINES: readonly Record<string, string>[] = [
  {
    D: '고칠 점은 그 자리에서 바로 말해요',
    I: '고칠 점은 돌려서 은근히 말해요',
  },
  {
    C: '일을 맡긴 뒤에도 중간중간 확인해요',
    A: '일을 맡기면 끝까지 믿고 기다려요',
  },
  {
    R: '보고는 결론부터 듣고 싶어 해요',
    P: '보고는 과정부터 차근차근 듣고 싶어 해요',
  },
];

// 최종 code(피드백 보정 반영)의 앞 세 글자로 최대 3줄을 만든다. 알 수 없는 글자('?' 포함)는 그 줄을 건너뛴다.
export function getTraits(code: string): string[] {
  return TRAIT_LINES.flatMap((lines, i) => {
    const line = lines[code[i] ?? ''];
    return line ? [line] : [];
  });
}

// TYPE_NAMES 의 키와 같은 값(code 앞 두 글자). 앞 두 글자 중 '?' 가 있으면 null.
export function getTypeKey(code: string): string | null {
  const key = code.slice(0, 2);
  return key.length === 2 && !key.includes('?') ? key : null;
}
