/**
 * 反思器模块 - 分析失败并生成结构化修正建议
 * 复用宿主LLM API和会话记录能力
 */

import type { ExtensionContext } from "@mariozechner/pi-coding-agent";
import {
  ReflectionResult,
  FailureType,
  PDDLPlan,
  ValidationResult,
  ReflectorConfig,
  DEFAULT_REFLECTOR_CONFIG,
} from "./types";
import {
  buildReflectorPrompt,
  parseReflectionResponse,
  classifyFailure,
} from "./prompts";

/**
 * 反思器接口
 */
export interface ReflectorInterface {
  /**
   * 分析失败并生成修正建议
   */
  reflect(
    ctx: ExtensionContext,
    failureInfo: string,
    currentPlan: PDDLPlan,
    validationResult?: ValidationResult,
    iteration?: number
  ): Promise<ReflectionResult>;
}

/**
 * 基于规则的反思器
 * 不依赖LLM，使用规则匹配分析失败
 */
export class RuleBasedReflector implements ReflectorInterface {
  private config: ReflectorConfig;

  constructor(config: Partial<ReflectorConfig> = {}) {
    this.config = { maxSuggestions: 5, ...config };
  }

  /**
   * 基于规则分析失败
   */
  async reflect(
    ctx: ExtensionContext,
    failureInfo: string,
    currentPlan: PDDLPlan,
    validationResult?: ValidationResult,
    iteration?: number
  ): Promise<ReflectionResult> {
    // 确定失败类型
    const failureType = this.classifyFailure(failureInfo, validationResult);

    // 生成建议
    const suggestions = this.generateSuggestions(failureType, failureInfo);

    // 分析根本原因
    const rootCause = this.analyzeRootCause(failureType, failureInfo, currentPlan);

    return {
      failureType,
      rootCause,
      suggestions: suggestions.slice(0, this.config.maxSuggestions),
    };
  }

  /**
   * 分类失败类型
   */
  private classifyFailure(
    failureInfo: string,
    validationResult?: ValidationResult
  ): FailureType {
    // 如果验证结果已提供类型，直接使用
    if (validationResult?.failureType) {
      return validationResult.failureType;
    }

    return classifyFailure(failureInfo);
  }

  /**
   * 生成修正建议
   */
  private generateSuggestions(
    failureType: FailureType,
    failureInfo: string
  ): string[] {
    const suggestionMap: Record<FailureType, string[]> = {
      [FailureType.SYNTAX_ERROR]: [
        "Check parentheses matching in domain and problem definitions",
        "Verify all PDDL keywords are correctly spelled",
        "Ensure :requirements, :types, :predicates are properly declared",
        "Validate action parameter types",
      ],
      [FailureType.PRECONDITION_UNSATISFIED]: [
        "Add necessary facts to :init section of the problem",
        "Reorder actions to ensure preconditions are satisfied",
        "Check if action preconditions reference valid predicates",
        "Verify initial state provides required conditions",
      ],
      [FailureType.EFFECT_MISSING]: [
        "Review action effects for completeness",
        "Add missing effects to achieve goal predicates",
        "Check for effect conflicts or contradictions",
        "Ensure goal predicates are achievable through action effects",
      ],
      [FailureType.GOAL_UNREACHABLE]: [
        "Verify goal predicates are defined in domain",
        "Check if there is a valid path from init to goal",
        "Consider adding more actions to reach goal",
        "Simplify goal to make it achievable",
      ],
      [FailureType.TIMEOUT]: [
        "Reduce the number of objects in the problem",
        "Simplify the domain definition",
        "Use a more efficient planner configuration",
        "Decompose the problem into smaller subproblems",
      ],
      [FailureType.EXECUTION_ERROR]: [
        "Verify the action can be mapped to an executable operation",
        "Check file paths and permissions",
        "Ensure required tools are available",
        "Review the action parameters for correctness",
      ],
      [FailureType.UNKNOWN]: [
        "Review the error message for specific details",
        "Check PDDL syntax with a validator tool",
        "Simplify the planning problem",
        "Try a different planning approach",
      ],
    };

    return suggestionMap[failureType] || suggestionMap[FailureType.UNKNOWN];
  }

