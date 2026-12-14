# Newby Server API

- Base URL: `http://localhost:3000` (PORT 에 따라 다름)
- 모든 응답은 `{ success, data, error }` 형태입니다.
  - 성공: `{ "success": true, "data": ..., "error": null }`
  - 실패: `{ "success": false, "data": null, "error": { "code": "...", "message": "..." } }`

## 공통 에러

| status | code | 설명 |
| --- | --- | --- |
| 400 | VALIDATION_ERROR | 요청 값 검증 실패 |
| 401 | UNAUTHORIZED | 토큰이 없거나 유효하지 않음 |
| 404 | NOT_FOUND | 없는 경로 |
| 500 | INTERNAL_ERROR | 서버 오류 |
| 503 | DB_UNAVAILABLE | 외부 DB(Supabase) 장애. 메시지: "일시적으로 서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요." 잠시 후 재시도하면 된다 (어느 API 에서든 올 수 있음) |

## GET /api/health

인증 없음. 서버와 DB(Supabase) 연결을 확인한다. 배포 서버가 잠들지 않게 주기 호출(GitHub Actions keepalive)에도 쓴다. 다른 사용자 데이터는 읽지 않는다 (`profiles` 에서 id 한 행을 head 로 조회).

**200**

```json
{ "success": true, "data": { "status": "ok", "ok": true, "db": true }, "error": null }
```

**503** (DB 가 응답하지 않을 때)

```json
{
  "success": false,
  "data": { "ok": false, "db": false },
  "error": { "code": "DB_UNAVAILABLE", "message": "일시적으로 서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요." }
}
```

## GET /api/auth/check-username

아이디 사용 가능 여부를 확인합니다. (대소문자 무시)

```powershell
Invoke-RestMethod "http://localhost:3000/api/auth/check-username?username=newby_01"
```

성공 (200)

```json
{ "success": true, "data": { "available": true }, "error": null }
```

실패 (400) — 형식 오류

```json
{
  "success": false,
  "data": null,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "아이디는 영문 소문자, 숫자, 언더스코어(_) 4~20자로 입력해주세요"
  }
}
```

## POST /api/auth/signup

| 필드 | 필수 | 규칙 |
| --- | --- | --- |
| name | O | 1~50자 |
| username | O | 영문 소문자 + 숫자 + `_`, 4~20자 |
| email | O | 이메일 형식 (소문자로 저장) |
| password | O | 8~72자 |
| marketingAgreed | | boolean, 기본 false |
| job / workStyle / bossStyle | | 문자열, 100자 이하 |

```powershell
$body = @{
  name = "홍길동"; username = "newby_01"; email = "newby@example.com"
  password = "password123"; marketingAgreed = $true
  job = "developer"; workStyle = "planner"; bossStyle = "supportive"
} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/auth/signup" `
  -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($body))
```

성공 (201)

```json
{
  "success": true,
  "data": { "user": { "id": "0b6f...", "username": "newby_01", "name": "홍길동" } },
  "error": null
}
```

실패

- 400 `VALIDATION_ERROR` — 예: `"비밀번호는 8자 이상 입력해주세요"`
- 409 `USERNAME_TAKEN` — `"이미 사용 중인 아이디예요"`
- 409 `EMAIL_TAKEN` — `"이미 가입된 이메일이에요"`

```json
{
  "success": false,
  "data": null,
  "error": { "code": "USERNAME_TAKEN", "message": "이미 사용 중인 아이디예요" }
}
```

## POST /api/auth/login

```powershell
$body = @{ username = "newby_01"; password = "password123" } | ConvertTo-Json
$res = Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/auth/login" `
  -ContentType "application/json" -Body $body
$token = $res.data.accessToken
```

성공 (200)

```json
{
  "success": true,
  "data": {
    "accessToken": "eyJ...",
    "refreshToken": "...",
    "user": { "id": "0b6f...", "username": "newby_01", "name": "홍길동" }
  },
  "error": null
}
```

실패 (401) — 아이디가 없든 비밀번호가 틀리든 동일한 응답입니다.

```json
{
  "success": false,
  "data": null,
  "error": { "code": "INVALID_CREDENTIALS", "message": "아이디 또는 비밀번호가 올바르지 않아요" }
}
```

## POST /api/auth/refresh

만료된 accessToken 을 새로 발급받습니다. Supabase 는 refresh token 을 회전시키므로, 응답의 새 `refreshToken` 으로 반드시 교체해서 저장하세요.

요청 body: `{ "refreshToken": "..." }`

```powershell
# login 으로 받은 $res.data.refreshToken 사용
$body = @{ refreshToken = $res.data.refreshToken } | ConvertTo-Json
$res = Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/auth/refresh" `
  -ContentType "application/json" -Body $body
$token = $res.data.accessToken
```

성공 (200) — login 응답과 같은 모양입니다.

```json
{
  "success": true,
  "data": {
    "accessToken": "eyJ...",
    "refreshToken": "...",
    "user": { "id": "0b6f...", "username": "newby_01", "name": "홍길동" }
  },
  "error": null
}
```

실패 (400) — body 가 없거나 `refreshToken` 이 비어 있거나 문자열이 아닌 경우

```json
{
  "success": false,
  "data": null,
  "error": { "code": "VALIDATION_ERROR", "message": "refreshToken을 입력해주세요" }
}
```

실패 (401) — 만료되었거나 유효하지 않은 토큰입니다. 클라이언트는 로그인 화면으로 보내세요.

```json
{
  "success": false,
  "data": null,
  "error": { "code": "UNAUTHORIZED", "message": "세션이 만료됐어요. 다시 로그인해주세요" }
}
```

실패 (404) — 토큰은 유효하지만 프로필이 없는 경우 (`PROFILE_NOT_FOUND`)

```json
{
  "success": false,
  "data": null,
  "error": { "code": "PROFILE_NOT_FOUND", "message": "프로필을 찾을 수 없어요" }
}
```

참고: 회전 직후 약 10초간은 이전 refreshToken 도 허용될 수 있습니다 (Supabase 설정).

## GET /api/auth/me

`Authorization: Bearer <accessToken>` 헤더가 필요합니다.

```powershell
Invoke-RestMethod "http://localhost:3000/api/auth/me" `
  -Headers @{ Authorization = "Bearer $token" }
```

성공 (200)

```json
{
  "success": true,
  "data": {
    "id": "0b6f...",
    "username": "newby_01",
    "name": "홍길동",
    "nickname": null,
    "statusMessage": null,
    "avatar": null,
    "email": "newby@example.com",
    "job": "developer",
    "workStyle": "planner",
    "bossStyle": "supportive",
    "marketingAgreed": true,
    "createdAt": "2026-10-22T09:00:00.000Z"
  },
  "error": null
}
```

`avatar` 는 사용자가 고른 오리 조합(`"표정-부리-악세서리"` 위치 번호 문자열, 예: `"2-0-5"`)이고, 아직 고르지 않았으면 서버가 기본값을 채우지 않고 `null` 로 내려줍니다. 허용 형식과 수정 방법은 `PATCH /api/me` 를 보세요.

실패 (401)

```json
{
  "success": false,
  "data": null,
  "error": { "code": "UNAUTHORIZED", "message": "로그인이 필요해요" }
}
```

## PATCH /api/me

내 프로필을 부분 수정합니다. `Authorization: Bearer <accessToken>` 헤더가 필요하고, 항상 토큰의 사용자 본인 프로필만 수정됩니다.

보낸 필드만 수정되며 최소 1개는 있어야 합니다. 아래 목록에 없는 필드(`id`, `username`, `email`, `password` 등)가 하나라도 있으면 400 입니다.

| 필드 | 규칙 |
| --- | --- |
| name | 1~50자 (공백은 앞뒤 제거) |
| nickname | 앞뒤 공백 제거 후 1~20자, 줄바꿈 같은 제어문자 금지. `null` 또는 빈 문자열이면 닉네임을 지웁니다. 중복 가능. 커뮤니티에서 작성자 이름으로 보이고, 없으면 `name` 이 보입니다 |
| statusMessage | 마이페이지 상태 메시지. 앞뒤 공백 제거 후 1~30자, 줄바꿈 같은 제어문자 금지(닉네임과 같은 규칙). `null` 또는 빈 문자열이면 지웁니다. 중복 가능 |
| job / workStyle / bossStyle | 문자열 100자 이하. `null` 또는 빈 문자열이면 값을 비웁니다 |
| avatar | 오리 조합. `"표정-부리-악세서리"` 위치 번호 문자열이고 정규식 `^[0-6]-[0-6]-[0-9]$` 에 맞아야 합니다. 표정 0~6, 부리 0~6, 악세서리 0~9 (예: `"2-0-5"`, 최소 `"0-0-0"`, 최대 `"6-6-9"`). 앞뒤 공백은 제거합니다. `null` 또는 빈 문자열이면 지웁니다. 형식이 틀리거나 범위 밖이면(`"7-0-0"`, `"0-0-10"` 등) 400 |
| marketingAgreed | boolean |

