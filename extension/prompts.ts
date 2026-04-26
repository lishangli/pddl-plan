/**
 * Prompt模板 - 集中管理所有LLM Prompt
 */

import { FailureType, PDDLPlan, TaskComplexity } from "./types";

// PDDL示例模板
export const PDDL_EXAMPLES = {
  file_operations: {
    domain: `(define (domain file-operations)
  (:requirements :strips :typing)
  (:types file directory)
  (:predicates
    (file-exists ?f - file)
    (in-directory ?f - file ?d - directory)
    (has-content ?f - file)
  )
  (:action create-file
    :parameters (?f - file ?d - directory)
    :precondition (not (file-exists ?f))
    :effect (and (file-exists ?f) (in-directory ?f ?d))
  )
  (:action write-to-file
    :parameters (?f - file)
    :precondition (file-exists ?f)
    :effect (has-content ?f)
  )
)`,
    problem: `(define (problem create-hello)
  (:domain file-operations)
  (:objects hello.txt - file src - directory)
  (:init)
  (:goal (and (file-exists hello.txt) (has-content hello.txt)))
)`,
    actions: ["create-file hello.txt src", "write-to-file hello.txt"],
  },

  code_modification: {
    domain: `(define (domain code-operations)
  (:requirements :strips :typing)
  (:types file function)
  (:predicates
    (file-exists ?f - file)
    (function-defined ?fn - function ?f - file)
    (bug-fixed ?fn - function)
    (tests-pass ?fn - function)
  )
  (:action identify-function
    :parameters (?fn - function ?f - file)
    :precondition (file-exists ?f)
    :effect (function-defined ?fn ?f)
  )
  (:action fix-bug
    :parameters (?fn - function)
    :precondition (function-defined ?fn ?f)
    :effect (bug-fixed ?fn)
  )
  (:action run-tests
    :parameters (?fn - function)
    :precondition (bug-fixed ?fn)
    :effect (tests-pass ?fn)
  )
)`,
    problem: `(define (problem fix-code)
  (:domain code-operations)
  (:objects main.py - file calculate - function)
  (:init (file-exists main.py))
  (:goal (tests-pass calculate))
)`,
    actions: ["identify-function calculate main.py", "fix-bug calculate", "run-tests calculate"],
  },
};

/**
 * 规划器Prompt
 */
export function buildPlannerPrompt(
  goal: string,
  previousPlan?: PDDLPlan,
  reflection?: string
): string {
  const exampleDomain = PDDL_EXAMPLES.file_operations.domain;
  const exampleProblem = PDDL_EXAMPLES.file_operations.problem;

  let prompt = `You are a PDDL planning expert. Generate a valid PDDL domain and problem definition for the given goal.

## PDDL Example

Domain:
${exampleDomain}

Problem:
${exampleProblem}

## Current Task

Goal: ${goal}

`;

  if (previousPlan && reflection) {
    prompt += `## Previous Attempt (needs revision)

Domain:
${previousPlan.domain.slice(0, 500)}...

Problem:
${previousPlan.problem.slice(0, 500)}...

## Reflection Feedback

${reflection}

Please revise the PDDL definitions based on this feedback.
`;
  } else {
    prompt += `## Instructions

1. Analyze the goal to identify required operations
2. Define appropriate types and predicates
3. Create actions with proper preconditions and effects
4. Define the problem with objects, initial state, and goals
5. Keep the domain minimal but sufficient for the goal

`;
  }

  prompt += `## Output Format

Output your response in this exact format:

DOMAIN: 
(define (domain your-domain-name)
  ...your domain definition...
)

PROBLEM:
(define (problem your-problem-name)
  ...your problem definition...
)

ACTIONS:
action-name param1 param2
action-name param1
...

Begin now:`;

  return prompt;
}

/**
 * 验证器Prompt (LLM辅助分析)
 */
export function buildValidatorAnalysisPrompt(
  domain: string,
  problem: string
): string {
  return `Analyze this PDDL for potential issues:

Domain:
${domain.slice(0, 800)}

Problem:
${problem.slice(0, 800)}

Check for:
1. Syntax errors (parentheses, keywords)
2. Type consistency
3. Predicate usage
4. Action feasibility
5. Goal reachability

List any errors found. If no errors, respond "VALID".`;
}

/**
 * 反思器Prompt
 */
export function buildReflectorPrompt(
  failureInfo: string,
  currentPlan: PDDLPlan,
  iteration: number
): string {
  return `Analyze this planning failure and provide structured suggestions.

## Failure Information

${failureInfo}

## Current Plan Summary

Domain has ${currentPlan.domain.split("\n").length} lines with ${countActions(currentPlan.domain)} actions.
Problem has ${currentPlan.problem.split("\n").length} lines.
Action sequence: ${currentPlan.actions.length} actions planned.

Iteration: ${iteration}

## Output Format

Provide your analysis as JSON:
{
  "failure_type": "syntax_error|precondition_unsatisfied|effect_missing|goal_unreachable|timeout|execution_error|unknown",
  "root_cause": "Detailed explanation of why the failure occurred",
  "suggestions": ["Specific actionable suggestion 1", "Specific actionable suggestion 2"],
  "modified_domain": "Corrected domain if applicable (optional)",
  "modified_problem": "Corrected problem if applicable (optional)"
}

Be specific and actionable. Focus on the most likely cause.`;
}

/**
 * 任务复杂度评估Prompt
 */
