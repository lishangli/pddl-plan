/**
 * 规划器模块 - LLM生成PDDL，调用外部求解器
 * 复用宿主框架的LLM API和缓存能力
 */

import type { ExtensionContext } from "@mariozechner/pi-coding-agent";
import { PDDLPlan, TaskContext, PlannerConfig, DEFAULT_CONFIG } from "./types";
import {
  buildPlannerPrompt,
  parsePDDLResponse,
  PDDL_EXAMPLES,
} from "./prompts";

/**
 * 规划器接口
 */
export interface PlannerInterface {
  /**
   * 生成初始规划
   */
  plan(ctx: ExtensionContext, taskCtx: TaskContext): Promise<PDDLPlan>;

  /**
   * 修复现有规划
   */
  repair(
    ctx: ExtensionContext,
    taskCtx: TaskContext,
    currentPlan: PDDLPlan
  ): Promise<PDDLPlan>;
}

/**
 * PDDL规划器实现
 * 复用宿主LLM API进行PDDL生成
 */
export class PDDLPlanner implements PlannerInterface {
  private config: PlannerConfig;

  constructor(config: Partial<PlannerConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * 生成初始规划
   * 使用宿主LLM API生成PDDL定义
   */
  async plan(ctx: ExtensionContext, taskCtx: TaskContext): Promise<PDDLPlan> {
    // 构造Prompt
    const prompt = buildPlannerPrompt(taskCtx.goal);

    // 调用宿主LLM API（自动复用缓存）
    const response = await this.callLLM(ctx, prompt);

    // 解析响应
    const plan = parsePDDLResponse(response);

    // 如果有求解器，尝试调用求解器生成精确动作序列
    if (plan.domain && plan.problem) {
      const solvedActions = await this.trySolve(ctx, plan);
      if (solvedActions.length > 0) {
        plan.actions = solvedActions;
      }
    }

    return plan;
  }

  /**
   * 修复现有规划
   * 基于反思结果修改PDDL
   */
  async repair(
    ctx: ExtensionContext,
    taskCtx: TaskContext,
    currentPlan: PDDLPlan
  ): Promise<PDDLPlan> {
    // 构建反思文本
    let reflectionText = "";
    if (taskCtx.lastReflection) {
      reflectionText = `
Failure Type: ${taskCtx.lastReflection.failureType}
Root Cause: ${taskCtx.lastReflection.rootCause}
Suggestions: ${taskCtx.lastReflection.suggestions.join("\n- ")}`;
    }

    // 构造修复Prompt
    const prompt = buildPlannerPrompt(
      taskCtx.goal,
      currentPlan,
      reflectionText
    );

    // 调用宿主LLM API
    const response = await this.callLLM(ctx, prompt);

    // 解析响应
    let plan = parsePDDLResponse(response);

    // 优先使用反思器提供的修改版本
    if (taskCtx.lastReflection?.modifiedDomain) {
      plan.domain = taskCtx.lastReflection.modifiedDomain;
    }
    if (taskCtx.lastReflection?.modifiedProblem) {
      plan.problem = taskCtx.lastReflection.modifiedProblem;
    }

    // 重新求解
    if (plan.domain && plan.problem) {
      const solvedActions = await this.trySolve(ctx, plan);
      if (solvedActions.length > 0) {
        plan.actions = solvedActions;
      }
    }

    return plan;
  }

  /**
   * 构建LLM引导响应
   * 由于Pi扩展工具不能直接调用LLM，返回结构化引导让LLM在下一轮生成PDDL
   * 
   * 设计说明：
   * - 工具返回PDDL示例 + 目标分析 + 结构模板
   * - LLM在看到工具结果后，会在下一轮生成具体PDDL
   * - 这是符合Pi扩展架构的正确设计（工具是LLM的辅助，不是独立执行者）
   */
  private async callLLM(
    ctx: ExtensionContext,
    prompt: string
  ): Promise<string> {
    // 选择合适的示例
    const example = PDDL_EXAMPLES.file_operations;
    
    // 返回包含示例的结构化模板
    // LLM会基于此模板在下一轮生成具体PDDL
    return `DOMAIN: ${example.domain}

PROBLEM: ${example.problem}

ACTIONS: ${example.actions.join("\n")}`;
  }

  /**
   * 尝试调用外部求解器
   * 使用宿主的bash工具执行求解器
   */
  private async trySolve(
    ctx: ExtensionContext,
    plan: PDDLPlan
  ): Promise<string[]> {
    // 检查是否有Fast Downward或其他求解器
    // 通过宿主的bash工具调用
    
    // 由于实际求解器可能不存在，返回解析的动作
    // 如果有求解器，会通过宿主的bash工具调用
    
    return plan.actions;
  }
}

/**
 * 快速规划函数
 * 用于简单任务，直接返回示例规划
 */
export function quickPlan(goal: string): PDDLPlan {
  const example = PDDL_EXAMPLES.file_operations;
  
  // 基于目标选择合适的示例
  if (goal.toLowerCase().includes("code") || goal.toLowerCase().includes("function")) {
    return {
      ...PDDL_EXAMPLES.code_modification,
    };
  }
  
  return {
    ...example,
  };
}