```powershell
$body = @{ name = "김뉴비"; job = "developer" } | ConvertTo-Json
Invoke-RestMethod -Method Patch -Uri "http://localhost:3000/api/me" `
  -Headers @{ Authorization = "Bearer $token" } `
  -ContentType "application/json" -Body $body
```

성공 (200) — login 의 `user`(`id`, `username`, `name`)에 `nickname`, `statusMessage`, `avatar`(없으면 `null`)가 더해진 모양입니다. 수정된 전체 프로필은 `GET /api/auth/me` 로 확인하세요.

```json
{
  "success": true,
  "data": { "id": "0b6f...", "username": "newby_01", "name": "김뉴비", "nickname": "뉴비", "statusMessage": "오늘도 화이팅", "avatar": "2-0-5" },
  "error": null
}
```

실패 (400) — 빈 body, 수정할 수 없는 필드, 값 검증 실패

```json
{
  "success": false,
  "data": null,
  "error": { "code": "VALIDATION_ERROR", "message": "수정할 수 없는 항목이에요: username" }
}
```

실패 (401)

```json
{
  "success": false,
  "data": null,
  "error": { "code": "UNAUTHORIZED", "message": "로그인이 필요해요" }
}
```

실패 (404) — 토큰은 유효하지만 프로필이 없는 경우

```json
{
  "success": false,
  "data": null,
  "error": { "code": "PROFILE_NOT_FOUND", "message": "프로필을 찾을 수 없어요" }
}
```

## DELETE /api/me

회원 탈퇴입니다. `Authorization: Bearer <accessToken>` 헤더가 필요하고, 본인 확인을 위해 비밀번호를 한 번 더 받습니다. 사용자당 분당 5회로 제한됩니다.

요청 본문: `{ "password": "현재 비밀번호" }`

```powershell
$body = @{ password = "현재 비밀번호" } | ConvertTo-Json
Invoke-RestMethod -Method Delete -Uri "http://localhost:3000/api/me" `
  -Headers @{ Authorization = "Bearer $token" } `
  -ContentType "application/json" -Body $body
```

성공 (200) — `{ "success": true, "data": { "deleted": true }, "error": null }`

- 계정(auth user)을 삭제하면 프로필, 일기와 분석, 미션, 경험치, 상사 설정과 대화, 커뮤니티 글, 댓글, 반응, 도움돼요, 저장이 모두 함께 삭제됩니다. **되돌릴 수 없습니다.**
- 삭제된 뒤에는 같은 `accessToken` 으로 요청해도 401 `UNAUTHORIZED` 입니다. (토큰을 쓸 때마다 인증 서버에서 사용자를 확인합니다) 같은 이메일, 아이디로 다시 가입할 수 있습니다.
- 다른 사람의 글에 달았던 내 댓글도 삭제되고, 내 댓글이 채택되어 있던 글은 채택이 풀립니다.

실패
- 400 `VALIDATION_ERROR` — `password` 가 없거나 비어 있음
- 401 `INVALID_CREDENTIALS` — 비밀번호가 틀림 (로그인 실패와 같은 코드, 메시지). 이 경우 아무것도 삭제되지 않습니다
- 401 `UNAUTHORIZED` — 토큰이 없거나 유효하지 않음
- 429 `RATE_LIMITED` — 분당 5회 초과

## GET /api/profile/overview

마이페이지 요약입니다. `Authorization: Bearer <accessToken>` 헤더가 필요합니다. 경험치 기록이 없는 사용자는 `xp: 0`, `streak: 0`, `level: 1` 입니다.

```powershell
Invoke-RestMethod "http://localhost:3000/api/profile/overview" -Headers @{ Authorization = "Bearer $token" }
```

성공 (200)

```json
{
  "success": true,
  "data": {
    "level": 2,
    "title": "사원",
    "xp": 120,
    "currentLevelXp": 50,
    "nextLevelXp": 150,
    "progress": 70,
    "streak": 3,
    "completedMissionCount": 12,
    "acceptedAnswerCount": 2,
    "weekRecords": [
      { "date": "2026-12-14", "hasDiary": true },
      { "date": "2026-12-15", "hasDiary": false },
      { "date": "2026-12-16", "hasDiary": true },
      { "date": "2026-12-17", "hasDiary": false },
      { "date": "2026-12-18", "hasDiary": false },
      { "date": "2026-12-19", "hasDiary": false },
      { "date": "2026-12-20", "hasDiary": false }
    ]
  },
  "error": null
}
```

| 필드 | 설명 |
| --- | --- |
| level / title / xp / currentLevelXp / nextLevelXp / progress / streak | `GET /api/me/stats` 와 같은 값과 계산입니다. 최고 직급이면 `nextLevelXp` 는 `null` |
| completedMissionCount | 완료한 미션 총 개수 |
| acceptedAnswerCount | 내가 쓴 댓글 중 채택된 수 (`GET /api/community/me/summary` 의 `acceptedCount` 와 같은 값) |
| weekRecords | 이번 주(한국 시간, 월요일 시작) 월~일 7일. `hasDiary` 는 그날 일기가 있는지이고, 오늘 이후 날짜는 항상 `false` |

## GET /api/me/stats

`Authorization: Bearer <accessToken>` 헤더가 필요합니다. 경험치, 직급(레벨), 연속 기록을 돌려줍니다. 아직 경험치가 없으면 `xp: 0`, `level: 1` 입니다.

```powershell
Invoke-RestMethod "http://localhost:3000/api/me/stats" -Headers @{ Authorization = "Bearer $token" }
```

성공 (200)

```json
{
  "success": true,
  "data": {
    "xp": 120,
    "level": 2,
    "title": "사원",
    "currentLevelXp": 50,
    "nextLevelXp": 150,
    "progress": 70,
    "streak": 3,
    "lastActiveDate": "2026-11-12"
  },
  "error": null
}
```

| 필드 | 설명 |
| --- | --- |
| xp | 누적 경험치 |
| level / title | 직급. 1 신입(0), 2 사원(50), 3 주임(150), 4 대리(300), 5 과장(500), 6 차장(800), 7 부장(1200) (괄호는 시작 경험치) |
| currentLevelXp / nextLevelXp | 현재 직급 시작 경험치 / 다음 직급 경험치. 최고 직급이면 `nextLevelXp` 는 `null` |
| progress | 다음 직급까지 진행률 0~100. 최고 직급이면 100 |
| streak | 연속 기록 일수. 어제도 오늘도 활동이 없으면 0 |
| lastActiveDate | 마지막으로 활동한 날 `YYYY-MM-DD` (없으면 `null`) |

경험치는 일기 작성(그날 첫 일기 +20)과 미션 완료(미션마다 xp)로 오르고, 되돌리면 같은 만큼 내려갑니다.

실패 (401) — 토큰이 없거나 유효하지 않은 경우 (`UNAUTHORIZED`)

## GET /api/persona/questions

`Authorization: Bearer <accessToken>` 헤더가 필요합니다. 상사 성향 질문지를 돌려줍니다. 채점 정보(축, 역채점, 점수)는 포함되지 않습니다.

| 쿼리 | 설명 |
| --- | --- |
| mode | `quick`(기본, 12문항) 또는 `full`(28문항). 그 외 값은 400 |

```powershell
Invoke-RestMethod "http://localhost:3000/api/persona/questions?mode=quick" `
  -Headers @{ Authorization = "Bearer $token" }
```

성공 (200) — 리커트 문항은 `{ id, text }`(1~5 정수로 응답), 상황형 문항은 `options`가 있고 `key`(`a`~`d`)로 응답합니다.

```json
{
  "success": true,
  "data": [
    { "id": "L1", "text": "마음에 안 드는 게 있으면 그 자리에서 바로 말한다" },
    {
      "id": "S1",
      "text": "네가 낸 기획안이 별로일 때 상사 반응은?",
      "options": [
        { "key": "a", "text": "\"이건 방향이 틀렸어\"라고 바로 말한다" },
        { "key": "b", "text": "좋은 점을 먼저 말하고 고칠 점을 말한다" }
      ]
    }
  ],
  "error": null
}
```

실패 (400) — `mode` 가 `quick`/`full` 이 아닌 경우 (`VALIDATION_ERROR`)

## POST /api/supervisors

상사를 등록합니다. 사용자의 첫 상사는 자동으로 기본 상사(`isDefault: true`)가 됩니다. `Authorization: Bearer <accessToken>` 헤더가 필요합니다.

| 필드 | 필수 | 규칙 |
| --- | --- | --- |
| nickname | O | 1~20자 |
| answers | O | 문항 id → 값. 리커트 1~5 정수, 상황형 `a`~`d`. `mode` 의 필수 문항이 모두 있어야 합니다 |
| mode | | `quick`(기본) / `full` |
| channel | | `messenger`(기본) / `face` / `email` |
| position | | 50자 이하 |
| catchphrases | | 문자열 배열, 3개 이하, 각 30자 이하 |
| angerSignals / happySignals / dislikes / valuesText | | 각 300자 이하 |
| examples | | `{ said, meant }` 배열, 3개 이하, 각 200자 이하 |

이 목록에 없는 필드(`id`, `user_id`, `scores` 등)가 있으면 400 입니다.

```powershell
$body = @{
  nickname = "김팀장"; position = "팀장"; channel = "messenger"; mode = "quick"
  answers = @{ L1 = 5; L2 = 1; L5 = 5; L6 = 1; L9 = 5; L10 = 1; L13 = 1; L14 = 5; S1 = "a"; S2 = "a"; S3 = "a"; S4 = "a" }
  catchphrases = @("그래서 결론이 뭐야?")
  examples = @(@{ said = "한번 검토해보자"; meant = "고치라는 뜻" })
} | ConvertTo-Json -Depth 5
Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/supervisors" `
  -Headers @{ Authorization = "Bearer $token" } -ContentType "application/json" -Body $body
