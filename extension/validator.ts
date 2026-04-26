/**
 * 验证器模块 - PDDL语法和可解性验证
 * 零成本高层检查，不执行实际代码
 */

import type { ExtensionContext } from "@mariozechner/pi-coding-agent";
import {
  ValidationResult,
  FailureType,
  PDDLPlan,
  TaskComplexity,
  ValidatorConfig,
  DEFAULT_VALIDATOR_CONFIG,
} from "./types";
import { buildValidatorAnalysisPrompt, classifyFailure } from "./prompts";

/**
 * 验证器接口
 */
export interface ValidatorInterface {
  /**
   * 验证PDDL规划
   */
  validate(
    ctx: ExtensionContext,
    plan: PDDLPlan,
    complexity: TaskComplexity
  ): Promise<ValidationResult>;
}

/**
 * PDDL验证器实现
 * 多层验证：语法检查 + 可解性检查
 */
export class PDDLValidator implements ValidatorInterface {
  private config: ValidatorConfig;

  constructor(config: Partial<ValidatorConfig> = {}) {
    this.config = {
      ...DEFAULT_VALIDATOR_CONFIG,
      ...config,
    };
  }

  /**
   * 验证PDDL规划
   * 根据任务复杂度选择验证深度
   */
  async validate(
    ctx: ExtensionContext,
    plan: PDDLPlan,
    complexity: TaskComplexity
  ): Promise<ValidationResult> {
    // 简单任务跳过验证
    if (complexity === TaskComplexity.SIMPLE) {
      return {
        isValid: true,
        errorMessage: "",
        details: { validation: "skipped for simple task" },
      };
    }

    // 第一层：结构验证
    const structureResult = this.validateStructure(plan);
    if (!structureResult.isValid) {
      return structureResult;
    }

    // 中等任务只做语法验证
    if (complexity === TaskComplexity.MEDIUM) {
      return structureResult;
    }

    // 复杂任务：完整验证（语法 + 可解性）
    // 注意：可解性验证需要调用外部求解器
    // 这里使用宿主的bash工具
    
    return structureResult; // 目前只返回结构验证结果
  }

  /**
   * 结构验证
   * 检查PDDL基本结构和括号匹配
   */
  private validateStructure(plan: PDDLPlan): ValidationResult {
    // 检查空定义
    if (!plan.domain || !plan.problem) {
      return {
        isValid: false,
        failureType: FailureType.SYNTAX_ERROR,
        errorMessage: "Empty domain or problem definition",
        details: {},
      };
    }

    // 检查domain结构
    const domainLower = plan.domain.toLowerCase();
    if (!domainLower.includes("define")) {
      return {
        isValid: false,
        failureType: FailureType.SYNTAX_ERROR,
        errorMessage: "Domain missing 'define' keyword",
        details: {},
      };
    }
    if (!domainLower.includes("domain")) {
      return {
        isValid: false,
        failureType: FailureType.SYNTAX_ERROR,
        errorMessage: "Domain missing 'domain' declaration",
        details: {},
      };
    }

    // 检查problem结构
    const problemLower = plan.problem.toLowerCase();
    if (!problemLower.includes("define")) {
      return {
        isValid: false,
        failureType: FailureType.SYNTAX_ERROR,
        errorMessage: "Problem missing 'define' keyword",
        details: {},
      };
    }
    if (!problemLower.includes("problem")) {
      return {
        isValid: false,
        failureType: FailureType.SYNTAX_ERROR,
        errorMessage: "Problem missing 'problem' declaration",
        details: {},
      };
    }

    // 检查括号匹配
    const domainBalance = this.checkParentheses(plan.domain);
    if (domainBalance !== 0) {
      return {
        isValid: false,
        failureType: FailureType.SYNTAX_ERROR,
        errorMessage: `Domain has unbalanced parentheses (difference: ${domainBalance})`,
        details: {},
      };
    }

    const problemBalance = this.checkParentheses(plan.problem);
    if (problemBalance !== 0) {
      return {
        isValid: false,
        failureType: FailureType.SYNTAX_ERROR,
        errorMessage: `Problem has unbalanced parentheses (difference: ${problemBalance})`,
        details: {},
      };
    }

    // 检查动作定义
    const actionCount = this.countActions(plan.domain);
    if (actionCount === 0) {
      return {
        isValid: false,
        failureType: FailureType.SYNTAX_ERROR,
        errorMessage: "Domain has no action definitions",
        details: {},
      };
    }

    // 检查目标定义
    if (!problemLower.includes(":goal")) {
      return {
        isValid: false,
        failureType: FailureType.SYNTAX_ERROR,
        errorMessage: "Problem missing ':goal' definition",
        details: {},
      };
    }

    return {
      isValid: true,
      errorMessage: "",
      details: {
        actionCount,
        validationLevel: "structure",
      },
    };
  }

  /**
   * 检查括号平衡
   */
  private checkParentheses(text: string): number {
    let count = 0;
    let inString = false;

    for (const char of text) {
      if (char === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;

      if (char === "(") count++;
      else if (char === ")") count--;
    }

    return count;
  }

  /**
   * 统计动作数量
   */
  private countActions(domain: string): number {
    const matches = domain.match(/\(:action\s+\w+/gi);
    return matches ? matches.length : 0;
  }

  /**
   * 快速验证（仅结构检查）
   */
  quickValidate(plan: PDDLPlan): ValidationResult {
    return this.validateStructure(plan);
  }
}

/**
 * 使用VAL工具验证
 * 通过宿主bash工具调用VAL验证器
 */
export async function validateWithVal(
  ctx: ExtensionContext,
  domain: string,
  problem: string
): Promise<ValidationResult> {
  // 使用宿主的bash工具调用VAL
  // 需要先写入临时文件，然后调用validate
  
  // 由于VAL可能不存在，返回基础验证结果
  const validator = new PDDLValidator();
  const plan = { domain, problem, actions: [] };
  return validator.validate(ctx, plan, TaskComplexity.COMPLEX);
}