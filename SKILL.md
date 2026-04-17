---
name: memory-auto-review
description: "OpenClaw 记忆自动审查与蒸馏引擎 — 自动检测矛盾、蒸馏精华、维护 MEMORY.md 一致性。触发词：记忆审查/MEMORY.md/自动蒸馏/矛盾检测/memory review/memory maintenance"
metadata:
  author: "Emily Wu (emilywudreamer)"
  version: "1.0.0"
---

# memory-auto-review

OpenClaw Agent 记忆自动审查系统，保持长期记忆准确一致。

## 功能

- 审查每日记忆与 MEMORY.md 的一致性
- 自动检测矛盾信息
- 蒸馏精华到长期记忆
- 压缩冗余内容
- 支持 dry-run 模式

## 使用

```bash
# 自动审查
node scripts/auto-review.mjs

# 蒸馏（提取精华）
node scripts/sediment.mjs

# 反思沉淀
node scripts/ruminate.mjs

# 压缩整理
node scripts/compact.mjs
```

## 依赖

- Node.js 18+
- DashScope API Key (DASHSCOPE_API_KEY)
