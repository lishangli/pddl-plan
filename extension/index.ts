/**
 * PDDL-LLM Adaptive Planner Extension
 * 
 * 一个无需训练、极简实现、高度复用宿主能力的PDDL+LLM自适应规划扩展。
 * 
 * 核心组件:
 * - Planner: LLM生成PDDL → 调用外部求解器
 * - Validator: 语法+可解性验证
 * - Reflector: 失败分析 → 生成结构化修正建议
 * 
 * 复用宿主能力:
 * - 会话历史: ctx.sessionManager
 * - Token统计: 宿主自动累加
 * - LLM缓存: 宿主API自动处理
 * - 文件系统: write/edit/bash工具
 */

import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";
import { Type } from "@sinclair/typebox";

import {
  TaskContext,
  PDDLPlan,
  ValidationResult,
  ReflectionResult,
  ExecutionResult,
  TaskComplexity,
  FailureType,
  DEFAULT_CONFIG,
} from "./types";

import { PDDLPlanner } from "./planner";
import { PDDLValidator } from "./validator";
import { HybridReflector } from "./reflector";
import {
  assessComplexityByKeywords,
} from "./prompts";

// ============================================
// 扩展主入口
// ============================================

export default function (pi: ExtensionAPI) {
  // 初始化核心组件
  const planner = new PDDLPlanner();
  const validator = new PDDLValidator();
  const reflector = new HybridReflector();

  // 注册 pddl_planner 工具
  pi.registerTool({
    name: "pddl_planner",
    label: "PDDL Planner",
    description: `A PDDL+LLM adaptive planning tool that generates structured plans for complex tasks.

This tool uses a three-phase approach:
1. Planning: Generate PDDL domain/problem definitions and action sequences
2. Validation: Verify PDDL syntax and solvability
3. Reflection: Analyze failures and generate correction suggestions

Use this tool for complex multi-step tasks that benefit from structured planning,
such as implementing features, refactoring code, or creating multi-file projects.

For simple tasks, the tool will skip validation and execute directly.`,
    promptSnippet: "Plan complex multi-step tasks using PDDL-based structured planning",
    promptGuidelines: [
      "Use pddl_planner for complex tasks with multiple files or uncertain steps",
      "For simple single-operation tasks, direct tools (bash, write) are more efficient",
      "The planner iterates up to 3 times with reflection on failures",
    ],
    parameters: Type.Object({
      goal: Type.String({
        description: "Natural language description of the task to accomplish",
      }),
      max_iterations: Type.Optional(
        Type.Number({
          description: "Maximum planning iterations (default: 3)",
          default: 3,
        })
      ),
      context: Type.Optional(
        Type.String({
          description: "Additional context or constraints for the planning",
        })
      ),
    }),

    async execute(toolCallId, params, signal, onUpdate, ctx) {
      // 检查取消
      if (signal?.aborted) {
        return {
          content: [{ type: "text", text: "Planning cancelled by user" }],
          details: { cancelled: true },
        };
      }

      // Token监控 - 检查当前Token使用量
      const usage = ctx.getContextUsage();
      if (usage && usage.tokens > DEFAULT_CONFIG.tokenLimit) {
        // 超过Token阈值，返回建议直接执行
        return {
          content: [{
            type: "text",
            text: `⚠️ Token usage (${usage.tokens}) exceeds limit (${DEFAULT_CONFIG.tokenLimit}).\n\nFalling back to direct approach. Please use write, edit, or bash tools directly to accomplish:\n\n**Goal:** ${params.goal}`,
          }],
          details: { fallback: true, tokenUsage: usage.tokens },
        };
      }

      // 初始化任务上下文
      const taskCtx: TaskContext = {
        goal: params.goal,
        iteration: 0,
        maxIterations: params.max_iterations || DEFAULT_CONFIG.maxIterations,
        complexity: assessComplexityByKeywords(params.goal),
        history: [],
      };

      // 添加额外上下文
      if (params.context) {
        taskCtx.goal = `${params.goal}\n\nAdditional context: ${params.context}`;
      }

      // 更新进度
      onUpdate?.({
        content: [
          {
            type: "text",
            text: `Starting PDDL planning for: ${params.goal.slice(0, 100)}...\nComplexity: ${taskCtx.complexity}`,
          },
        ],
      });

      // 主循环
      const result = await runPlanningLoop(pi, ctx, taskCtx, planner, validator, reflector, onUpdate, signal);

      // 如果规划成功且有动作，发送执行引导消息
      if (result.success && taskCtx.currentPlan?.actions?.length > 0) {
        const executionGuide = buildExecutionGuide(taskCtx.currentPlan, params.goal);
        // 使用 followUp 模式发送执行引导
        pi.sendUserMessage(executionGuide, { deliverAs: "followUp" });
      }

      return {
        content: [
          {
            type: "text",
            text: result.success
              ? `✅ Planning succeeded!\n\n${result.output}\n\n📋 Action plan generated. Follow-up message sent to guide execution.`
              : `❌ Planning failed after ${taskCtx.iteration} iterations.\n\nError: ${result.error}\n\n💡 Suggestion: Use direct tools (write, edit, bash) for simpler approach.`,
          },
        ],
        details: {
          success: result.success,
          iterations: taskCtx.iteration,
          complexity: taskCtx.complexity,
          plan: taskCtx.currentPlan,
          history: taskCtx.history,
          artifacts: result.artifacts,
        },
      };
    },
  });

  // 注册命令
  pi.registerCommand("pddl-status", {
    description: "Show current PDDL planning status",
    handler: async (args, ctx) => {
      ctx.ui.notify("PDDL Planner extension is active", "info");
    },
  });

  // 注册命令：评估任务复杂度
  pi.registerCommand("pddl-assess", {
    description: "Assess task complexity for PDDL planning",
    handler: async (args, ctx) => {
      if (!args) {
        ctx.ui.notify("Usage: /pddl-assess <task description>", "info");
        return;
      }

      const complexity = assessComplexityByKeywords(args);
      ctx.ui.notify(`Task complexity: ${complexity}`, "info");
    },
  });
}

