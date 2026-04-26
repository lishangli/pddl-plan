/**
 * 类型定义 - PDDL规划相关数据结构
 */

// 失败类型枚举
export enum FailureType {
  SYNTAX_ERROR = "syntax_error",
  PRECONDITION_UNSATISFIED = "precondition_unsatisfied",
  EFFECT_MISSING = "effect_missing",
  GOAL_UNREACHABLE = "goal_unreachable",
  TIMEOUT = "timeout",
  EXECUTION_ERROR = "execution_error",
  UNKNOWN = "unknown",
}

// 任务复杂度枚举
export enum TaskComplexity {
  SIMPLE = "simple",    // 简单任务，跳过验证
  MEDIUM = "medium",    // 中等任务，仅语法验证
  COMPLEX = "complex",  // 复杂任务，完整验证
}

// PDDL规划结果
export interface PDDLPlan {
  domain: string;       // PDDL domain定义
  problem: string;      // PDDL problem定义
  actions: string[];    // 动作序列
}

// 验证结果
export interface ValidationResult {
  isValid: boolean;
  failureType?: FailureType;
  errorMessage: string;
  details: Record<string, unknown>;
}

// 反思结果
export interface ReflectionResult {
  failureType: FailureType;
  rootCause: string;
  suggestions: string[];
  modifiedDomain?: string;
  modifiedProblem?: string;
}

// 任务上下文
export interface TaskContext {
  goal: string;                          // 用户目标
  iteration: number;                     // 当前迭代轮次
  maxIterations: number;                 // 最大迭代轮次
  currentPlan?: PDDLPlan;                // 当前规划
  lastReflection?: ReflectionResult;     // 上次反思结果
  complexity: TaskComplexity;            // 任务复杂度
  history: HistoryEntry[];               // 历史记录
}

// 历史记录条目
export interface HistoryEntry {
  phase: string;
  iteration: number;
  data: Record<string, unknown>;
}

// 执行结果
export interface ExecutionResult {
  success: boolean;
  output: string;
  error?: string;
  artifacts: Record<string, string>;
}

// 规划器配置
export interface PlannerConfig {
  maxIterations: number;
  tokenLimit: number;
  solverTimeout: number;
  enableFallback: boolean;
}

// 验证器配置
export interface ValidatorConfig {
  syntaxTimeout: number;
  solverTimeout: number;
  enableSolverCheck: boolean;
}

// 反思器配置
export interface ReflectorConfig {
  maxSuggestions: number;
  llmTemperature?: number;
}

// 默认配置
export const DEFAULT_CONFIG: PlannerConfig = {
  maxIterations: 3,
  tokenLimit: 100000,
  solverTimeout: 5,
  enableFallback: true,
};

export const DEFAULT_VALIDATOR_CONFIG: ValidatorConfig = {
  syntaxTimeout: 2,
  solverTimeout: 5,
  enableSolverCheck: true,
};

export const DEFAULT_REFLECTOR_CONFIG: ReflectorConfig = {
  maxSuggestions: 5,
  llmTemperature: 0.3,
};