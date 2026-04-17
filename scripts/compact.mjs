#!/usr/bin/env node
/**
 * Memory Compact — 记忆压缩引擎
 * 
 * 功能：
 * 1. 检测 LanceDB-Pro 中的重复/冗余记忆，合并去重
 * 2. 检测低价值记忆（importance < 0.3），标记为可清理
 * 3. 检测过期记忆（基于 Weibull 衰减），执行清理
 * 4. 压缩 daily log 文件（将旧日志压缩为周/月摘要）
 * 5. 输出压缩报告
 * 
 * 设计为每周日 04:00 由 cron 运行。
 * 
 * Usage:
 *   node compact.mjs [--dry-run] [--aggressive]
 */

import { execSync } from 'child_process';
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { parseArgs } from 'util';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WS_ROOT = join(__dirname, '..', '..');
const MEM_DIR = join(WS_ROOT, 'memory');
const MEMORY_PRO = join(__dirname, 'memory-pro.mjs');

const DASHSCOPE_KEY = process.env.DASHSCOPE_API_KEY || process.env.MODELSTUDIO_API_KEY;
const QWEN_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
const MODEL = 'qwen-turbo-latest';

const { values: args } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    'aggressive': { type: 'boolean', default: false }
  }
});

const DRY_RUN = args['dry-run'];
const AGGRESSIVE = args['aggressive'];

function today() {
  return new Date().toISOString().split('T')[0];
}

// Step 1: LanceDB-Pro stats and prune
function lancedbCompact() {
  console.log('\n📊 Step 1: LanceDB-Pro compaction');
  try {
    const stats = execSync(`node ${MEMORY_PRO} stats`, { encoding: 'utf-8', timeout: 15000 });
    const parsed = JSON.parse(stats);
    console.log(`  Total memories: ${parsed.total}`);
    console.log(`  Scopes: ${JSON.stringify(parsed.scopes)}`);
    
    if (!DRY_RUN) {
      const pruneResult = execSync(`node ${MEMORY_PRO} prune`, { encoding: 'utf-8', timeout: 30000 });
      console.log(`  Prune result: ${pruneResult.trim()}`);
    } else {
      console.log('  [DRY RUN] Would run prune');
    }
    
    return parsed;
  } catch (err) {
    console.log(`  ⚠️ LanceDB compact error: ${err.message}`);
    return null;
  }
}