  /**
   * 分析根本原因
   */
  private analyzeRootCause(
    failureType: FailureType,
    failureInfo: string,
    plan: PDDLPlan
  ): string {
    const causeMap: Record<FailureType, string> = {
      [FailureType.SYNTAX_ERROR]:
        "PDDL definition contains syntax errors preventing parsing",
      [FailureType.PRECONDITION_UNSATISFIED]:
        "Action preconditions cannot be satisfied in the current state",
      [FailureType.EFFECT_MISSING]:
        "Required effects are not properly defined or conflict with each other",
      [FailureType.GOAL_UNREACHABLE]:
        "The goal state cannot be reached from the initial state with available actions",
      [FailureType.TIMEOUT]:
        "The problem is too complex or the planner needs more time",
      [FailureType.EXECUTION_ERROR]:
        "The generated plan could not be executed successfully",
      [FailureType.UNKNOWN]:
        "Unknown failure occurred during planning",
    };

    let cause = causeMap[failureType] || causeMap[FailureType.UNKNOWN];

    // 添加上下文信息
    if (plan.actions.length > 0) {
      cause += `. Failed during or before action: ${plan.actions[0]}`;
    }

    return cause;
  }
}

/**
 * LLM辅助的反思器
 * 使用宿主LLM API进行深度分析
 */
export class LLMReflector implements ReflectorInterface {
  private config: ReflectorConfig;

  constructor(config: Partial<ReflectorConfig> = {}) {
    this.config = { maxSuggestions: 5, ...config };
  }

  /**
   * 使用LLM分析失败
   * 复用宿主LLM API和会话记录
   */
  async reflect(
    ctx: ExtensionContext,
    failureInfo: string,
    currentPlan: PDDLPlan,
    validationResult?: ValidationResult,
    iteration?: number
  ): Promise<ReflectionResult> {
    // 构建Prompt
    const prompt = buildReflectorPrompt(
      failureInfo,
      currentPlan,
      iteration || 0
    );

    // 调用宿主LLM API（复用缓存）
    // 实际实现需要通过宿主的工具链调用LLM
    // 这里使用规则反思器作为后备
    const ruleReflector = new RuleBasedReflector(this.config);
    const ruleResult = await ruleReflector.reflect(
      ctx,
      failureInfo,
      currentPlan,
      validationResult,
      iteration
    );

    // 如果规则分析给出明确结果，直接返回
    if (ruleResult.failureType !== FailureType.UNKNOWN) {
      return ruleResult;
    }

    // 否则需要LLM辅助（实际实现时通过宿主调用）
    return ruleResult;
  }
}

/**
 * 混合反思器
 * 先尝试规则匹配，失败时使用LLM
 */
export class HybridReflector implements ReflectorInterface {
  private ruleReflector: RuleBasedReflector;
  private llmReflector: LLMReflector;

  constructor(config: Partial<ReflectorConfig> = {}) {
    this.ruleReflector = new RuleBasedReflector(config);
    this.llmReflector = new LLMReflector(config);
  }

  /**
   * 混合策略反思
   */
  async reflect(
    ctx: ExtensionContext,
    failureInfo: string,
    currentPlan: PDDLPlan,
    validationResult?: ValidationResult,
    iteration?: number
  ): Promise<ReflectionResult> {
    // 首先尝试规则匹配
    const ruleResult = await this.ruleReflector.reflect(
      ctx,
      failureInfo,
      currentPlan,
      validationResult,
      iteration
    );

    // 如果规则匹配给出明确结果，直接返回
    if (ruleResult.failureType !== FailureType.UNKNOWN) {
      return ruleResult;
    }

    // 否则尝试LLM辅助
    return await this.llmReflector.reflect(
      ctx,
      failureInfo,
      currentPlan,
      validationResult,
      iteration
    );
  }
}

/**
 * 创建默认反思器
 */
export function createReflector(
  config?: Partial<ReflectorConfig>
): ReflectorInterface {
  return new HybridReflector(config);
}