```

성공 (201) — 상사 상세 (아래 `GET /api/supervisors/:id` 와 같은 모양)

실패 (400) — 누락된 문항이 있으면 문항 id 를 메시지에 모두 알려줍니다.

```json
{
  "success": false,
  "data": null,
  "error": { "code": "VALIDATION_ERROR", "message": "응답하지 않은 문항이 있어요: L1, S4" }
}
```

## GET /api/supervisors/:id

`Authorization: Bearer <accessToken>` 헤더가 필요합니다. 내 상사만 조회됩니다.

성공 (200)

```json
{
  "success": true,
  "data": {
    "id": "5b1c...",
    "nickname": "김팀장",
    "position": "팀장",
    "channel": "messenger",
    "mode": "quick",
    "code": "DCRT",
    "typeName": "레이더형 팀장",
    "typeKey": "DC",
    "traits": ["고칠 점은 그 자리에서 바로 말해요", "일을 맡긴 뒤에도 중간중간 확인해요", "보고는 결론부터 듣고 싶어 해요"],
    "scores": {
      "directness": { "score": 80, "letter": "D", "strength": "strong", "consistency": 0.95 },
      "control": { "score": 90, "letter": "C", "strength": "strong", "consistency": 0.95 },
      "reporting": { "score": 90, "letter": "R", "strength": "strong", "consistency": 0.95 },
      "warmth": { "score": 90, "letter": "T", "strength": "strong", "consistency": 0.95 },
      "speed": null,
      "stability": null
    },
    "needsCheck": [],
    "topRules": ["말을 돌리지 않는다. ...", "진행 상황을 수시로 알고 싶어한다. ...", "결론부터 말해야 한다. ..."],
    "catchphrases": ["그래서 결론이 뭐야?"],
    "angerSignals": null,
    "happySignals": null,
    "dislikes": null,
    "valuesText": null,
    "examples": [{ "said": "한번 검토해보자", "meant": "고치라는 뜻" }],
    "learnedNotes": [],
    "recentAdjustments": [{ "axis": "directness", "dir": -1, "createdAt": "2026-10-24T10:00:00.000Z" }],
    "isDefault": true,
    "createdAt": "2026-10-24T09:00:00.000Z",
    "updatedAt": "2026-10-24T09:00:00.000Z"
  },
  "error": null
}
```

- `scores` 는 보정값(`score_adjust`)이 있으면 적용한 값입니다. 측정되지 않은 축(빠른 모드의 `speed`, `stability`)은 `null` 입니다.
- `needsCheck` 는 응답이 엇갈려(`consistency < 0.5`) 확인이 필요한 축 이름 배열입니다.
- `recentAdjustments` 는 피드백(`POST /api/messages/:id/feedback`)으로 점수가 보정된(`applied`) 피드백 중 최근 3개의 `{ axis, dir, createdAt }` 입니다. `dir` 은 점수가 이동한 방향(`1` 또는 `-1`)이고, 없으면 빈 배열입니다. 결과 카드에 "최근 피드백으로 조금 더 돌려말형으로 바뀌었어요" 같은 안내를 보여줄 때 쓰세요.
- `typeKey` 는 `code` 의 앞 두 글자(예: `DC`)로, `typeName` 표의 키와 같은 값입니다. 앞 두 글자 중 `?` 가 있으면 `null` 입니다. 캐릭터 이미지처럼 유형별 에셋을 고를 때 `typeName` 대신 쓰세요.
- `traits` 는 결과 화면의 "이런 성향이에요"에 보여줄 사용자용 짧은 문장입니다. 저장하지 않고 응답에서 계산하므로 이미 만든 상사에게도 나갑니다. 피드백 보정이 반영된 최종 `code` 의 앞 세 글자로 정해지고, 4번째 글자(warmth)는 쓰지 않습니다. `?` 나 알 수 없는 글자가 있으면 그 줄은 빠지므로 3개 미만일 수 있습니다. AI 프롬프트에는 쓰이지 않습니다(`topRules` 와 별개).

  | 글자 | 문장 |
  | --- | --- |
  | 1번째 D | 고칠 점은 그 자리에서 바로 말해요 |
  | 1번째 I | 고칠 점은 돌려서 은근히 말해요 |
  | 2번째 C | 일을 맡긴 뒤에도 중간중간 확인해요 |
  | 2번째 A | 일을 맡기면 끝까지 믿고 기다려요 |
  | 3번째 R | 보고는 결론부터 듣고 싶어 해요 |
  | 3번째 P | 보고는 과정부터 차근차근 듣고 싶어 해요 |

- `topRules` 는 뚜렷한 축(`strong`)의 행동 규칙을 우선 최대 3개, 부족하면 약한 축(`mild`)으로 채웁니다. 조합 규칙은 제외됩니다.

실패 (404) — 없는 id, 남의 상사, 잘못된 id 형식은 모두 같은 응답입니다.

```json
{
  "success": false,
  "data": null,
  "error": { "code": "SUPERVISOR_NOT_FOUND", "message": "상사 정보를 찾을 수 없어요" }
}
```

## GET /api/supervisors

`Authorization: Bearer <accessToken>` 헤더가 필요합니다. 내 상사 목록을 최신순으로 돌려줍니다.

성공 (200)

```json
{
  "success": true,
  "data": [
    {
      "id": "5b1c...",
      "nickname": "김팀장",
      "position": "팀장",
      "channel": "messenger",
      "code": "DCRT",
      "typeName": "레이더형 팀장",
      "typeKey": "DC",
      "isDefault": true,
      "createdAt": "2026-10-24T09:00:00.000Z"
    }
  ],
  "error": null
}
```

- 목록에는 `typeKey` 만 있고 `traits` 는 없습니다. `traits` 는 상세 응답에서만 받으세요.

## PATCH /api/supervisors/:id

내 상사를 부분 수정합니다. `Authorization: Bearer <accessToken>` 헤더가 필요하고, 보낸 필드만 수정됩니다.

| 필드 | 규칙 |
| --- | --- |
| nickname / position / channel | `POST` 와 같음. `position` 은 `null` 로 비울 수 있음 |
| catchphrases / angerSignals / happySignals / dislikes / valuesText / examples | `POST` 와 같음. `null`/빈 문자열/빈 배열로 비울 수 있음 |
| answers | 기존 `answers` 에 문항 id 단위로 병합. 병합 결과를 검증한 뒤 다시 채점합니다 |
| mode | `quick` → `full` 승격만 가능. `full` → `quick` 은 400 |

- `answers` 나 `mode` 가 바뀌면 `scores`, `code` 를 다시 계산합니다. 보정값(`score_adjust`)은 유지됩니다.
- `quick` → `full` 로 올릴 때는 빠진 문항(`L3` 등)의 응답을 `answers` 에 같이 보내야 합니다.
- 허용 목록 밖 필드(`id`, `user_id` 등)와 빈 body 는 400 입니다.

```powershell
$body = @{ nickname = "박팀장"; angerSignals = "말수가 줄어든다" } | ConvertTo-Json
Invoke-RestMethod -Method Patch -Uri "http://localhost:3000/api/supervisors/$id" `
  -Headers @{ Authorization = "Bearer $token" } -ContentType "application/json" -Body $body
```

성공 (200) — 수정된 상사 상세 (`GET /api/supervisors/:id` 와 같은 모양)

실패 (400)

```json
{
  "success": false,
  "data": null,
  "error": { "code": "VALIDATION_ERROR", "message": "정밀 모드에서 빠른 모드로 되돌릴 수 없어요" }
}
```

실패 (401) — 위 모든 엔드포인트에서 토큰이 없거나 유효하지 않은 경우

```json
{
  "success": false,
  "data": null,
  "error": { "code": "UNAUTHORIZED", "message": "로그인이 필요해요" }
}
```

실패 (404) — `SUPERVISOR_NOT_FOUND` (위와 같은 응답)


## DELETE /api/supervisors/:id

내 상사를 삭제합니다. `Authorization: Bearer <accessToken>` 헤더가 필요하고, 분당 20회까지 호출할 수 있습니다(넘으면 429).

```powershell
Invoke-RestMethod -Method Delete -Uri "http://localhost:3000/api/supervisors/$id" `
  -Headers @{ Authorization = "Bearer $token" }