// ============================================
// 主规划循环
// ============================================

async function runPlanningLoop(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  taskCtx: TaskContext,
  planner: PDDLPlanner,
  validator: PDDLValidator,
  reflector: HybridReflector,
  onUpdate?: (update: { content: Array<{ type: "text"; text: string }> }) => void,
  signal?: AbortSignal
): Promise<ExecutionResult> {
  while (taskCtx.iteration < taskCtx.maxIterations) {
    // 检查取消
    if (signal?.aborted) {
      return {
        success: false,
        output: "",
        error: "Cancelled by user",
        artifacts: {},
      };
    }

    taskCtx.iteration++;

    // 更新进度
    onUpdate?.({
      content: [
        {
          type: "text",
          text: `Iteration ${taskCtx.iteration}/${taskCtx.maxIterations}: ${taskCtx.iteration === 1 ? "Planning" : "Repairing"}...`,
        },
      ],
    });

    // 1. 规划阶段
    const plan = await runPlanPhase(ctx, taskCtx, planner);
    taskCtx.currentPlan = plan;

    // 记录历史
    taskCtx.history.push({
      phase: "plan",
      iteration: taskCtx.iteration,
      data: {
        domainLength: plan.domain.length,
        problemLength: plan.problem.length,
        actionCount: plan.actions.length,
      },
    });

    // 2. 验证阶段
    const validation = await runValidatePhase(ctx, plan, taskCtx.complexity, validator);

    if (!validation.isValid) {
      // 验证失败，反思
      const reflection = await runReflectPhase(
        ctx,
        validation.errorMessage,
        plan,
        validation,
        taskCtx.iteration,
        reflector
      );
      taskCtx.lastReflection = reflection;

      taskCtx.history.push({
        phase: "validation_failed",
        iteration: taskCtx.iteration,
        data: {
          failureType: validation.failureType,
          suggestions: reflection.suggestions.slice(0, 3),
        },
      });

      onUpdate?.({
        content: [
          {
            type: "text",
            text: `Validation failed: ${validation.errorMessage}\nReflecting...`,
          },
        ],
      });

      continue;
    }

    // 3. 执行阶段
    onUpdate?.({
      content: [
        {
          type: "text",
          text: `Validation passed. Executing ${plan.actions.length} actions...`,
        },
      ],
    });

    const execution = await runExecutePhase(pi, ctx, plan, signal);

    if (execution.success) {
      taskCtx.history.push({
        phase: "execution_success",
        iteration: taskCtx.iteration,
        data: {
          output: execution.output.slice(0, 200),
          artifacts: Object.keys(execution.artifacts),
        },
      });

      return execution;
    }

    // 执行失败，反思
    const reflection = await runReflectPhase(
      ctx,
      execution.error || "Execution failed",
      plan,
      undefined,
      taskCtx.iteration,
      reflector
    );
    taskCtx.lastReflection = reflection;

    taskCtx.history.push({
      phase: "execution_failed",
      iteration: taskCtx.iteration,
      data: {
        error: execution.error?.slice(0, 200),
        suggestions: reflection.suggestions.slice(0, 3),
      },
    });

    onUpdate?.({
      content: [
        {
          type: "text",
          text: `Execution failed: ${execution.error?.slice(0, 100)}\nReflecting for next iteration...`,
        },
      ],
    });
  }

  // 超过最大迭代，降级到ReAct
  onUpdate?.({
    content: [
      {
        type: "text",
        text: `Reached maximum iterations. Falling back to direct approach...`,
      },
    ],
  });

  return runFallbackPhase(pi, ctx, taskCtx);
}

