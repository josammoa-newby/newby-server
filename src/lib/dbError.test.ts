import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { classifyDbOutage, isDbUnavailable, summarizeDbOutage } from './dbError.js';

const cloudflareHtml =
  '<!DOCTYPE html><html><head><title>db.example.co | 526: Invalid SSL certificate</title>' +
  '<style>body{color:red}</style></head><body><h1>Invalid SSL certificate</h1>' +
  `<p>${'x'.repeat(500)}</p></body></html>`;

describe('classifyDbOutage', () => {
  it('HTML 본문 메시지를 장애로 본다', () => {
    assert.equal(classifyDbOutage({ message: cloudflareHtml, details: '', hint: '', code: '' }), 'html');
    assert.equal(classifyDbOutage(new Error('<html><body>Bad gateway</body></html>')), 'html');
  });

  it('Cloudflare 526 메시지와 5xx 상태를 장애로 본다', () => {
    assert.equal(classifyDbOutage(new Error('Error code 526: Invalid SSL certificate')), 'cloudflare');
    assert.equal(classifyDbOutage({ message: 'upstream', status: 522 }), 'cloudflare');
    assert.equal(classifyDbOutage({ message: 'bad gateway', status: 502 }), 'cloudflare');
  });

  it('네트워크 오류(연결 실패, 타임아웃, DNS)를 장애로 본다', () => {
    assert.equal(classifyDbOutage(new TypeError('fetch failed')), 'network');
    assert.equal(classifyDbOutage({ message: 'TypeError: fetch failed', details: 'getaddrinfo ENOTFOUND x' }), 'network');
    assert.equal(classifyDbOutage(new Error('connect ECONNREFUSED 1.2.3.4:443')), 'network');
    const timeout = new Error('The operation was aborted');
    timeout.name = 'TimeoutError';
    assert.equal(classifyDbOutage(timeout), 'network');
  });

  it('cause 안의 네트워크 오류도 찾는다', () => {
    const err = new TypeError('fetch failed', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT', message: 'Connect Timeout Error' } });
    assert.equal(classifyDbOutage(err), 'network');
  });

  it('일반 Supabase/앱 에러는 분류하지 않는다', () => {
    assert.equal(classifyDbOutage({ code: '23505', message: 'duplicate key value violates unique constraint "profiles_username_key"', details: '', hint: '' }), null);
    assert.equal(classifyDbOutage({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }), null);
    assert.equal(classifyDbOutage({ code: '57014', message: 'canceling statement due to statement timeout' }), null);
    assert.equal(classifyDbOutage({ message: 'Invalid login credentials', status: 400 }), null);
    assert.equal(classifyDbOutage({ message: 'internal', status: 500 }), null);
    assert.equal(classifyDbOutage(new Error('boom')), null);
    assert.equal(classifyDbOutage(undefined), null);
    assert.equal(isDbUnavailable(null), false);
  });
});

describe('summarizeDbOutage', () => {
  it('HTML 은 태그를 제거하고 앞 200자만 한 줄로 남긴다', () => {
    const line = summarizeDbOutage({ message: cloudflareHtml });
    assert.ok(!line.includes('\n'));
    assert.ok(!line.includes('<'));
    assert.ok(!line.includes('color:red'));
    assert.ok(line.includes('526: Invalid SSL certificate'));
    assert.ok(line.length <= '[db-unavailable] html '.length + 200);
  });

  it('상태 코드가 있으면 포함한다', () => {
    assert.match(summarizeDbOutage({ message: 'bad gateway', status: 502 }), /^\[db-unavailable\] cloudflare status=502 /);
  });
});