```

성공 (200)

```json
{ "success": true, "data": { "id": "5b1c..." }, "error": null }
```

- 삭제한 상사가 기본 상사(`isDefault: true`)였고 다른 상사가 남아 있으면, 남은 상사 중 가장 최근에 만든 상사가 새 기본 상사가 됩니다. 남은 상사가 없으면 기본 상사 없이 끝납니다. 기본이 아닌 상사를 지울 때는 기본 상사가 바뀌지 않습니다.
- 새 기본 상사는 삭제 뒤에 올립니다. 드물게 승격이 실패하면 삭제는 그대로 완료되고 기본 상사가 없는 상태로 남을 수 있습니다. `GET /api/supervisors` 의 `isDefault` 로 확인하세요.
- 이 상사로 만든 AI 상담 세션과 메시지는 지워지지 않고 유지됩니다. 세션의 `supervisorId` 만 `null` 이 됩니다.
- 이 상사에 대한 피드백(`persona_feedback`)과 학습 메모는 상사와 함께 삭제됩니다.

실패 (404) — 없는 id, 남의 상사, 이미 삭제된 id, 잘못된 id 형식은 모두 같은 응답입니다. (`GET`, `PATCH` 와 동일)

```json
{
  "success": false,
  "data": null,
  "error": { "code": "SUPERVISOR_NOT_FOUND", "message": "상사 정보를 찾을 수 없어요" }
}
```

## POST /api/sessions

내 상사와의 AI 상담 세션을 만들고, AI 첫 인사 메시지를 함께 돌려줍니다. `Authorization: Bearer <accessToken>` 헤더가 필요합니다.

요청 body: `{ "supervisorId": "5b1c..." }`

```powershell
$body = @{ supervisorId = $supervisorId } | ConvertTo-Json
$res = Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/sessions" `
  -Headers @{ Authorization = "Bearer $token" } -ContentType "application/json" -Body $body
$sessionId = $res.data.session.id
```

성공 (201)

```json
{
  "success": true,
  "data": {
    "session": { "id": "9fba...", "supervisorId": "5b1c...", "title": "김팀장 상담", "createdAt": "2026-10-24T09:00:00.000Z" },
    "messages": [
      {
        "id": "3ccd...",
        "role": "ai",
        "text": "김팀장이랑 무슨 일 있었어? 상사가 한 말 그대로 적어주면 더 정확해!",
        "payload": null,
        "createdAt": "2026-10-24T09:00:00.000Z"
      }
    ]
  },
  "error": null
}
```

실패 (400) — `supervisorId` 가 없거나 문자열이 아닌 경우 (`VALIDATION_ERROR`)

실패 (404) — 내 상사가 아니거나 없는 상사, 잘못된 id 형식 (`SUPERVISOR_NOT_FOUND`)

## POST /api/sessions/:id/messages

상황을 입력하면 상사 프로필(성향 규칙, 사용자가 알려준 정보, 학습 메모)과 최근 대화 10개를 바탕으로 AI 가 답합니다. `Authorization: Bearer <accessToken>` 헤더가 필요하고, 사용자당 분당 10회로 제한됩니다.

요청 body: `{ "text": "보고서 냈더니 상사가 '음, 한번 더 검토해보자'라고 했어" }` — 앞뒤 공백을 제거한 뒤 1~1000자

성공 (200) — `aiMessage.text` 는 `intent` 와 `recommended_action` 을 한 줄씩 이은 요약이고, 전체 답변은 `aiMessage.payload` 에 있습니다.

```json
{
  "success": true,
  "data": {
    "userMessage": { "id": "a1...", "role": "user", "text": "보고서 냈더니 ...", "payload": null, "createdAt": "2026-10-24T09:01:00.000Z" },
    "aiMessage": {
      "id": "b2...",
      "role": "ai",
      "text": "실제로 다시 검토해보라는 뜻이야.\n지적받은 부분을 수정해서 다시 보고해.",
      "payload": {
        "intent": "실제로 다시 검토해보라는 뜻이야.",
        "confidence": "high",
        "persona_basis": ["D 직설형: 표현을 그대로 받아들여도 됨"],
        "recommended_action": "지적받은 부분을 수정해서 다시 보고해.",
        "suggested_message": "넵, 수정해서 다시 드리겠습니다!",
        "avoid": "변명을 길게 늘어놓기",
        "follow_up_question": null,
        "safety_flag": false
      },
      "createdAt": "2026-10-24T09:01:08.000Z"
    }
  },
  "error": null
}
```

| payload 필드 | 설명 |
| --- | --- |
| intent | 상사의 말이나 상황에 담긴 의도 해석 |
| confidence | `high` / `medium` / `low` |
| persona_basis | 해석에 사용한 성향/정보 (문자열 배열, 1개 이상) |
| recommended_action | 지금 하면 좋은 행동 |
| suggested_message | 주 소통 채널에 맞춰 그대로 보낼 수 있는 문장 |
| avoid | 피해야 할 행동이나 표현 (문자열) |
| follow_up_question | 정확도를 높이기 위한 되묻기 질문. 없으면 `null` |
| safety_flag | 직장 내 괴롭힘 등 안전 이슈가 의심되면 `true` |

실패

| status | code | 설명 |
| --- | --- | --- |
| 400 | VALIDATION_ERROR | `text` 가 비어 있거나 1000자 초과 |
| 404 | SESSION_NOT_FOUND | 내 세션이 아니거나 없는 세션, 잘못된 id 형식 |
| 404 | SUPERVISOR_NOT_FOUND | 세션에 연결된 상사가 없거나 삭제됨 |
| 429 | RATE_LIMITED | 분당 10회 초과 |
| 500 | AI_NOT_CONFIGURED | 서버에 OpenAI 키가 설정되지 않음 (`OPENAI_REASONING_EFFORT` 값이 올바르지 않을 때도) |
| 502 | AI_UNAVAILABLE | OpenAI 호출 실패 또는 30초 초과 |
| 502 | AI_RESPONSE_INVALID | AI 응답이 형식에 맞지 않아 1회 재시도했지만 실패, 또는 모델이 답변을 거절(refusal)함 (거절은 재시도하지 않음) |

`AI_UNAVAILABLE`, `AI_RESPONSE_INVALID` 일 때도 사용자의 메시지는 저장된 상태로 남습니다. 같은 문장을 다시 보내면 사용자 메시지가 중복 저장됩니다.

## GET /api/sessions

`Authorization: Bearer <accessToken>` 헤더가 필요합니다. 내 상담 세션 목록을 최신순(`createdAt` 내림차순)으로 돌려줍니다. 클라이언트가 상사별 최근 대화를 복원할 때 씁니다. 메시지는 포함되지 않으니, 대화 내용은 `GET /api/sessions/:id` 로 가져옵니다. 호출 횟수 제한은 없습니다.

| 쿼리 | 필수 | 규칙 |
| --- | --- | --- |
| supervisorId | | 상사 id(uuid). 있으면 그 상사의 세션만 돌려줍니다 |
| limit | | 1~50 정수. 기본 20 |

```powershell
Invoke-RestMethod -Uri "http://localhost:3000/api/sessions?supervisorId=$supervisorId&limit=5" `
  -Headers @{ Authorization = "Bearer $token" }
```

성공 (200)

```json
{
  "success": true,
  "data": {
    "sessions": [
      { "id": "9fba...", "supervisorId": "5b1c...", "title": "김팀장 상담", "createdAt": "2026-10-24T09:00:00.000Z" },
      { "id": "1e07...", "supervisorId": "5b1c...", "title": "김팀장 상담", "createdAt": "2026-10-20T01:30:00.000Z" }
    ]
  },
  "error": null
}
```

- 세션이 없으면 `sessions` 는 빈 배열입니다.
- `supervisorId` 가 내 상사가 아니거나 없는 상사여도 404 가 아니라 빈 배열로 답합니다. (상사 존재 여부를 알려주지 않습니다)
- 다른 사용자의 세션은 나오지 않습니다.

실패 (400) — `supervisorId` 가 uuid 형식이 아니거나 `limit` 이 1~50 정수가 아님 (`VALIDATION_ERROR`)

실패 (401) — 토큰이 없거나 유효하지 않음 (`UNAUTHORIZED`)

## GET /api/sessions/:id

`Authorization: Bearer <accessToken>` 헤더가 필요합니다. 내 세션의 정보와 메시지를 시간순으로 돌려줍니다.

성공 (200)

```json
{
  "success": true,
  "data": {
    "session": { "id": "9fba...", "supervisorId": "5b1c...", "title": "김팀장 상담", "createdAt": "2026-10-24T09:00:00.000Z" },
    "messages": [
      { "id": "3ccd...", "role": "ai", "text": "김팀장이랑 무슨 일 있었어? ...", "payload": null, "createdAt": "..." },
      { "id": "a1...", "role": "user", "text": "보고서 냈더니 ...", "payload": null, "createdAt": "..." },
      { "id": "b2...", "role": "ai", "text": "실제로 다시 검토해보라는 뜻이야.\n...", "payload": { "intent": "..." }, "createdAt": "..." }
    ]
  },
  "error": null
}
```