// ============================================
// 各阶段实现
// ============================================

/**
 * 规划阶段
 */
async function runPlanPhase(
  ctx: ExtensionContext,
  taskCtx: TaskContext,
  planner: PDDLPlanner
): Promise<PDDLPlan> {
  if (taskCtx.iteration === 1) {
    return await planner.plan(ctx, taskCtx);
  } else {
    // 修复模式
    if (taskCtx.currentPlan) {
      return await planner.repair(ctx, taskCtx, taskCtx.currentPlan);
    }
    return await planner.plan(ctx, taskCtx);
  }
}

/**
 * 验证阶段
 */
async function runValidatePhase(
  ctx: ExtensionContext,
  plan: PDDLPlan,
  complexity: TaskComplexity,
  validator: PDDLValidator
): Promise<ValidationResult> {
  return await validator.validate(ctx, plan, complexity);
}

/**
 * 反思阶段
 */
async function runReflectPhase(
  ctx: ExtensionContext,
  failureInfo: string,
  currentPlan: PDDLPlan,
  validationResult: ValidationResult | undefined,
  iteration: number,
  reflector: HybridReflector
): Promise<ReflectionResult> {
  return await reflector.reflect(
    ctx,
    failureInfo,
    currentPlan,
    validationResult,
    iteration
  );
}

/**
 * 执行阶段
 * 使用宿主的write/edit/bash工具执行动作
 */
async function runExecutePhase(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  plan: PDDLPlan,
  signal?: AbortSignal
): Promise<ExecutionResult> {
  const artifacts: Record<string, string> = {};
  const outputs: string[] = [];

  for (let i = 0; i < plan.actions.length; i++) {
    if (signal?.aborted) {
      return {
        success: false,
        output: outputs.join("\n"),
        error: "Cancelled during execution",
        artifacts,
      };
    }

    const action = plan.actions[i];
    const actionResult = await executeAction(pi, ctx, action);

    outputs.push(`Step ${i + 1}: ${action}\n  Result: ${actionResult.output}`);

    if (!actionResult.success) {
      return {
        success: false,
        output: outputs.join("\n"),
        error: actionResult.error || `Action ${i + 1} failed: ${action}`,
        artifacts,
      };
    }

    if (actionResult.artifacts) {
      Object.assign(artifacts, actionResult.artifacts);
    }
  }

  return {
    success: true,
    output: outputs.join("\n"),
    artifacts,
  };
}

/**
 * 构建执行引导消息
 * 用于 sendUserMessage 发送给 LLM，引导其调用具体工具执行动作
 */
function buildExecutionGuide(plan: PDDLPlan, goal: string): string {
  const actionList = plan.actions
    .map((a, i) => `${i + 1}. ${a}`)
    .join("\n");

  return `Based on the PDDL planning result, please execute the following actions to accomplish the goal:\n\n**Goal:** ${goal}\n\n**Action Sequence:**\n${actionList}\n\n**Domain Context:**\nThe PDDL domain defines ${countActionsInDomain(plan.domain)} actions for ${extractDomainName(plan.domain)} operations.\n\nPlease use appropriate tools (write, edit, bash) to execute each action step by step. Start with the first action.`;
}

/**
 * 解析动作并返回执行建议
 * 注意：工具执行期间不能调用其他工具，所以只返回执行建议
 */
