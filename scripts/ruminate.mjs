#!/usr/bin/env node
/**
 * Ruminate — 记忆反思引擎
 * 
 * 读取最近的零散记忆，用 LLM 蒸馏出更高层的 pattern/reflection。
 * 设计为每天 03:30 由 cron 运行。
 * 
 * Usage:
 *   node ruminate.mjs [--days 7] [--dry-run]
 */

import { execSync } from 'child_process';
import { parseArgs } from 'util';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MEMORY_PRO = join(__dirname, 'memory-pro.mjs');

const DASHSCOPE_KEY = process.env.DASHSCOPE_API_KEY || process.env.MODELSTUDIO_API_KEY;
const QWEN_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
const MODEL = 'qwen-turbo-latest';

const RUMINATE_PROMPT = `你是一个记忆反思引擎。下面是最近一段时间积累的零散记忆。

请：
1. 识别反复出现的模式（patterns）
2. 总结出有价值的经验（reflections）
3. 发现可能被遗漏的重要关联

输出 JSON 数组，每条：
{
  "text": "蒸馏后的洞察（一两句话）",
  "scope": "patterns" 或 "reflection",
  "importance": 0.6-1.0
}

规则：
- 只输出真正有洞察价值的内容
- 不要重复原有记忆
- 数量不超过 5 条
- 如果没有值得蒸馏的，返回空数组

只返回 JSON 数组。`;

async function getRecentMemories(days) {
  const result = execSync(
    `node ${MEMORY_PRO} list --limit 50`,
    { encoding: 'utf-8', timeout: 15000 }
  );
  const data = JSON.parse(result);
  
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  return data.memories.filter(m => 
    new Date(m.created_at).getTime() > cutoff &&
    !['patterns', 'reflection'].includes(m.scope)
  );
}

async function ruminate(memories) {
  const memoryText = memories.map((m, i) => 
    `[${i + 1}] (${m.scope}, importance=${m.importance}) ${m.text}`
  ).join('\n');
  
  const resp = await fetch(QWEN_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${DASHSCOPE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: 'system', content: RUMINATE_PROMPT },
        { role: 'user', content: `最近的记忆：\n\n${memoryText}` },
      ],
      temperature: 0.3,
    }),
  });

  const data = await resp.json();
  const content = data.choices?.[0]?.message?.content || '[]';
  
  try {
    let parsed = JSON.parse(content);
    if (!Array.isArray(parsed)) {
      if (parsed.reflections) parsed = parsed.reflections;
      else parsed = [parsed];
    }
    return parsed.filter(m => m.text && m.scope);
  } catch {
    const match = content.match(/\[[\s\S]*\]/);
    if (match) {
      try { return JSON.parse(match[0]).filter(m => m.text && m.scope); } catch {}
    }
    return [];
  }
}

// === Main ===
const { values } = parseArgs({
  options: {
    days: { type: 'string', default: '7' },
    'dry-run': { type: 'boolean', default: false },
  },
  strict: false,
});

const days = parseInt(values.days);
console.log(`🧠 Ruminating over last ${days} days of memories...`);

const memories = await getRecentMemories(days);
console.log(`  📚 Found ${memories.length} recent memories`);

if (memories.length < 3) {
  console.log('  ℹ️  Too few memories to ruminate. Skipping.');
  process.exit(0);
}

const reflections = await ruminate(memories);
console.log(`  💡 Generated ${reflections.length} reflections`);

if (values['dry-run']) {
  console.log(JSON.stringify(reflections, null, 2));
  process.exit(0);
}

let stored = 0;
for (const r of reflections) {
  try {
    const cmd = `node ${MEMORY_PRO} store --text ${JSON.stringify(r.text)} --scope ${r.scope} --importance ${r.importance || 0.7} --source ruminate`;
    execSync(cmd, { encoding: 'utf-8', timeout: 15000 });
    stored++;
  } catch (e) {
    console.error(`  ❌ Failed to store: ${e.message}`);
  }
}

console.log(`  ✅ Stored ${stored}/${reflections.length} reflections`);