실패 (404) — 내 세션이 아니거나 없는 세션, 잘못된 id 형식 (`SESSION_NOT_FOUND`)

실패 (401) — 위 모든 엔드포인트에서 토큰이 없거나 유효하지 않은 경우 (`UNAUTHORIZED`)

## POST /api/messages/:id/feedback

AI 답변 카드의 👍/👎 피드백을 남깁니다. `:id` 는 AI 답변 메시지(`aiMessage.id`)입니다. `Authorization: Bearer <accessToken>` 헤더가 필요하고, 사용자당 분당 10회로 제한됩니다.

| 필드 | 필수 | 규칙 |
| --- | --- | --- |
| helpful | O | boolean. 👍 `true`, 👎 `false` |
| actualReaction | | 실제 상사 반응. 앞뒤 공백을 제거한 뒤 500자 이하. `helpful: true` 이면 무시됩니다 |

```powershell
$body = @{ helpful = $false; actualReaction = "그냥 말 그대로 한 번 같이 보자는 뜻이었어" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/messages/$messageId/feedback" `
  -Headers @{ Authorization = "Bearer $token" } -ContentType "application/json" -Body $body
```

처리

- 메시지당 피드백은 1번만 남길 수 있습니다.
- 👍: 저장만 합니다.
- 👎 + `actualReaction`: AI 가 이 상사에 대해 새로 알게 된 사실(`newNote`)과 AI 해석이 틀린 성향 축(`axisHint`)을 뽑습니다.
  - `newNote` 는 상사의 학습 메모(`learnedNotes`)에 추가됩니다. 최대 10개이고, 넘으면 가장 오래된 5개를 1~2문장으로 합칩니다. 합치기가 실패하면 가장 오래된 것부터 버립니다.
  - 같은 축, 같은 방향(`dir`)의 `axisHint` 가 2번 쌓이면 그 축의 점수가 `dir × 10` 만큼 보정되고(최종 점수는 -100~100 범위), 그 2개 피드백은 반영됨(`applied`)으로 바뀝니다. 이때 응답의 `scoreAdjusted` 에 값이 들어옵니다.
- AI 호출이 실패하거나 응답이 올바르지 않아도 피드백은 저장되고 200 으로 응답합니다. 이때 `newNote`, `axisHint`, `scoreAdjusted` 는 `null` 입니다.
- 빠른 모드로 만든 상사의 `speed`, `stability` 처럼 측정되지 않은 축은 보정되지 않습니다.

성공 (200)

```json
{
  "success": true,
  "data": {
    "id": "7d3e...",
    "helpful": false,
    "newNote": "이 상사는 '검토해보자'를 정말 같이 보자는 뜻으로 쓴다",
    "axisHint": { "axis": "directness", "dir": 1 },
    "scoreAdjusted": null
  },
  "error": null
}
```

| 필드 | 설명 |
| --- | --- |
| id | 피드백 id |
| helpful | 보낸 값 |
| newNote | 학습 메모에 추가된 문장. 없으면 `null` |
| axisHint | AI 가 알려준 `{ axis, dir }`. `axis` 는 `directness`/`control`/`reporting`/`warmth`/`speed`/`stability`, `dir` 은 `1` 또는 `-1`(점수가 이동해야 하는 방향). 없으면 `null` |
| scoreAdjusted | 이번 피드백으로 점수가 보정되었으면 `{ axis, dir }`, 아니면 `null` |

실패

| status | code | 설명 |
| --- | --- | --- |
| 400 | VALIDATION_ERROR | `helpful` 이 boolean 이 아님, `actualReaction` 이 문자열이 아니거나 500자 초과 |
| 401 | UNAUTHORIZED | 토큰이 없거나 유효하지 않음 |
| 404 | MESSAGE_NOT_FOUND | 내 세션의 AI 답변 메시지가 아님 (없는 id, 남의 메시지, 사용자 메시지, 첫 인사 메시지, 잘못된 id 형식) |
| 404 | SUPERVISOR_NOT_FOUND | 세션에 연결된 상사가 없거나 삭제됨 |
| 409 | FEEDBACK_ALREADY_EXISTS | 이 메시지에는 이미 피드백이 있음 |
| 429 | RATE_LIMITED | 분당 10회 초과 |

## 커뮤니티 (community)

모든 커뮤니티 API 는 `Authorization: Bearer <accessToken>` 헤더가 필요합니다. 경로는 `/api/community` 로 시작합니다.

**작성자(`author`)**: 모든 응답에서 `{ "nickname": "...", "level": 3 }` 두 값만 내려갑니다. `nickname` 은 닉네임이 있으면 닉네임, 없으면 이름입니다. `level` 은 경험치로 계산한 직급 번호(1 신입 ~ 7 부장)이고, 경험치 기록이 없으면 1 입니다. 아이디(`username`), 이메일, 경험치 숫자는 내려가지 않습니다.

**카테고리**: `work`(일), `company_life`(회사생활), `free`(자유)

**허용 이모지**: 👍 😆 😢 😭 🔥 👏 (임시. 바뀌면 이 목록과 서버 상수만 바뀝니다). 목록 밖의 값은 400 입니다.

**공통 실패**: 401 `UNAUTHORIZED`, 400 `VALIDATION_ERROR`, 429 `RATE_LIMITED`(글 작성·수정 분당 10회, 댓글 작성 분당 20회, 반응 분당 60회, 도움돼요와 저장 분당 60회, 채택 분당 20회. 삭제와 채택 해제에는 제한이 없습니다). 형식이 잘못된 id 는 없는 글/댓글과 같이 404 입니다.

### GET /api/community/posts

| 쿼리 | 설명 |
| --- | --- |
| category | `work` / `company_life` / `free`. 생략하면 전체 |
| sort | `latest`(기본) 또는 `popular` |
| limit | 1~50, 기본 20 (`latest` 에서만 쓰입니다) |
| cursor | 이전 응답의 `nextCursor` 를 그대로 보냅니다 (`latest` 에서만). 서버가 만든 불투명 문자열이니 해석하지 마세요. 잘못된 값은 400 |

- **latest**: 최신순(`createdAt` 내림차순). 다음 페이지가 있으면 `nextCursor` 가 문자열이고, 마지막 페이지면 `null` 입니다.
- **popular**: 최근 14일 글만, 점수(반응 수 + 댓글 수 × 2) 높은 순(같으면 최신순), 최대 30개. `limit` 과 유효한 `cursor` 는 무시되고 `nextCursor` 는 항상 `null` 입니다. 다만 형식이 틀린 `cursor` 는 `latest` 와 똑같이 400 `VALIDATION_ERROR` 입니다.

```powershell
Invoke-RestMethod -Uri "http://localhost:3000/api/community/posts?sort=latest&limit=20" `
  -Headers @{ Authorization = "Bearer $token" }
```

