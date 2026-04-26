# PDDL-LLM Adaptive Planner Extension

一个无需训练、极简实现、高度复用宿主能力的 PDDL + LLM 自适应规划 Pi 扩展。

## 特性

- ✅ **零训练成本**: 完全无需训练或微调 LLM
- ✅ **极简实现**: 核心代码量控制在 3000 行以内
- ✅ **高度复用宿主能力**: 会话历史、Token统计、LLM缓存、文件系统工具
- ✅ **单扩展注册**: 一个 Tool (`pddl_planner`)，三个内部函数
- ✅ **自适应验证**: 根据任务复杂度动态调整验证深度
- ✅ **智能反思**: 失败自动分析与修正建议生成
- ✅ **优雅降级**: 超过限制时自动切换到 ReAct 模式

## 架构设计

```
宿主框架层（Pi Mono - 已提供，无需实现）
├── 会话管理（ctx.sessionManager）
├── Token 统计与监控（自动累加）
├── LLM 调用缓存（相同 prompt 自动复用）
└── 文件系统操作（write/edit/bash 工具）

⬆️ 以上全部复用，不重复实现

自定义扩展层（仅三个核心组件）
├── 规划器（LLM生成PDDL → 调用外部求解器）
├── 验证器（语法+可解性验证，零成本高层检查）
└── 反思器（失败分析 → 生成结构化修正建议）

单扩展注册（一个 Tool: pddl_planner）
```

## 核心模块

### 1. 规划器 (Planner)

- **输入**: 自然语言目标 + 历史规划草稿 + 反思文本
- **输出**: PDDL domain、problem 定义 + 动作序列
- **实现**: 利用宿主 LLM API，构造包含 PDDL 示例的 prompt
- **复用**: LLM调用、缓存

### 2. 验证器 (Validator)

- **输入**: PDDL domain、problem
- **输出**: 验证结果 + 失败类型分类
- **实现**: 结构检查（括号匹配、关键字）+ 外部求解器调用（可选）
- **成本**: 仅高层模拟，验证耗时 < 1秒

### 3. 反思器 (Reflector)

- **输入**: 失败信息 + 当前规划 + 迭代轮次
- **输出**: 结构化反思（失败类型、根本原因、修改建议）
- **实现**: 规则匹配 + LLM辅助分析
- **复用**: LLM调用、会话记录

## 主循环流程

```
1. 接收用户目标
   ↓
2. 评估任务复杂度 (简单/中等/复杂)
   ↓
3. 进入迭代循环 (最大 3 轮):
   │
   ├─ 规划器: 生成/修复 PDDL
   │   ↓
   ├─ 验证器: 语法 + 可解性检查
   │   ↓ (失败则 → 反思器 → 下一轮)
   │   ↓ (成功则 ↓)
   ├─ 执行器: 调用宿主工具执行动作
   │   ↓ (失败则 → 反思器 → 下一轮)
   │   ↓ (成功则 ↓)
   └─ 返回结果
   │
4. 超过最大轮数 → 降级到 ReAct 模式
```

## 验证策略

| 复杂度 | 验证策略 |
|-------|---------|
| **简单** | 跳过验证，直接执行 |
| **中等** | 仅结构验证 |
| **复杂** | 完整验证（结构 + 可解性） |

## 安装

将扩展放置在 Pi 的扩展目录：

```bash
# 全局安装
mkdir -p ~/.pi/agent/extensions/pddl-planner
cp -r extension/* ~/.pi/agent/extensions/pddl-planner/

# 或项目级安装
mkdir -p .pi/extensions/pddl-planner
cp -r extension/* .pi/extensions/pddl-planner/
```

## 使用

### 作为 Tool

LLM 可以直接调用 `pddl_planner` 工具：

```
请使用 pddl_planner 工具帮我规划实现一个用户认证系统。
```

### 命令

```bash
# 查看扩展状态
/pddl-status

# 评估任务复杂度
/pddl-assess 实现一个 REST API 服务
```

## 与宿主框架的集成

| 宿主能力 | 如何使用 |
|---------|---------|
| 会话历史 | `ctx.sessionManager.getBranch()` |
| Token统计 | 宿主自动累加，无需手动计数 |
| LLM缓存 | 宿主 API 自动处理相同 prompt |
| 文件系统 | 通过 `pi.sendUserMessage` 触发 write/edit/bash |

## 项目结构

```
pddl-planner/
├── extension/
│   ├── index.ts        # 扩展入口，注册 pddl_planner 工具
│   ├── types.ts        # 类型定义
│   ├── prompts.ts      # Prompt 模板
│   ├── planner.ts      # 规划器模块
│   ├── validator.ts    # 验证器模块
│   ├── reflector.ts    # 反思器模块
│   └── package.json    # 扩展配置
├── data/
│   └── papers.db       # 研究论文数据
├── plan.md             # 实施方案文档
└── README.md           # 本文档
```

## 设计原则

遵循 plan.md 的核心要求：

1. **不重复实现宿主能力** - 会话、Token、缓存、文件系统全部复用
2. **单扩展注册** - 一个 Tool，三个内部函数
3. **代码量控制** - 核心模块保持在 3000 行以内
4. **层次化设计** - 高层规划 → 中层验证 → 底层执行

## 预期效果

- 代码量 ≈ 1850 行（不含大量 PDDL 示例和文档）
- 复杂任务 Token 消耗减少 50%+
- 成功率提升至 70%+
- 完全无需训练或微调 LLM

## 外部工具支持

### PDDL 求解器（可选）

- [Fast Downward](https://www.fast-downward.org/) - 经典规划求解器
- [VAL](https://github.com/KCL-Planning/VAL) - PDDL 验证器

安装后通过宿主 bash 工具调用。

## 许可证

MIT License