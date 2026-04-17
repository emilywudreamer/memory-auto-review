# memory-auto-review

OpenClaw Agent 记忆自动审查与蒸馏系统 — 让 AI Agent 的长期记忆保持准确、一致、精炼。

## ✨ 功能

- **矛盾检测** — 自动发现每日记忆与 MEMORY.md 之间的矛盾
- **自动蒸馏** — 从日志中提取值得长期保留的信息
- **反思沉淀** — 深度分析记忆模式，生成洞察
- **压缩整理** — 合并冗余，保持 MEMORY.md 精炼
- **Dry-run 模式** — 预览变更，安全可控

## 🚀 使用

```bash
# 每日自动审查（建议 cron 22:00 运行）
node scripts/auto-review.mjs

# 仅预览不修改
node scripts/auto-review.mjs --dry-run

# 蒸馏精华
node scripts/sediment.mjs

# 深度反思
node scripts/ruminate.mjs

# 压缩整理
node scripts/compact.mjs
```

## ⚙️ 配置

设置环境变量：
```bash
export DASHSCOPE_API_KEY=your-key
```

## 📁 结构

```
scripts/
  auto-review.mjs  # 主审查引擎
  sediment.mjs     # 蒸馏模块
  ruminate.mjs     # 反思模块
  compact.mjs      # 压缩模块
```

## License

MIT
