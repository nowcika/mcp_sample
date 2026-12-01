# mcp-skills-sample

로컬 PC에서 stdio로 동작하는 MCP 서버가 **도구(tools)와 스킬(skills)을 함께 제공**하는 샘플입니다.

MCP의 Skills 확장(`io.modelcontextprotocol/skills`, 2026-11 공개 베타)을 씁니다.
서버가 `SKILL.md` 폴더를 `skill://` 리소스로 내보내면, 클라이언트(Claude Code 등)가 연결할 때 스킬 목록을 받습니다.
스킬 본문은 필요할 때만 읽어 들입니다.

## 구성

```
mcp_sample/
├── src/server.mjs                 # MCP 서버 (도구 4개 + 스킬 연결)
├── skills/
│   ├── meeting-notes/
│   │   ├── SKILL.md               # 회의록 작성 → save_note로 저장
│   │   └── references/template.md # 스킬이 참조하는 회의록 양식
│   └── note-search/
│       └── SKILL.md               # 저장된 메모 검색 → 출처를 붙여 답변
├── test/smoke.mjs                 # 프로토콜 수준 자동 테스트
├── .mcp.json                      # Claude Code 프로젝트 범위 서버 등록
└── notes/                         # 메모 저장 위치 (자동 생성, git 제외)
```

| 종류 | 이름 | 설명 |
|---|---|---|
| 도구 | `save_note` | 메모를 `notes/<제목>.md`로 저장 |
| 도구 | `list_notes` | 메모 제목 목록 |
| 도구 | `read_note` | 메모 하나 읽기 |
| 도구 | `search_notes` | 모든 메모에서 텍스트 검색 |
| 스킬 | `meeting-notes` | 회의 내용을 양식에 맞춰 정리하고 저장 |
| 스킬 | `note-search` | 메모를 검색해 근거와 함께 답변 |

도구는 "무엇을 할 수 있는지", 스킬은 "그 도구를 어떤 절차로 쓰는지"를 알려줍니다.
스킬과 도구를 한 서버에서 배포하므로 둘의 버전이 항상 맞습니다.

## 동작 방식

서버 코드의 핵심은 몇 줄입니다 (`@modelcontextprotocol/server` 2.4.0).

```js
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node';
import { serveStdio } from '@modelcontextprotocol/server/stdio';

const skills = await loadSkills('./skills');   // 폴더마다 SKILL.md 하나

function createServer() {
    const server = new McpServer({ name: 'mcp-skills-sample', version: '0.1.0' });
    server.registerTool(/* ... */);
    skills.attach(server);   // skills/list, skills/get, resources/read 등록
    return server;
}

serveStdio(createServer);    // 2026-07-28(server/discover)과 2025-11-25(initialize) 모두 처리
```

`attach()`가 서버에 다음을 추가합니다.

- capabilities: `resources`, `extensions["io.modelcontextprotocol/skills"]`
- `skills/list`: 스킬 목록 (frontmatter, 파일별 sha256 digest)
- `skills/get`: URI 하나로 스킬 항목 조회
- `resources/read`: `skill://meeting-notes/references/template.md` 같은 파일 읽기

> `StdioServerTransport`로 직접 `connect()`하면 `server/discover`를 처리하지 못합니다.
> Claude Code의 MCP 스킬에는 2026-07-28 프로토콜이 필요하므로 반드시 `serveStdio`를 씁니다.

## 실행

Node.js 20 이상이 필요합니다.

```bash
npm install
npm test        # 서버를 띄우고 discover → skills → tools 순서로 검사
```

예상 출력:

```
ok  server/discover  versions=2026-07-28
ok  skills/list  meeting-notes, note-search
ok  skills/get  2 file(s)
ok  resources/read  references/template.md
ok  tools/list  save_note, list_notes, read_note, search_notes
ok  tools/call  save_note → search_notes
ok  unknown skill  -32602

all passed
```

## Claude Code에서 테스트

### 1. 버전 확인

MCP 스킬은 **Claude Code v2.1.331 이상**에서 동작합니다.

```bash
claude --version
claude update      # 낮으면 업데이트
```

### 2. 서버 등록

이 폴더에서 `claude`를 실행하면 `.mcp.json`의 `notes` 서버를 승인할지 묻습니다. 승인하면 연결됩니다.

다른 폴더에서도 쓰려면 사용자 범위로 등록합니다 (경로는 절대 경로로).

```bash
claude mcp add --scope user notes -- node /절대/경로/mcp_sample/src/server.mjs
```

### 3. 확인

- `/mcp` → `notes` 서버에 **Protocol** 행(2026-07-28)이 보여야 합니다. 없으면 스킬이 로드되지 않습니다.
- `/skills` 또는 `/` 입력 → `notes:meeting-notes`, `notes:note-search`가 보입니다.

### 4. 사용 예

```
/notes:meeting-notes 오늘 회의: 김철수, 이영희 참석. 샘플 MCP 서버를 사내 배포하기로 결정.
이영희가 12/10까지 설치 문서 작성. 권한 정책은 다음 회의에서 다시 논의.
```

```
지난 회의에서 남은 할 일 뭐야?      ← note-search 스킬이 자동으로 선택됨
```

### 권한 설정 (선택)

`settings.json`의 `permissions`에 넣습니다. 서버 이름이 `notes`일 때:

| 목적 | 위치 | 규칙 |
|---|---|---|
| 스킬을 불러올 때마다 묻기 | `ask` | `Skill(mcp__notes__*)` |
| 모든 버전의 스킬 허용 | `allow` | `Skill(mcp__notes__*)` |
| `meeting-notes`만 막기 | `deny` | `Skill(notes:meeting-notes)` |
| 스킬과 도구 모두 막기 | `deny` | `mcp__notes` |

수동 승인 모드에서 "Allow this version"을 고르면, 서버의 스킬 파일이 바뀌기(digest 변경) 전까지 다시 묻지 않습니다.

### 제한 사항

- `claude -p`(비대화형), 클라우드 세션, Agent SDK에서는 MCP 스킬이 로드되지 않습니다.
- 서버 스킬의 frontmatter에 있는 도구 권한·hook 설정은 Claude Code가 무시합니다.
- 서버당 스킬은 최대 100개입니다.

## 스킬 추가하기

`skills/<이름>/SKILL.md`를 만들고 서버를 다시 연결(`/mcp` → Reconnect)하면 됩니다.
폴더 이름과 frontmatter의 `name`이 같아야 합니다.

```markdown
---
name: my-skill
description: 무엇을 하는지, 언제 쓰는지 한두 문장.
---

# 본문 (절차, 규칙)
```

## 참고

- [Skills 확장 개요 (modelcontextprotocol.io)](https://modelcontextprotocol.io/extensions/skills)
- [Skills 확장 사양 (ext-skills)](https://github.com/modelcontextprotocol/ext-skills)
- [Claude Code MCP 문서](https://code.claude.com/docs/en/mcp)
