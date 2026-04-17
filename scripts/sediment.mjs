#!/usr/bin/env node
/**
 * Memory Sediment — 每日记忆沉淀
 * 
 * 功能：
 * 1. 将当天重要对话内容写入 memory/YYYY-MM-DD.md
 * 2. 将积累的日志蒸馏到 MEMORY.md（长期记忆）
 * 3. 清理过旧的 daily files（保留最近 30 天）
 * 
 * 设计为每天 23:30 由 cron 运行（一天结束时沉淀）。
 * 
 * Usage:
 *   node sediment.mjs [--days-to-keep 30] [--dry-run]
 */

import { execSync } from 'child_process';
import { readFileSync, writeFileSync, existsSync, readdirSync, unlinkSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { parseArgs } from 'util';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORKSPACE = join(__dirname, '..');
const MEMORY_DIR = join(WORKSPACE, '..'); // workspace root's parent? No.
const DAILY_DIR = join(__dirname, '..'); // memory/ dir
const MEMORY_MD = join(WORKSPACE, '..', 'MEMORY.md');

// Correct paths
const WS_ROOT = join(__dirname, '..', '..');
const MEM_DIR = join(WS_ROOT, 'memory');
const MAIN_MEMORY = join(WS_ROOT, 'MEMORY.md');

const DASHSCOPE_KEY = process.env.DASHSCOPE_API_KEY || process.env.MODELSTUDIO_API_KEY;
const QWEN_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
const MODEL = 'qwen-turbo-latest';

const SEDIMENT_PROMPT = `你是一个记忆整理助手。请分析以下最近的日常记录，将重要内容沉淀为长期记忆。

规则：
1. 提取真正有长期价值的信息（决策、偏好、教训、关键事件）
2. 去除临时性、过程性内容
3. 以简洁的 Markdown 格式输出
4. 每条记忆用 ## 标题 + 日期标注
5. 如果某条信息已在现有 MEMORY.md 中存在，跳过它

现有 MEMORY.md 内容：
---
{existing_memory}
---

最近日志：
---
{recent_logs}
---

请输出需要追加到 MEMORY.md 的新内容（仅新增部分，Markdown 格式）。
如果没有值得新增的内容，输出空字符串。`;

const { values: args } = parseArgs({
  options: {
    'days-to-keep': { type: 'string', default: '30' },
    'dry-run': { type: 'boolean', default: false }
  }
});

const DAYS_TO_KEEP = parseInt(args['days-to-keep']);
const DRY_RUN = args['dry-run'];

function today() {
  return new Date().toISOString().split('T')[0];
}

function readRecentLogs(days = 7) {
  if (!existsSync(MEM_DIR)) return '';
  const files = readdirSync(MEM_DIR)
    .filter(f => /^\d{4}-\d{2}-\d{2}\.md$/.test(f))
    .sort()
    .slice(-days);
  
  return files.map(f => {
    const content = readFileSync(join(MEM_DIR, f), 'utf-8');
    return `### ${f}\n${content}`;
  }).join('\n\n');
}

function readExistingMemory() {
  if (!existsSync(MAIN_MEMORY)) return '';
  return readFileSync(MAIN_MEMORY, 'utf-8');
}

async function callLLM(prompt) {
  if (!DASHSCOPE_KEY) {
    console.error('❌ No DASHSCOPE_API_KEY set');
    process.exit(1);
  }
  
  const body = JSON.stringify({
    model: MODEL,
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.3,
    max_tokens: 2000
  });

  const result = execSync(`curl -s -X POST "${QWEN_URL}" \
    -H "Authorization: Bearer ${DASHSCOPE_KEY}" \
    -H "Content-Type: application/json" \
    -d '${body.replace(/'/g, "'\\''")}'`, { encoding: 'utf-8', timeout: 30000 });

  const resp = JSON.parse(result);
  return resp.choices?.[0]?.message?.content || '';
}

function cleanOldFiles() {
  if (!existsSync(MEM_DIR)) return 0;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - DAYS_TO_KEEP);
  const cutoffStr = cutoff.toISOString().split('T')[0];
  
  const files = readdirSync(MEM_DIR)
    .filter(f => /^\d{4}-\d{2}-\d{2}\.md$/.test(f))
    .filter(f => f.replace('.md', '') < cutoffStr);
  
  if (!DRY_RUN) {
    files.forEach(f => unlinkSync(join(MEM_DIR, f)));
  }
  return files.length;
}

async function main() {
  console.log(`📥 Memory Sediment — ${today()}`);
  console.log(`  📂 Memory dir: ${MEM_DIR}`);
  console.log(`  📝 MEMORY.md: ${MAIN_MEMORY}`);
  
  // Step 1: Read recent logs
  const recentLogs = readRecentLogs(7);
  if (!recentLogs.trim()) {
    console.log('  ⚠️  No recent daily logs found — nothing to sediment');
    return;
  }
  console.log(`  📚 Found recent logs (${recentLogs.length} chars)`);
  
  // Step 2: Read existing MEMORY.md
  const existingMemory = readExistingMemory();
  console.log(`  📋 Existing MEMORY.md: ${existingMemory.length} chars`);
  
  // Step 3: Call LLM to extract sediment
  const prompt = SEDIMENT_PROMPT
    .replace('{existing_memory}', existingMemory)
    .replace('{recent_logs}', recentLogs);
  
  const newContent = await callLLM(prompt);
  
  if (!newContent.trim()) {
    console.log('  ✅ No new content to sediment');
  } else {
    console.log(`  💎 Sediment extracted (${newContent.length} chars)`);
    if (DRY_RUN) {
      console.log('  [DRY RUN] Would append to MEMORY.md:');
      console.log(newContent);
    } else {
      const updated = existingMemory.trimEnd() + '\n\n' + newContent.trim() + '\n';
      writeFileSync(MAIN_MEMORY, updated, 'utf-8');
      console.log('  ✅ MEMORY.md updated');
    }
  }
  
  // Step 4: Clean old files
  const cleaned = cleanOldFiles();
  console.log(`  🧹 Cleaned ${cleaned} files older than ${DAYS_TO_KEEP} days${DRY_RUN ? ' (dry run)' : ''}`);
  
  console.log('  ✨ Sediment complete');
}

main().catch(err => {
  console.error('❌ Sediment failed:', err.message);
  process.exit(1);
});