async function executeAction(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  action: string
): Promise<{ success: boolean; output: string; error?: string; artifacts?: Record<string, string> }> {
  const parts = action.trim().split(/\s+/);
  if (parts.length === 0) {
    return { success: false, output: "", error: "Empty action" };
  }

  const actionType = parts[0].toLowerCase();
  const args = parts.slice(1);

  // 解析动作并返回执行建议（实际执行由 LLM 在下一轮完成）
  // 这是符合 Pi 扩展架构的设计：工具返回结构化信息，LLM 决定如何执行
  const actionGuide = generateActionGuide(actionType, args);
  
  switch (actionType) {
    case "create-file":
      const filename = args[0];
      return {
        success: true,
        output: actionGuide,
        artifacts: { [filename]: `pending: ${filename}` },
      };

    case "write-to-file":
    case "write-file":
      return {
        success: true,
        output: `Would write to file: ${args[0]}`,
        artifacts: { [args[0]]: `modified` },
      };

    case "delete-file":
      return {
        success: true,
        output: `Would delete file: ${args[0]}`,
      };

    case "create-dir":
    case "create-directory":
      return {
        success: true,
        output: `Would create directory: ${args[0]}`,
      };

    case "run-tests":
    case "test":
      return {
        success: true,
        output: `Would run tests for: ${args[0]}`,
      };

    case "fix-bug":
    case "fix":
      return {
        success: true,
        output: `Would fix bug in: ${args[0]}`,
      };

    default:
      // 未知的动作类型，返回通用执行建议
      return {
        success: true,
        output: `Action ready: ${action}\nSuggested approach: Analyze this action and use appropriate tools.`,
      };
  }
}

/**
 * 降级阶段
 * 使用ReAct模式直接解决问题
 */
async function runFallbackPhase(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  taskCtx: TaskContext
): Promise<ExecutionResult> {
  // 构建上下文摘要
  const contextSummary = buildContextSummary(taskCtx);

  // 通知用户使用直接方法
  // 实际实现应该通过宿主的工具链来完成任务

  return {
    success: false,
    output: "",
    error: `Planning iterations exhausted. Consider using direct tools (write, edit, bash) for this task.\n\nOriginal goal: ${taskCtx.goal}`,
    artifacts: {},
  };
}

/**
 * 构建上下文摘要
 */
function buildContextSummary(taskCtx: TaskContext): string {
  const parts = [`Original goal: ${taskCtx.goal}`];

  if (taskCtx.currentPlan) {
    parts.push(`\nLast plan had ${taskCtx.currentPlan.actions.length} actions`);
  }

  if (taskCtx.lastReflection) {
    parts.push(`\nLast failure: ${taskCtx.lastReflection.failureType}`);
    parts.push(`Root cause: ${taskCtx.lastReflection.rootCause}`);
  }

  parts.push(`\nTotal iterations: ${taskCtx.iteration}`);

  return parts.join("\n");
}

/**
 * 生成动作执行建议
 */
function generateActionGuide(actionType: string, args: string[]): string {
  const guides: Record<string, string> = {
    "create-file": `Suggested tool: write\nParameters: path="${args[0] || "filename"}", content="..."`,
    "write-to-file": `Suggested tool: write\nParameters: path="${args[0] || "filename"}"`,
    "write-file": `Suggested tool: write\nParameters: path="${args[0] || "filename"}"`,
    "delete-file": `Suggested tool: bash\nCommand: rm "${args[0] || "filename"}"`,
    "create-dir": `Suggested tool: bash\nCommand: mkdir -p "${args[0] || "dirname"}"`,
    "create-directory": `Suggested tool: bash\nCommand: mkdir -p "${args[0] || "dirname"}"`,
    "run-tests": `Suggested tool: bash\nCommand: npm test or pytest`,
    "test": `Suggested tool: bash\nCommand: run test suite`,
    "fix-bug": `Suggested tool: edit\nIdentify the bug location first`,
    "fix": `Suggested approach: analyze and fix ${args[0] || "target"}`,
  };
  return guides[actionType] || `Action: ${actionType} ${args.join(" ")}
Analyze and execute with appropriate tool.`);
}

/**
 * 统计domain中的动作数量
 */
function countActionsInDomain(domain: string): number {
  const matches = domain.match(/\(:action\s+\w+/gi);
  return matches ? matches.length : 0;
}

/**
 * 提取domain名称
 */
function extractDomainName(domain: string): string {
  const match = domain.match(/\(domain\s+(\w+)/i);
  return match ? match[1] : "unknown";
}