// Step 2: Compress old daily logs into weekly summaries
function compressDailyLogs() {
  console.log('\n📦 Step 2: Daily log compression');
  if (!existsSync(MEM_DIR)) {
    console.log('  No memory dir found');
    return { compressed: 0, kept: 0 };
  }

  const files = readdirSync(MEM_DIR)
    .filter(f => /^\d{4}-\d{2}-\d{2}\.md$/.test(f))
    .sort();
  
  // Keep last 14 days uncompressed
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 14);
  const cutoffStr = cutoff.toISOString().split('T')[0];
  
  const oldFiles = files.filter(f => f.replace('.md', '') < cutoffStr);
  const recentFiles = files.filter(f => f.replace('.md', '') >= cutoffStr);
  
  console.log(`  Total daily files: ${files.length}`);
  console.log(`  Recent (kept as-is): ${recentFiles.length}`);
  console.log(`  Old (compress candidates): ${oldFiles.length}`);
  
  if (oldFiles.length === 0) {
    return { compressed: 0, kept: recentFiles.length };
  }
  
  // Group old files by week
  const weeks = {};
  oldFiles.forEach(f => {
    const date = new Date(f.replace('.md', ''));
    const weekStart = new Date(date);
    weekStart.setDate(date.getDate() - date.getDay());
    const weekKey = weekStart.toISOString().split('T')[0];
    if (!weeks[weekKey]) weeks[weekKey] = [];
    weeks[weekKey].push(f);
  });
  
  let compressed = 0;
  for (const [weekStart, weekFiles] of Object.entries(weeks)) {
    if (weekFiles.length < 2) continue; // Don't compress single files
    
    const archiveDir = join(MEM_DIR, 'archive');
    if (!existsSync(archiveDir)) mkdirSync(archiveDir, { recursive: true });
    
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekEnd.getDate() + 6);
    const archiveName = `week-${weekStart}.md`;
    
    if (DRY_RUN) {
      console.log(`  [DRY RUN] Would compress ${weekFiles.length} files → archive/${archiveName}`);
    } else {
      // Merge files into weekly summary
      let merged = `# Week of ${weekStart}\n\n`;
      weekFiles.forEach(f => {
        const content = readFileSync(join(MEM_DIR, f), 'utf-8');
        merged += `## ${f.replace('.md', '')}\n${content}\n\n`;
      });
      
      // Use LLM to compress if available and content is substantial
      if (DASHSCOPE_KEY && merged.length > 2000) {
        try {
          const prompt = `请将以下一周的日志压缩为简洁的周摘要，保留关键事件、决策和教训，删除重复和过程性内容。

${merged}

输出格式：
# Week of ${weekStart} — 摘要
（简洁的周要点列表）`;
          
          const body = JSON.stringify({
            model: MODEL,
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.2,
            max_tokens: 1500
          });

          const result = execSync(`curl -s -X POST "${QWEN_URL}" \
            -H "Authorization: Bearer ${DASHSCOPE_KEY}" \
            -H "Content-Type: application/json" \
            -d '${body.replace(/'/g, "'\\''")}'`, { encoding: 'utf-8', timeout: 30000 });

          const resp = JSON.parse(result);
          const summary = resp.choices?.[0]?.message?.content;
          if (summary) merged = summary;
        } catch (err) {
          console.log(`  ⚠️ LLM compression failed, using raw merge: ${err.message}`);
        }
      }
      
      writeFileSync(join(archiveDir, archiveName), merged, 'utf-8');
      console.log(`  ✅ Compressed ${weekFiles.length} files → archive/${archiveName}`);
      compressed += weekFiles.length;
    }
  }
  
  return { compressed, kept: recentFiles.length };
}

// Step 3: Graph DB maintenance
function graphMaintenance() {
  console.log('\n🕸️ Step 3: Knowledge Graph maintenance');
  try {
    const stats = execSync(`python3 ${join(__dirname, 'graph.py')} stats`, { encoding: 'utf-8', timeout: 15000 });
    const parsed = JSON.parse(stats);
    console.log(`  Entities: ${parsed.entities}, Relations: ${parsed.relations}`);
    return parsed;
  } catch (err) {
    console.log(`  ⚠️ Graph stats error: ${err.message}`);
    return null;
  }
}

// Step 4: Generate report
function generateReport(lanceStats, logStats, graphStats) {
  const report = {
    timestamp: new Date().toISOString(),
    lancedb: lanceStats ? {
      total: lanceStats.total,
      scopes: lanceStats.scopes
    } : null,
    dailyLogs: logStats,
    graph: graphStats ? {
      entities: graphStats.entities,
      relations: graphStats.relations
    } : null,
    dryRun: DRY_RUN
  };
  
  console.log('\n📋 Compact Report:');
  console.log(JSON.stringify(report, null, 2));
  return report;
}

async function main() {
  console.log(`🗜️ Memory Compact — ${today()}${DRY_RUN ? ' [DRY RUN]' : ''}${AGGRESSIVE ? ' [AGGRESSIVE]' : ''}`);
  
  const lanceStats = lancedbCompact();
  const logStats = compressDailyLogs();
  const graphStats = graphMaintenance();
  generateReport(lanceStats, logStats, graphStats);
  
  console.log('\n✨ Compact complete');
}

main().catch(err => {
  console.error('❌ Compact failed:', err.message);
  process.exit(1);
});
