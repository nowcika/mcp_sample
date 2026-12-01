// 서버를 stdio로 띄우고 2026-07-28 프로토콜로 도구와 스킬을 차례로 호출해 확인한다.
// 사용법: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const notesDir = await mkdtemp(path.join(tmpdir(), 'mcp-notes-'));

const child = spawn(process.execPath, [path.join(ROOT, 'src/server.mjs')], {
    env: { ...process.env, NOTES_DIR: notesDir },
    stdio: ['pipe', 'pipe', 'inherit']
});

const pending = new Map();
createInterface({ input: child.stdout }).on('line', line => {
    const msg = JSON.parse(line);
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
});

// 2026-07-28 이후에는 모든 요청에 _meta로 버전·클라이언트 정보를 실어 보낸다.
const META = {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientInfo': { name: 'smoke-test', version: '0.1.0' },
    'io.modelcontextprotocol/clientCapabilities': {}
};

let nextId = 1;
function call(method, params = {}) {
    const id = nextId++;
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params: { _meta: META, ...params } }) + '\n');
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${method}: timeout`)), 5000);
        pending.set(id, msg => {
            clearTimeout(timer);
            msg.error ? reject(new Error(`${method}: ${JSON.stringify(msg.error)}`)) : resolve(msg.result);
        });
    });
}

function step(name, detail = '') {
    console.log(`ok  ${name}${detail ? `  ${detail}` : ''}`);
}

try {
    const discover = await call('server/discover');
    assert.ok(discover.capabilities.resources, 'resources capability');
    assert.ok(discover.capabilities.extensions?.['io.modelcontextprotocol/skills'], 'skills extension');
    step('server/discover', `versions=${discover.supportedVersions?.join(',') ?? '?'}`);

    const { skills } = await call('skills/list');
    const names = skills.map(s => s.frontmatter.name).sort();
    assert.deepEqual(names, ['meeting-notes', 'note-search']);
    step('skills/list', names.join(', '));

    const { skill } = await call('skills/get', { uri: 'skill://meeting-notes/SKILL.md' });
    assert.ok(skill.resources.some(r => r.uri === 'skill://meeting-notes/references/template.md'));
    step('skills/get', `${skill.resources.length} file(s)`);

    const read = await call('resources/read', { uri: 'skill://meeting-notes/references/template.md' });
    assert.match(read.contents[0].text, /## 할 일/);
    step('resources/read', 'references/template.md');

    const { tools } = await call('tools/list');
    assert.deepEqual(tools.map(t => t.name).sort(), ['list_notes', 'read_note', 'save_note', 'search_notes']);
    step('tools/list', tools.map(t => t.name).join(', '));

    await call('tools/call', {
        name: 'save_note',
        arguments: { title: '2026-12-01 테스트 회의', content: '## 할 일\n\n- [ ] 홍길동: 샘플 검토 (12/5)\n' }
    });
    const found = await call('tools/call', { name: 'search_notes', arguments: { query: '- [ ]' } });
    assert.match(found.content[0].text, /홍길동/);
    step('tools/call', 'save_note → search_notes');

    await assert.rejects(call('skills/get', { uri: 'skill://nope/SKILL.md' }), /-32602/);
    step('unknown skill', '-32602');

    console.log('\nall passed');
} catch (err) {
    console.error(`\nFAIL ${err.message}`);
    process.exitCode = 1;
} finally {
    child.kill();
    await rm(notesDir, { recursive: true, force: true });
}
