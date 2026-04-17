#!/usr/bin/env node
/**
 * Memory Auto-Review — Hermes 式记忆自动审查
 * 
 * 每天 22:00 由 cron 运行，审查当天记忆与 MEMORY.md 的一致性。
 * 
 * Usage:
 *   node auto-review.mjs [--dry-run]
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { parseArgs } from 'util';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORKSPACE = join(__dirname, '..', '..');
const MEMORY_DIR = join(WORKSPACE, 'memory');
const MEMORY_MD = join(WORKSPACE, 'MEMORY.md');

const DASHSCOPE_KEY = process.env.DASHSCOPE_API_KEY || process.env.MODELSTUDIO_API_KEY;
const QWEN_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
const MODEL = 'qwen-turbo-latest';

const REVIEW_PROMPT = `你是一个记忆管理引擎。你的任务是审查用户的长期记忆文件（MEMORY.md）与最近的每日记忆笔记，确保长期记忆保持准确和最新。

请分析以下内容，然后输出一个 JSON 对象：

{
  "additions": [
    { "section": "建议的章节标题", "content": "要追加的 markdown 内容" }
  ],
  "updates": [
    { "old_text": "MEMORY.md 中需要更新的原文片段（精确匹配）", "new_text": "替换后的新文本", "reason": "原因" }
  ],
  "removals": [
    { "text": "建议删除/标记为过时的文本片段", "reason": "原因" }
  ],
  "contradictions": [
    { "description": "矛盾描述", "source1": "来源1", "source2": "来源2" }
  ],
  "summary": "本次审查的简要总结（1-3 句话）"
}

规则：
- additions：只添加真正重要的、持久的事实/偏好/洞察，不要添加临时性的任务记录
- updates：old_text 必须是 MEMORY.md 中能精确匹配到的文本
- removals：只标记明确过时或错误的信息
- contradictions：发现每日记忆与 MEMORY.md 之间的矛盾
- 如果没有需要更改的，对应数组留空
- 保守操作，宁可少改不要多改

只返回 JSON 对象，不要其他内容。`;

function getTodayAndYesterday() {
  const now = new Date();
  // Asia/Shanghai = UTC+8
  const shanghai = new Date(now.getTime() + 8 * 3600 * 1000);
  const today = shanghai.toISOString().slice(0, 10);
  const yesterday = new Date(shanghai.getTime() - 86400000).toISOString().slice(0, 10);
  return [today, yesterday];
}

function readDailyFiles(dates) {
  const contents = [];
  for (const date of dates) {
    const path = join(MEMORY_DIR, `${date}.md`);
    if (existsSync(path)) {
      const text = readFileSync(path, 'utf-8');
      if (text.trim()) {
        contents.push(`### ${date}\n${text}`);
      }
    }
  }
  return contents.join('\n\n---\n\n');
}

async function callLLM(systemPrompt, userContent) {
  if (!DASHSCOPE_KEY) {
    throw new Error('Missing DASHSCOPE_API_KEY or MODELSTUDIO_API_KEY');
  }
  const resp = await fetch(QWEN_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${DASHSCOPE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      temperature: 0.2,
    }),
  });
  const data = await resp.json();
  return data.choices?.[0]?.message?.content || '{}';
}

function parseResponse(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    if (match) {
      try { return JSON.parse(match[0]); } catch {}
    }
    return null;
  }
}

function applyChanges(memoryContent, review) {
  let updated = memoryContent;
  let changeCount = 0;

  // Apply updates (text replacements)
  if (review.updates?.length) {
    for (const u of review.updates) {
      if (u.old_text && u.new_text && updated.includes(u.old_text)) {
        updated = updated.replace(u.old_text, u.new_text);
        changeCount++;
        console.log(`  ✏️  Updated: ${u.reason}`);
      }
    }
  }

  // Apply removals (mark as outdated)
  if (review.removals?.length) {
    for (const r of review.removals) {
      if (r.text && updated.includes(r.text)) {
        updated = updated.replace(r.text, `~~${r.text}~~ *(标记过时: ${r.reason})*`);
        changeCount++;
        console.log(`  🗑️  Marked outdated: ${r.reason}`);
      }
    }
  }

  // Apply additions (append new sections)
  if (review.additions?.length) {
    for (const a of review.additions) {
      if (a.section && a.content) {
        updated += `\n\n## ${a.section}\n${a.content}`;
        changeCount++;
        console.log(`  ➕ Added section: ${a.section}`);
      }
    }
  }

  return { updated, changeCount };
}

// === Main ===
const { values } = parseArgs({
  options: { 'dry-run': { type: 'boolean', default: false } },
  strict: false,
});

console.log('🔍 Memory Auto-Review starting...');

const dates = getTodayAndYesterday();
console.log(`  📅 Checking dates: ${dates.join(', ')}`);

const dailyContent = readDailyFiles(dates);
if (!dailyContent.trim()) {
  console.log('  ℹ️  No daily memory files found for today/yesterday. Skipping.');
  process.exit(0);
}

const memoryMd = existsSync(MEMORY_MD) ? readFileSync(MEMORY_MD, 'utf-8') : '';
console.log(`  📄 MEMORY.md: ${memoryMd.length} chars`);
console.log(`  📝 Daily notes: ${dailyContent.length} chars`);

const userContent = `## 当前 MEMORY.md\n\n${memoryMd}\n\n---\n\n## 最近每日记忆\n\n${dailyContent}`;

console.log('  🤖 Calling LLM for analysis...');
const raw = await callLLM(REVIEW_PROMPT, userContent);
const review = parseResponse(raw);

if (!review) {
  console.error('  ❌ Failed to parse LLM response');
  console.log('  Raw:', raw.slice(0, 500));
  process.exit(1);
}

// Report
console.log('\n📊 Review Report:');
console.log(`  Summary: ${review.summary || 'N/A'}`);
console.log(`  Additions: ${review.additions?.length || 0}`);
console.log(`  Updates: ${review.updates?.length || 0}`);
console.log(`  Removals: ${review.removals?.length || 0}`);
console.log(`  Contradictions: ${review.contradictions?.length || 0}`);

if (review.contradictions?.length) {
  console.log('\n⚠️  Contradictions found:');
  for (const c of review.contradictions) {
    console.log(`  - ${c.description}`);
  }
}

const totalChanges = (review.additions?.length || 0) + (review.updates?.length || 0) + (review.removals?.length || 0);

if (totalChanges === 0) {
  console.log('\n✅ No changes needed. MEMORY.md is up to date.');
  process.exit(0);
}

if (values['dry-run']) {
  console.log('\n🏃 Dry run — no changes applied.');
  console.log(JSON.stringify(review, null, 2));
  process.exit(0);
}

const { updated, changeCount } = applyChanges(memoryMd, review);

if (changeCount > 0) {
  writeFileSync(MEMORY_MD, updated, 'utf-8');
  console.log(`\n✅ Applied ${changeCount} changes to MEMORY.md`);
} else {
  console.log('\n⚠️  Changes suggested but none could be applied (text mismatch).');
}
