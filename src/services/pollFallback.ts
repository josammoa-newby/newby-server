import type { PollContent } from '../ai/dailyPoll.js';

// LLM 이 실패했을 때 쓰는 예비 질문. 질문 80자, 선택지 30자 이내, 가볍고 중립적인 주제만.
// 수는 최근 14일 중복 회피에 충분하도록 항상 15개 이상으로 유지한다.
export const FALLBACK_POLLS: readonly PollContent[] = [
  { question: '점심시간, 어느 쪽이 더 편한가요?', optionA: '팀원들과 함께 먹기', optionB: '혼자 조용히 먹기' },
  { question: '업무 요청을 받을 때 더 좋은 방식은?', optionA: '메신저로 글로 받기', optionB: '말로 직접 듣기' },
  { question: '모르는 게 생겼을 때 먼저 하는 행동은?', optionA: '일단 혼자 찾아보기', optionB: '바로 선배에게 물어보기' },
  { question: '출근 후 첫 30분은 어떻게 쓰고 싶나요?', optionA: '할 일 정리부터', optionB: '가벼운 대화로 시작' },
  { question: '회의에서 더 편한 역할은?', optionA: '의견을 먼저 말하는 쪽', optionB: '듣고 정리해서 말하는 쪽' },
  { question: '일할 때 더 중요한 것은?', optionA: '빠른 속도', optionB: '꼼꼼한 완성도' },
  { question: '퇴근 후 더 끌리는 시간은?', optionA: '집에서 푹 쉬기', optionB: '밖에서 사람 만나기' },
  { question: '피드백을 받는다면 어떤 방식이 좋나요?', optionA: '그때그때 바로', optionB: '정리해서 한 번에' },
  { question: '새 업무를 맡을 때 더 마음이 편한 쪽은?', optionA: '정해진 방법이 있는 일', optionB: '내 방식대로 해보는 일' },
  { question: '회사 행사에 대한 내 마음은?', optionA: '가끔은 참여하고 싶다', optionB: '업무 시간에만 하면 충분하다' },
  { question: '일이 몰릴 때 더 나은 선택은?', optionA: '우선순위를 정해 하나씩', optionB: '여러 개를 동시에 진행' },
  { question: '성장하기 좋은 환경은 어느 쪽인가요?', optionA: '체계적으로 가르쳐주는 곳', optionB: '스스로 부딪히며 배우는 곳' },
  { question: '실수했을 때 더 나은 대처는?', optionA: '바로 말하고 해결하기', optionB: '해결책을 찾은 뒤 말하기' },
  { question: '이직을 생각할 때 더 끌리는 조건은?', optionA: '더 높은 연봉', optionB: '더 좋은 근무 환경' },
  { question: '업무 공간은 어느 쪽이 좋나요?', optionA: '조용한 개인 공간', optionB: '소통이 쉬운 열린 공간' },
  { question: '주간 계획은 언제 세우는 편인가요?', optionA: '월요일 아침에', optionB: '금요일에 미리' },
  { question: '선배와의 대화에서 더 편한 자리는?', optionA: '일대일 면담', optionB: '여럿이 함께하는 자리' },
  { question: '칭찬을 받을 때 더 기분 좋은 곳은?', optionA: '모두 앞에서', optionB: '조용히 따로' },
  { question: '배우고 싶은 방식은 어느 쪽인가요?', optionA: '책과 강의로 공부', optionB: '실전에서 직접 해보기' },
  { question: '쉬는 날 일 생각이 나면?', optionA: '메모만 해두고 잊기', optionB: '미리 조금 정리해두기' },
  { question: '프로젝트에서 더 맡고 싶은 역할은?', optionA: '처음 기획하는 역할', optionB: '마무리까지 다듬는 역할' },
  { question: '팀 내 연락 방식, 어느 쪽이 좋나요?', optionA: '짧게 자주', optionB: '모아서 한 번에' },
  { question: '일에서 더 보람을 느끼는 순간은?', optionA: '눈에 띄는 성과를 냈을 때', optionB: '동료에게 도움이 됐을 때' },
  { question: '신입 시절 더 필요한 것은?', optionA: '넓게 경험해보는 시간', optionB: '한 분야를 깊게 파는 시간' },
];