export function buildComplexityPrompt(goal: string): string {
  return `Assess the complexity of this task:

Task: ${goal}

Complexity levels:
- simple: Single operation, straightforward (e.g., "create a file", "fix one line")
- medium: Multiple steps but well-defined (e.g., "refactor a function", "add a feature")
- complex: Multi-file, uncertain steps, requires planning (e.g., "implement authentication system")

Respond with exactly one word: simple, medium, or complex`;
}

/**
 * ReAct降级Prompt
 */
export function buildFallbackPrompt(goal: string, contextSummary: string): string {
  return `The PDDL planning approach has reached its limit. Solve this task directly using step-by-step reasoning.

Previous context:
${contextSummary}

User Goal: ${goal}

Provide a clear, step-by-step solution. For each step, specify:
1. What action to take
2. What tool to use (bash, write, edit, read)
3. Expected outcome

Begin with the simplest approach.`;
}

// 辅助函数

function countActions(domain: string): number {
  const matches = domain.match(/\(:action\s+\w+/gi);
  return matches ? matches.length : 0;
}

/**
 * 解析LLM返回的PDDL响应
 */
export function parsePDDLResponse(response: string): PDDLPlan {
  const result: PDDLPlan = {
    domain: "",
    problem: "",
    actions: [],
  };

  const lines = response.split("\n");
  let currentSection: "domain" | "problem" | "actions" | null = null;
  const content: string[] = [];

  for (const line of lines) {
    const upper = line.toUpperCase().trim();

    if (upper.startsWith("DOMAIN:")) {
      if (currentSection === "domain") result.domain = content.join("\n").trim();
      currentSection = "domain";
      content.length = 0;
      const afterColon = line.split(":")[1]?.trim();
      if (afterColon) content.push(afterColon);
    } else if (upper.startsWith("PROBLEM:")) {
      if (currentSection === "domain") result.domain = content.join("\n").trim();
      currentSection = "problem";
      content.length = 0;
      const afterColon = line.split(":")[1]?.trim();
      if (afterColon) content.push(afterColon);
    } else if (upper.startsWith("ACTIONS:")) {
      if (currentSection === "problem") result.problem = content.join("\n").trim();
      currentSection = "actions";
      content.length = 0;
    } else if (currentSection) {
      if (currentSection === "actions") {
        const action = line.trim();
        if (action && !action.startsWith("#") && !action.startsWith("//")) {
          result.actions.push(action);
        }
      } else {
        content.push(line);
      }
    }
  }

  // 处理最后一个section
  if (currentSection === "domain") {
    result.domain = content.join("\n").trim();
  } else if (currentSection === "problem") {
    result.problem = content.join("\n").trim();
  }

  return result;
}

/**
 * 解析反思JSON响应
 */
export function parseReflectionResponse(response: string): {
  failure_type: string;
  root_cause: string;
  suggestions: string[];
  modified_domain?: string;
  modified_problem?: string;
} {
  try {
    const jsonStart = response.indexOf("{");
    const jsonEnd = response.lastIndexOf("}") + 1;

    if (jsonStart >= 0 && jsonEnd > jsonStart) {
      const jsonStr = response.slice(jsonStart, jsonEnd);
      return JSON.parse(jsonStr);
    }
  } catch {
    // 解析失败
  }

  return {
    failure_type: "unknown",
    root_cause: response,
    suggestions: ["Unable to parse structured response"],
  };
}

/**
 * 任务复杂度关键词匹配
 */
export function assessComplexityByKeywords(goal: string): TaskComplexity {
  const goalLower = goal.toLowerCase();

  // 简单任务关键词
  const simpleKeywords = [
    "create a file",
    "write a file",
    "delete",
    "rename",
    "fix one line",
    "change a value",
    "hello world",
    "print",
    "echo",
  ];

  // 复杂任务关键词
  const complexKeywords = [
    "implement",
    "refactor",
    "architecture",
    "system",
    "multiple files",
    "integrate",
    "design",
    "authentication",
    "database",
    "api",
    "microservice",
  ];

  if (simpleKeywords.some((kw) => goalLower.includes(kw))) {
    return TaskComplexity.SIMPLE;
  }

  if (complexKeywords.some((kw) => goalLower.includes(kw))) {
    return TaskComplexity.COMPLEX;
  }

  // 基于长度启发式
  const wordCount = goal.split(/\s+/).length;
  if (wordCount < 10) return TaskComplexity.SIMPLE;
  if (wordCount < 30) return TaskComplexity.MEDIUM;
  return TaskComplexity.COMPLEX;
}

/**
 * 失败类型分类
 */
export function classifyFailure(errorMessage: string): FailureType {
  const errorLower = errorMessage.toLowerCase();

  if (
    errorLower.includes("syntax") ||
    errorLower.includes("parse") ||
    errorLower.includes("unexpected")
  ) {
    return FailureType.SYNTAX_ERROR;
  }

  if (
    errorLower.includes("precondition") ||
    errorLower.includes("not satisfied") ||
    errorLower.includes("not true")
  ) {
    return FailureType.PRECONDITION_UNSATISFIED;
  }

  if (
    errorLower.includes("goal") ||
    errorLower.includes("unreachable") ||
    errorLower.includes("no solution")
  ) {
    return FailureType.GOAL_UNREACHABLE;
  }

  if (errorLower.includes("timeout") || errorLower.includes("timed out")) {
    return FailureType.TIMEOUT;
  }

  if (
    errorLower.includes("execution") ||
    errorLower.includes("failed to execute")
  ) {
    return FailureType.EXECUTION_ERROR;
  }

  return FailureType.UNKNOWN;
}