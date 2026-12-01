#!/usr/bin/env node
// 로컬 PC에서 stdio로 동작하는 MCP 서버.
// 도구(tools)로 메모를 저장·검색하고, 스킬(skills)로 그 도구를 쓰는 방법을 함께 제공한다.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { McpServer } from '@modelcontextprotocol/server';
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILLS_DIR = path.join(ROOT, 'skills');
const NOTES_DIR = process.env.NOTES_DIR ?? path.join(ROOT, 'notes');

// 파일 이름으로 쓸 수 없는 문자를 바꾼다. 경로 이탈(../)도 막는다.
function noteFile(title) {
    const safe = title.trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '_');
    if (!safe) throw new Error('title is empty');
    return path.join(NOTES_DIR, `${safe}.md`);
}

async function listNoteFiles() {
    try {
        return (await readdir(NOTES_DIR)).filter(f => f.endsWith('.md')).sort();
    } catch (err) {
        if (err.code === 'ENOENT') return [];
        throw err;
    }
}

const text = s => ({ content: [{ type: 'text', text: s }] });

// skills/ 아래의 각 폴더(SKILL.md 포함)를 skill://<이름>/... 리소스로 제공한다.
// 카탈로그는 한 번만 읽고, 서버 인스턴스마다 attach()로 붙인다.
const skills = await loadSkills(SKILLS_DIR);

function createServer() {
    const server = new McpServer({ name: 'mcp-skills-sample', version: '0.1.0' });

    server.registerTool(
        'save_note',
        {
            title: '메모 저장',
            description: 'Save a Markdown note to the local notes folder. Overwrites a note with the same title.',
            inputSchema: z.object({
                title: z.string().min(1).describe('Note title, used as the file name'),
                content: z.string().describe('Markdown body')
            })
        },
        async ({ title, content }) => {
            await mkdir(NOTES_DIR, { recursive: true });
            const file = noteFile(title);
            await writeFile(file, content, 'utf8');
            return text(`saved: ${path.relative(ROOT, file)}`);
        }
    );

    server.registerTool(
        'list_notes',
        {
            title: '메모 목록',
            description: 'List the titles of all saved notes.',
            annotations: { readOnlyHint: true }
        },
        async () => {
            const files = await listNoteFiles();
            return text(files.length ? files.map(f => f.slice(0, -3)).join('\n') : '(no notes)');
        }
    );

    server.registerTool(
        'read_note',
        {
            title: '메모 읽기',
            description: 'Read one saved note by title.',
            inputSchema: z.object({ title: z.string().min(1) }),
            annotations: { readOnlyHint: true }
        },
        async ({ title }) => text(await readFile(noteFile(title), 'utf8'))
    );

    server.registerTool(
        'search_notes',
        {
            title: '메모 검색',
            description: 'Case-insensitive text search across all notes. Returns matching lines as "title:line: text".',
            inputSchema: z.object({ query: z.string().min(1) }),
            annotations: { readOnlyHint: true }
        },
        async ({ query }) => {
            const needle = query.toLowerCase();
            const hits = [];
            for (const f of await listNoteFiles()) {
                const lines = (await readFile(path.join(NOTES_DIR, f), 'utf8')).split('\n');
                lines.forEach((line, i) => {
                    if (line.toLowerCase().includes(needle)) hits.push(`${f.slice(0, -3)}:${i + 1}: ${line}`);
                });
            }
            return text(hits.length ? hits.join('\n') : '(no matches)');
        }
    );

    // attach()는 resources 기능과 io.modelcontextprotocol/skills 확장 선언,
    // skills/list·skills/get·resources/read 처리를 서버에 등록한다. connect 전에 호출해야 한다.
    skills.attach(server);
    return server;
}

// serveStdio는 첫 메시지로 프로토콜 세대를 고른다.
// server/discover(2026-07-28, MCP 스킬에 필요)와 이전 initialize(2025-11-25) 둘 다 받는다.
serveStdio(createServer, { onerror: err => console.error(err) });
console.error(`mcp-skills-sample: ${skills.entries.length} skill(s), notes in ${NOTES_DIR}`);
