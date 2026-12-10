// Supabase(앞단 Cloudflare 포함) 장애를 일반 에러와 구분한다.
// 프로젝트가 중지되거나 복구 중이면 JSON 대신 HTML 에러 페이지(예: 526)가 오고, 연결 자체가 실패하기도 한다.

export const DB_UNAVAILABLE_CODE = 'DB_UNAVAILABLE';
export const DB_UNAVAILABLE_MESSAGE = '일시적으로 서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.';

export type DbOutageKind = 'html' | 'cloudflare' | 'network';

const LOG_TEXT_MAX = 200;
const CAUSE_DEPTH = 3;

const HTML_RE = /<!doctype\s+html|<html[\s>]/i;
const CLOUDFLARE_RE = /cloudflare|error code 5\d\d|invalid ssl certificate|ssl handshake failed/i;
const NETWORK_RE =
  /fetch failed|network request failed|networkerror|socket hang up|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|UND_ERR_(CONNECT_TIMEOUT|HEADERS_TIMEOUT|SOCKET)|connect timeout/i;
const NETWORK_NAMES = new Set(['AbortError', 'TimeoutError', 'AuthRetryableFetchError']);
// 일반 500 은 앱 버그일 수 있으니 제외하고, 게이트웨이/Cloudflare 계열 상태만 장애로 본다
const OUTAGE_STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

// 에러와 cause 체인에서 검사할 텍스트를 모은다
function collectTexts(err: unknown): { texts: string[]; status: number | null; names: string[] } {
  const texts: string[] = [];
  const names: string[] = [];
  let status: number | null = null;
  let current: unknown = err;

  for (let depth = 0; depth <= CAUSE_DEPTH && current !== undefined && current !== null; depth += 1) {
    if (typeof current === 'string') {
      texts.push(current);
      break;
    }
    const rec = asRecord(current);
    if (!rec) break;
    texts.push(textOf(rec.message), textOf(rec.details), textOf(rec.hint), textOf(rec.code));
    names.push(textOf(rec.name));
    if (status === null && typeof rec.status === 'number') status = rec.status;
    current = rec.cause;
  }
  return { texts: texts.filter(Boolean), status, names };
}

export function classifyDbOutage(err: unknown): DbOutageKind | null {
  const { texts, status, names } = collectTexts(err);
  const joined = texts.join('\n');

  if (HTML_RE.test(joined)) return 'html';
  if (CLOUDFLARE_RE.test(joined) || (status !== null && OUTAGE_STATUSES.has(status))) return 'cloudflare';
  if (NETWORK_RE.test(joined) || names.some((name) => NETWORK_NAMES.has(name))) return 'network';
  return null;
}

export function isDbUnavailable(err: unknown): boolean {
  return classifyDbOutage(err) !== null;
}

function stripTags(text: string): string {
  return text
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// 로그용 한 줄. 종류/상태 코드와 태그를 제거한 앞 200자만 담는다. HTML 전체를 찍지 않는다
export function summarizeDbOutage(err: unknown): string {
  const kind = classifyDbOutage(err) ?? 'unknown';
  const { texts, status } = collectTexts(err);
  const text = stripTags(texts.join(' ')).slice(0, LOG_TEXT_MAX);
  const head = status !== null ? `${kind} status=${status}` : kind;
  return `[db-unavailable] ${head} ${text}`.trim();
}