성공 (200) — 본문(`content`)은 내려가지 않습니다.

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "6f2a...", "category": "work", "title": "첫 회의 후기", "createdAt": "2026-12-13T02:08:41.663289+00:00",
        "author": { "nickname": "뉴비", "level": 2 },
        "commentCount": 3,
        "reactionPreview": { "emojis": ["👍", "🔥"], "reactorCount": 5, "lastReactor": "하나" },
        "isMine": false,
        "hasAccepted": true
      }
    ],
    "nextCursor": "WyIyMDI2LTEyLTEz..."
  },
  "error": null
}
```

`hasAccepted` 는 채택된 댓글이 있는 글인지입니다. `reactionPreview.emojis` 는 가장 많이 달린 상위 3개, `reactorCount` 는 반응한 서로 다른 사용자 수, `lastReactor` 는 가장 최근에 반응한 사람의 표시 이름(없으면 `null`)입니다.

### GET /api/community/posts/:id

성공 (200)

```json
{
  "id": "6f2a...", "category": "work", "title": "첫 회의 후기", "content": "본문", 
  "createdAt": "2026-12-13T02:08:41.663289+00:00", "updatedAt": "2026-12-13T02:08:41.663289+00:00",
  "author": { "nickname": "뉴비", "level": 2 },
  "commentCount": 3,
  "reactions": [ { "emoji": "👍", "count": 2, "mine": true }, { "emoji": "🔥", "count": 1, "mine": false } ],
  "isMine": false,
  "acceptedCommentId": "c1...",
  "bookmarked": false
}
```

`reactions` 는 `count` 많은 순이고 `mine` 은 내가 단 이모지인지입니다. `acceptedCommentId` 는 채택된 댓글 id(없으면 `null`), `bookmarked` 는 내가 저장한 글인지입니다. (글 작성·수정 응답도 같은 모양입니다) 실패 (404) `POST_NOT_FOUND`

### POST /api/community/posts

| 필드 | 필수 | 규칙 |
| --- | --- | --- |
| category | O | `work` / `company_life` / `free` |
| title | O | 앞뒤 공백 제거 후 1~60자 |
| content | O | 앞뒤 공백 제거 후 1~3000자 |

성공 (201) — 위 상세와 같은 모양. 실패 (400) `VALIDATION_ERROR`

### PATCH /api/community/posts/:id

본인 글만, 보낸 필드(`category`, `title`, `content`)만 수정되고 최소 1개는 있어야 합니다. 성공 (200) — 상세와 같은 모양. 남의 글은 존재를 숨기기 위해 없는 글과 똑같이 404 `POST_NOT_FOUND` 입니다.

### DELETE /api/community/posts/:id

본인 글만. 성공 (200) — `{ "id": "..." }`. 글에 달린 댓글, 답글, 반응도 함께 삭제됩니다. 남의 글은 404 `POST_NOT_FOUND`

### POST /api/community/posts/:id/reactions

요청 `{ "emoji": "👍" }`. **토글**입니다. 내가 이미 단 이모지면 제거하고, 아니면 추가합니다. 한 사람이 같은 글에 여러 이모지를 달 수 있고, 같은 이모지는 한 번만 가능합니다.

성공 (200) — 갱신된 `reactions` 배열(상세와 같은 모양, `count` 많은 순). 실패 (400) 허용 목록 밖의 이모지, (404) `POST_NOT_FOUND`

### GET /api/community/posts/:id/comments

최상위 댓글을 오래된 순으로, 각 댓글의 `replies`(답글)도 오래된 순으로 돌려줍니다. 한 번에 최대 200개(답글 포함)입니다.

```json
[
  {
    "id": "c1...", "parentId": null, "content": "좋은 글이에요", "createdAt": "2026-12-13T03:00:00.000000+00:00",
    "author": { "nickname": "하나", "level": 3 }, "isMine": false,
    "helpfulCount": 2, "helpfulMine": true, "isAccepted": true,
    "replyCount": 1,
    "replies": [
      { "id": "r1...", "parentId": "c1...", "content": "감사해요", "createdAt": "2026-12-13T03:05:00.000000+00:00", "author": { "nickname": "뉴비", "level": 2 }, "isMine": true, "helpfulCount": 0, "helpfulMine": false }
    ]
  }
]
```

`replyCount`, `replies`, `isAccepted` 는 최상위 댓글에만 있습니다. `helpfulCount` 는 도움돼요 수, `helpfulMine` 은 내가 눌렀는지입니다. **채택된 댓글은 목록 맨 앞**에 오고, 나머지는 오래된 순 그대로입니다. 실패 (404) `POST_NOT_FOUND`

### POST /api/community/posts/:id/comments

| 필드 | 필수 | 규칙 |
| --- | --- | --- |
| content | O | 앞뒤 공백 제거 후 1~1000자 |
| parentId | | 답글이면 부모 댓글 id. **답글은 1단계만** 가능합니다 |

성공 (201) — 댓글 하나(위 목록의 댓글 항목과 같은 모양. 최상위 댓글은 `replyCount: 0`, `replies: []`, `isAccepted: false` 가 붙고, 모든 댓글에 `helpfulCount: 0`, `helpfulMine: false` 가 있고 답글에는 없음). 실패 (400) `VALIDATION_ERROR` — 부모 댓글이 없거나 다른 글의 댓글이거나, 부모가 이미 답글임(답글에 답글), (404) `POST_NOT_FOUND`

### DELETE /api/community/comments/:id

본인 댓글만. 성공 (200) — `{ "id": "..." }`. **답글이 달린 댓글을 지우면 그 답글도 함께 삭제됩니다.** 남의 댓글은 404 `COMMENT_NOT_FOUND`

### POST /api/community/comments/:id/helpful

**토글**입니다. 이미 눌렀으면 취소하고, 아니면 도움돼요를 누릅니다. 요청 본문은 없습니다.

성공 (200) `{ "helpfulCount": 3, "mine": true }`. 실패 (400) `VALIDATION_ERROR` — 내 댓글, (404) `COMMENT_NOT_FOUND`

### POST /api/community/posts/:id/accept

글쓴이가 도움이 된 댓글을 채택합니다. 요청 `{ "commentId": "c1..." }`. 이미 채택된 댓글이 있으면 새 댓글로 **교체**됩니다.

성공 (200) `{ "acceptedCommentId": "c1..." }`. 실패 (404) `POST_NOT_FOUND` — 글이 없거나 내 글이 아님, (400) `VALIDATION_ERROR` — `commentId` 가 uuid 가 아님, 그 글의 댓글이 아님, 답글임(최상위 댓글만 가능), 글쓴이 본인의 댓글임

### DELETE /api/community/posts/:id/accept

채택을 해제합니다. 글쓴이만. 성공 (200) `{ "acceptedCommentId": null }`. 남의 글이나 없는 글은 404 `POST_NOT_FOUND`

채택된 댓글이 삭제되면 채택은 자동으로 풀립니다(`acceptedCommentId` 가 `null`).

### POST /api/community/posts/:id/bookmark

글 저장을 **토글**합니다. 요청 본문은 없습니다. 성공 (200) `{ "bookmarked": true }`. 없는 글은 404 `POST_NOT_FOUND`

### 내 활동 (`/api/community/me/*`)

세 목록은 쿼리 `limit`(1~50, 기본 20)과 `cursor`(이전 응답의 `nextCursor` 그대로)를 받고, 응답은 `{ "items": [...], "nextCursor": "..." | null }` 입니다. 잘못된 `limit`, `cursor` 는 400 `VALIDATION_ERROR`.

| 경로 | 설명 |
| --- | --- |
| GET /me/saved | 내가 저장한 글. 저장한 시각 내림차순. item 은 글 목록 item 과 같은 모양에 `savedAt`(저장한 시각)이 더해집니다. 삭제된 글은 목록에서 사라집니다 |
| GET /me/posts | 내가 쓴 글. 최신순. item 은 글 목록 item 과 같은 모양 |
| GET /me/comments | 내가 쓴 댓글(답글 포함). 최신순 |
| GET /me/summary | 내 활동 숫자 |

`/me/comments` 의 item

```json
{ "id": "c1...", "content": "좋은 글이에요", "createdAt": "2026-12-13T03:00:00.000000+00:00", "parentId": null,
  "post": { "id": "6f2a...", "title": "첫 회의 후기", "category": "work" }, "helpfulCount": 2 }
```

`/me/summary` 성공 (200) — `acceptedCount` 는 내가 쓴 댓글 중 채택된 수입니다.

```json
{ "postCount": 4, "commentCount": 12, "acceptedCount": 2, "savedCount": 5 }
```

## 일기 (diaries)

모든 일기 API 는 `Authorization: Bearer <accessToken>` 헤더가 필요하고, 항상 토큰의 사용자 본인 일기만 다룹니다. 남의 일기나 없는 일기, 잘못된 id 형식은 모두 404 `DIARY_NOT_FOUND` 입니다. 날짜는 `YYYY-MM-DD` 입니다.

일기 객체

```json
{
  "id": "6f2a...",
  "date": "2026-11-12",
  "title": "첫 회의 발언",
  "content": "오늘은 처음으로 회의에서 의견을 말했다. 긴장했지만 끝나고 나니 뿌듯했다.",
  "mood": "뿌듯",
  "source": "manual",
  "messageId": null,
  "createdAt": "2026-11-12T00:00:00.000Z",
  "updatedAt": "2026-11-12T00:00:00.000Z",
  "analysis": null
}
```

`title` 은 제목이고 없으면 `null` 입니다. (예전에 쓴 일기는 모두 `null`)

`analysis` 는 AI 분석 결과이고, 아직 분석하지 않았거나 `content`/`mood` 가 수정돼 비워졌으면 `null` 입니다. 모양은 아래 `POST /api/diaries/:id/analyze` 를 보세요. 분석을 저장하면 `updatedAt` 도 함께 갱신됩니다.

### POST /api/diaries

| 필드 | 필수 | 규칙 |
| --- | --- | --- |
| title | | 앞뒤 공백 제거 후 1~50자. 빈 문자열이나 `null` 이면 제목 없음(`null`). 50자를 넘으면 400 |
| content | O | 앞뒤 공백 제거 후 1~2000자 |
| date | | `YYYY-MM-DD`. 없으면 한국 시간 기준 오늘 |
| mood | | 20자 이하 문자열. 빈 문자열이면 `null` |
| source | | `manual`(기본) 또는 `ai_message` |
| messageId | source 가 `ai_message` 일 때 O | AI 답변 메시지 id (uuid) |

```powershell
$body = @{ content = "오늘은 처음으로 회의에서 의견을 말했다. 긴장했지만 끝나고 나니 뿌듯했다."; mood = "뿌듯" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/diaries" `
  -Headers @{ Authorization = "Bearer $token" } -ContentType "application/json; charset=utf-8" `
  -Body ([Text.Encoding]::UTF8.GetBytes($body))
```

성공 (201) — 일기 객체에 `reward` 가 더해집니다. 경험치 +20 을 받았으면 지급 결과(`{ stats, gainedXp, leveledUp }`, `stats` 는 `GET /api/me/stats` 와 같은 모양)이고, 아니면 `null` 입니다.

- 경험치는 **날짜가 한국 시간 기준 오늘이고, 그날 아직 경험치를 받은 일기가 없을 때만** 지급됩니다.
- **과거나 미래 날짜로 쓴 일기는 저장만 되고 `reward` 는 항상 `null`** 입니다. 경험치와 연속 기록도 오르지 않습니다.
- 오늘 날짜여도 그날 이미 받았으면 `reward` 는 `null` 입니다.
- 일기 저장과 경험치 반영은 한 번에 처리되어, 일기만 저장되고 경험치가 빠지는 일이 없습니다.

실패 (400) — 값 검증 실패 (`VALIDATION_ERROR`)

### GET /api/diaries

| 쿼리 | 설명 |
| --- | --- |
| from / to | 날짜 범위 (포함). `from` 이 `to` 보다 이후면 400 |
| limit | 1~100, 기본 30 |

성공 (200) — 일기 객체 배열. 날짜 내림차순이고, 같은 날은 최근에 쓴 것이 먼저입니다.

### GET /api/diaries/calendar

월 캘린더용 요약입니다. 일기가 있는 날짜와 그날의 일기 개수만 돌려주고, `content` 와 `analysis` 는 포함하지 않습니다.

| 쿼리 | 필수 | 설명 |
| --- | --- | --- |
| from | O | 시작 날짜 `YYYY-MM-DD` (포함) |
| to | O | 끝 날짜 `YYYY-MM-DD` (포함). 양 끝을 포함해 최대 62일 |

```powershell
Invoke-RestMethod -Uri "http://localhost:3000/api/diaries/calendar?from=2026-11-01&to=2026-11-30" `
  -Headers @{ Authorization = "Bearer $token" }
```

성공 (200) — 일기가 있는 날짜만, 날짜 오름차순입니다. 없는 날짜는 들어 있지 않습니다.

```json
{ "success": true, "data": [ { "date": "2026-11-03", "count": 1 }, { "date": "2026-11-12", "count": 2 } ], "error": null }
```

실패 (400) `VALIDATION_ERROR` — `from`/`to` 가 없거나 형식이 틀림, `from` 이 `to` 보다 이후, 기간이 62일 초과

### GET /api/diaries/:id

성공 (200) — 일기 객체. 실패 (404) `DIARY_NOT_FOUND`

### PATCH /api/diaries/:id

보낸 필드(`date`, `title`, `content`, `mood`)만 수정되고 최소 1개는 있어야 합니다. 응답 형식은 그대로(일기 객체)입니다. 규칙은 작성과 같습니다. `mood` 에 `null` 이나 빈 문자열을 보내면 지웁니다.

`title` 은 `null` 이나 빈 문자열을 보내면 제목을 지웁니다.

**`content` 나 `mood` 의 값이 실제로 바뀌면 `analysis` 가 `null` 로 초기화됩니다.** 같은 값을 다시 보내거나 `date`, `title` 만 바꾸면 분석이 유지됩니다.

**날짜(`date`)가 실제로 바뀌면 경험치가 다시 계산됩니다.** (`content`, `mood` 만 수정하면 경험치는 그대로)

- 경험치를 받은 일기의 날짜를 바꾸면 받은 경험치를 회수합니다. 회수하는 양은 그 일기가 받은 만큼입니다. (예전에 쓴 일기는 10, 지금부터 쓰는 일기는 20) 연속 기록은 되돌리지 않습니다.
- 새 날짜가 한국 시간 기준 오늘이고 그날 경험치를 받은 일기가 없으면 다시 +20 이 지급됩니다.
- 응답에는 `reward` 가 없습니다. 바뀐 경험치는 `GET /api/me/stats` 로 확인합니다.

성공 (200) — 수정된 일기 객체. 실패 (400) `VALIDATION_ERROR`, (404) `DIARY_NOT_FOUND`

### DELETE /api/diaries/:id

성공 (200) — `{ "id": "..." }`. **경험치를 받은 일기를 지울 때만** 그 일기가 받은 만큼 회수됩니다. (예전에 쓴 일기는 10, 지금부터 쓰는 일기는 20) 경험치를 받지 않은 일기(같은 날 두 번째 일기, 과거·미래 날짜 일기 등)를 지워도 경험치는 그대로입니다. 경험치는 0 아래로 내려가지 않고, 연속 기록은 되돌리지 않습니다. 실패 (404) `DIARY_NOT_FOUND`

### POST /api/diaries/:id/analyze

일기를 AI 가 분석해서 성장 방향을 돌려줍니다. 사용자당 분당 10회로 제한되고, 저장된 분석을 그대로 돌려주는 요청도 횟수에 포함됩니다.

- 이미 `analysis` 가 있으면(일기가 그대로라는 뜻) AI 를 부르지 않고 저장된 값을 돌려줍니다. (`reused: true`)
- 요청 본문 `{ "force": true }` 를 보내면 저장된 분석이 있어도 다시 분석합니다. 본문은 생략할 수 있고, `force` 는 boolean 이어야 합니다.
- 앞뒤 공백을 뺀 일기가 20자 미만이면 분석하지 않고 400 `DIARY_TOO_SHORT` 입니다.
- 분석에는 일기 `content`, `mood` 와 프로필의 직무(`job`), 일하는 방식(`workStyle`)이 쓰입니다. 일기 원문과 분석 결과는 서버 로그에 남기지 않습니다.

```powershell
$res = Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/diaries/$diaryId/analyze" `
  -Headers @{ Authorization = "Bearer $token" }
$res.data.analysis
```

성공 (200)

```json
{
  "success": true,
  "data": {
    "id": "6f2a...",
    "analysis": {
      "summary": "회의에서 처음으로 의견을 말해 뿌듯했던 하루예요.",
      "emotion": "뿌듯함",
      "strengths": ["긴장 속에서도 의견을 말했어요"],
      "growthPoints": ["회의 전에 핵심 한 줄을 정리해 보세요"],
      "nextStep": "내일 회의 전에 하고 싶은 말을 한 줄로 적어 보세요.",
      "safetyFlag": false,
      "model": "gpt-6-luna",
      "generatedAt": "2026-11-12T01:25:05.000Z"
    },
    "reused": false
  },
  "error": null
}
```

| analysis 필드 | 설명 |
| --- | --- |
| summary | 일기 요약 1~2문장 |
| emotion | 핵심 감정 한 단어 |
| strengths | 오늘 잘한 점 1~3개 (`safetyFlag` 가 true 면 0~3개) |
| growthPoints | 내일 더 성장할 수 있는 방향 1~3개 (`safetyFlag` 가 true 면 0~3개) |
| nextStep | 내일 해볼 작은 행동 한 가지 |
| safetyFlag | 자해·자살·심각한 괴롭힘 등이 언급되면 `true` |
| model | 분석에 쓴 모델 |
| generatedAt | 분석을 저장한 시각 |

`safetyFlag` 가 `true` 면 `strengths`, `growthPoints` 는 짧은 지지 문구 중심이거나 비어 있고, `nextStep` 뒤에 서버가 고정 안내 문구("혼자 감당하기 어렵다면 자살예방 상담전화 109(24시간)나 가까운 전문 상담 기관에 꼭 이야기해 보세요.")를 붙입니다. 이 문구는 모델이 아니라 서버가 붙입니다.

| status | code | 설명 |
| --- | --- | --- |
| 400 | VALIDATION_ERROR | `force` 가 boolean 이 아니거나 본문이 올바르지 않음 |
| 400 | DIARY_TOO_SHORT | 일기가 20자 미만 |
| 401 | UNAUTHORIZED | 토큰이 없거나 유효하지 않음 |
| 404 | DIARY_NOT_FOUND | 내 일기가 아니거나 없는 일기, 잘못된 id 형식 (분석 도중 삭제된 경우도 포함) |
| 409 | DIARY_CHANGED | 분석하는 동안 일기의 `content`/`mood` 가 수정됨. 오래된 분석은 저장하지 않으니 다시 요청 |
| 429 | RATE_LIMITED | 분당 10회 초과 |
| 500 | AI_NOT_CONFIGURED | 서버에 OpenAI 키가 설정되지 않음 |
| 502 | AI_UNAVAILABLE | OpenAI 호출 실패 또는 30초 초과 |
| 502 | AI_RESPONSE_INVALID | AI 응답이 규칙에 맞지 않아 1회 재시도했지만 실패, 또는 모델이 답변을 거절함 |

## 미션 (missions)

모든 미션 API 는 `Authorization: Bearer <accessToken>` 헤더가 필요하고, 본인 미션만 다룹니다. 없는 미션이나 잘못된 id 형식은 404 `MISSION_NOT_FOUND` 입니다.

미션 객체:

```json
{ "id": "...", "date": "2026-11-12", "title": "...", "done": false, "xp": 10, "source": "ai", "reason": "...", "difficulty": "easy", "createdAt": "..." }
```

| 필드 | 설명 |
| --- | --- |
| source | `ai`(AI 가 일기 분석으로 만듦), `default`(기본 미션), `manual`(`POST /api/missions` 로 직접 만듦) |
| reason | 왜 이 미션인지 (60자 이내). `ai` 미션만 있고 나머지는 `null` |
| difficulty | `easy` / `medium` / `hard`. 직접 만든 미션은 `null` |
| xp | 자동 생성 미션은 서버가 난이도로 정합니다: easy 10, medium 20, hard 30. 기본 미션은 모두 easy(10) |

### 오늘 미션 흐름 (클라이언트 호출 순서)

1. `GET /api/missions` 로 오늘 미션을 읽습니다. 항상 빠르고 **조회만** 합니다. (예전처럼 기본 미션을 만들지 않습니다)
2. 응답의 `generated` 가 `false` 면 `POST /api/missions/generate` 를 한 번 부르고, 그 응답을 그대로 화면에 씁니다. 이 호출만 AI 때문에 몇 초(최대 약 30초) 걸릴 수 있으니 로딩 표시를 해 주세요.
3. 이후에는 `generated` 가 `true` 라서 `generate` 를 다시 부를 필요가 없습니다.

### GET /api/missions

| 쿼리 | 설명 |
| --- | --- |
| date | `YYYY-MM-DD`. 없으면 한국 시간 기준 오늘 |

날짜별 미션을 돌려줍니다. 미션이 없으면 빈 배열입니다. `generated` 는 그 날의 자동 생성 미션(`ai`/`default`)이 이미 있는지입니다.

성공 (200)

```json
{
  "success": true,
  "data": {
    "date": "2026-11-12",
    "missions": [
      { "id": "...", "date": "2026-11-12", "title": "회의 전 하고 싶은 말 한 줄 적기", "done": false, "xp": 10, "source": "ai", "reason": "회의가 부담됐다고 해서요", "difficulty": "easy", "createdAt": "..." }
    ],
    "doneCount": 0,
    "total": 3,
    "generated": true
  },
  "error": null
}
```

정렬: 자동 생성 미션은 항상 같은 순서(slot 1→3)이고, 직접 만든 미션은 그 뒤에 만든 순서대로 옵니다.

실패 (400) — `date` 형식 오류 (`VALIDATION_ERROR`)

### POST /api/missions/generate

오늘(한국 시간) 미션 3개를 만듭니다. body 는 필요 없습니다. **멱등**입니다.

- 오늘 자동 생성 미션이 이미 있으면 AI 를 부르지 않고 기존 것을 **200** 으로 돌려줍니다.
- 새로 만들었으면 **201** 입니다. 같은 사용자의 요청이 동시에 와도 3개를 넘지 않습니다. (DB 유니크 제약)
- 입력은 최근 3일 안의 일기 분석(감정, 성장 방향, 다음 행동), 프로필(직무, 일하는 방식), 어제 미션과 완료 여부입니다. **일기 원문은 AI 로 보내지 않습니다.**
- 아래 경우에는 AI 없이 또는 AI 실패 시 `source: "default"` 기본 미션 3개(각 xp 10)로 채우고 201 로 응답합니다. 오류로 내려가지 않습니다.
  - 최근 3일 안에 분석된 일기가 없을 때
  - AI 호출 실패, 시간 초과(호출당 20초, 재시도 포함 30초), 응답이 규칙에 맞지 않을 때(1회 재시도 후), AI 설정이 없을 때
  - 가장 최근 일기 분석의 `safetyFlag` 가 `true` 일 때: AI 를 부르지 않고 마음 돌봄 중심의 기본 미션(오늘 힘든 점 한 줄 적어보기, 믿을 수 있는 사람에게 안부 물어보기, 잠깐 산책이나 스트레칭 하기)을 줍니다.
- 이미 `POST /api/missions` 로 직접 만든 미션이 있어도 자동 생성은 진행됩니다. (직접 만든 미션은 개수 제한에 들지 않고 뒤에 정렬됩니다)
- 분당 10회로 제한됩니다. (초과 시 429 `RATE_LIMITED`)

성공 (200 또는 201) — `GET /api/missions` 와 같은 모양 (`generated` 는 항상 `true`)

### POST /api/missions

사용자가 직접 미션을 만듭니다. (`source` 는 `manual`)

| 필드 | 필수 | 규칙 |
| --- | --- | --- |
| title | O | 앞뒤 공백 제거 후 1~100자 |
| xp | | 1~100 정수, 기본 10 |
| date | | `YYYY-MM-DD`, 기본 한국 시간 기준 오늘 |

성공 (201) — 미션 객체. 실패 (400) `VALIDATION_ERROR`

### PATCH /api/missions/:id

요청 body: `{ "done": true }` (boolean 필수). 완료로 체크하면 미션의 xp 만큼 경험치가 오르고, 해제하면 같은 만큼 내려갑니다. 이미 같은 값이면 경험치는 바뀌지 않습니다(체크/해제를 반복해도 경험치를 쌓을 수 없습니다).

성공 (200)

```json
{
  "success": true,
  "data": {
    "mission": { "id": "...", "date": "2026-11-12", "title": "...", "done": true, "xp": 10, "source": "ai", "reason": "...", "difficulty": "easy", "createdAt": "..." },
    "changed": true,
    "reward": { "stats": { "xp": 10, "level": 1, "title": "신입", "currentLevelXp": 0, "nextLevelXp": 50, "progress": 20, "streak": 1, "lastActiveDate": "2026-11-12" }, "gainedXp": 10, "leveledUp": false }
  },
  "error": null
}
```

`changed` 는 `done` 값이 실제로 바뀌었는지이고, 바뀌지 않았으면 `reward` 는 `null` 입니다. 실패 (400) `VALIDATION_ERROR`, (404) `MISSION_NOT_FOUND`

### DELETE /api/missions/:id

성공 (200) — `{ "id": "..." }`. 실패 (404) `MISSION_NOT_FOUND`

## 오늘의 투표 (polls)

홈의 "오늘의 투표". 하루에 질문 1개이고 **"그렇다(O) / 아니다(X)"로 답하는 형식**입니다. **한국시간(KST) 자정에 새 질문으로 바뀝니다.** (서버 시간대와 무관하게 UTC+9 로 계산) 인증이 필요합니다.

- **선택지는 고정: `a` = 그렇다(O), `b` = 아니다(X).** LLM 은 질문(8~60자, 물음표로 끝나는 한 문장)만 만들고 선택지는 서버가 채웁니다. 투표할 때는 `choice` 에 `a` 또는 `b` 를 보냅니다. (이 형식으로 바꾸기 전에 저장된 날의 질문은 기존 선택지 문구 그대로 내려갑니다)
- 질문은 오늘 처음 요청이 온 시점에 서버가 LLM 으로 만들어 저장합니다. 같은 날 동시 요청이 와도 한 번만 만들고 모두 같은 질문을 받습니다. LLM 이 실패하면 서버에 준비된 예비 질문을 쓰므로 이 때문에 500 이 나지 않습니다. (DB 장애는 `503 DB_UNAVAILABLE`)
- 투표는 하루 안에서 바꿀 수 있습니다. 취소(삭제)는 없습니다. 투표는 항상 **요청 시점의 KST 오늘** 질문에만 적용됩니다. (자정을 넘겨 어제 질문 화면에서 투표해도 오늘 질문에 들어갑니다. 응답의 `date` 로 확인하세요)
- **투표 전에는 `results` 가 `null`** 입니다. (결과 노출 금지) `totalVotes` 는 항상 옵니다. 다른 사용자 정보는 없고 집계 숫자만 줍니다.
- `percent`: a = round(a / 전체 x 100), b = 100 - a 라서 합이 항상 100 입니다. 0표면 둘 다 0.

응답 `data` (GET, PUT 공통)

```json
{
  "id": "6f2a...",
  "date": "2026-12-14",
  "question": "점심시간만큼은 동료와 함께 먹는 게 편하다?",
  "options": [
    { "key": "a", "text": "그렇다" },
    { "key": "b", "text": "아니다" }
  ],
  "myChoice": "a",
  "totalVotes": 3,
  "results": { "a": { "count": 2, "percent": 67 }, "b": { "count": 1, "percent": 33 } }
}
```

투표 전: `"myChoice": null`, `"results": null` (`totalVotes` 는 그대로).

### GET /api/polls/today

오늘(KST)의 질문과 내 투표 상태. 사용자당 분당 60회 (초과 시 429 `RATE_LIMITED`). 실패 (503) `DB_UNAVAILABLE`

### PUT /api/polls/today/vote

오늘 질문에 투표하거나 바꿉니다. 사용자당 분당 30회. 요청 본문은 `{ "choice": "a" }` 또는 `"b"` 만 허용하고, 다른 값이나 추가 필드는 400 `VALIDATION_ERROR`. 같은 값으로 다시 보내도 결과는 같습니다. 오늘 질문이 아직 없으면 먼저 만든 뒤 투표합니다. 성공 (200) 은 위와 같은 `data` (`results` 포함).

## 인증이 필요한 다른 API 에서 재사용

```ts
import { requireAuth } from '../middlewares/auth.js';

router.get('/something', requireAuth, async (req, res) => {
  const userId = req.user!.id;
});
```
