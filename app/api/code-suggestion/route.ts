import { type NextRequest, NextResponse } from "next/server"
import { buildAIServiceError, getAIConfig } from "@/lib/ai-config"

interface CodeSuggestionRequest {
  fileContent: string
  cursorLine: number
  cursorColumn: number
  suggestionType: string
  fileName?: string
}

interface CodeContext {
  language: string
  framework: string
  beforeContext: string
  currentLine: string
  afterContext: string
  cursorPosition: { line: number; column: number }
  isInFunction: boolean
  isInClass: boolean
  isAfterComment: boolean
  incompletePatterns: string[]
}

type SuggestionSource = "llm" | "rule-based"

interface SuggestionResult {
  suggestion: string
  source: SuggestionSource
  warning?: string
}

const { baseUrl: AI_BASE_URL, model: AI_MODEL } = getAIConfig()

export async function POST(request: NextRequest) {
  try {
    const body: CodeSuggestionRequest = await request.json()
    const { fileContent, cursorLine, cursorColumn, suggestionType, fileName } = body

    // Validate input
    if (!fileContent || cursorLine < 0 || cursorColumn < 0 || !suggestionType) {
      return NextResponse.json({ error: "Invalid input parameters" }, { status: 400 })
    }

    // Analyze code context
    const context = analyzeCodeContext(fileContent, cursorLine, cursorColumn, fileName)

    // Build AI prompt
    const prompt = buildPrompt(context, suggestionType)

    // Call AI service (replace with your AI service)
    const suggestionResult = await generateSuggestion(prompt, context, suggestionType)

    return NextResponse.json({
      suggestion: suggestionResult.suggestion,
      context,
      metadata: {
        language: context.language,
        framework: context.framework,
        position: context.cursorPosition,
        generatedAt: new Date().toISOString(),
        source: suggestionResult.source,
        warning: suggestionResult.warning,
        model: suggestionResult.source === "llm" ? AI_MODEL : "rule-based",
      },
    })
  } catch (error: any) {
    const friendlyMessage = error instanceof Error ? error.message : buildAIServiceError(error, AI_BASE_URL)
    console.error("Context analysis error:", friendlyMessage)
    return NextResponse.json({ error: "Internal server error", message: friendlyMessage }, { status: 500 })
  }
}

/**
 * Analyze the code context around the cursor position
 */
function analyzeCodeContext(content: string, line: number, column: number, fileName?: string): CodeContext {
  const lines = content.split("\n")
  const currentLine = lines[line] || ""

  // Get surrounding context (10 lines before and after)
  const contextRadius = 10
  const startLine = Math.max(0, line - contextRadius)
  const endLine = Math.min(lines.length, line + contextRadius)

  const beforeContext = lines.slice(startLine, line).join("\n")
  const afterContext = lines.slice(line + 1, endLine).join("\n")

  // Detect language and framework
  const language = detectLanguage(content, fileName)
  const framework = detectFramework(content)

  // Analyze code patterns
  const isInFunction = detectInFunction(lines, line)
  const isInClass = detectInClass(lines, line)
  const isAfterComment = detectAfterComment(currentLine, column)
  const incompletePatterns = detectIncompletePatterns(currentLine, column)

  return {
    language,
    framework,
    beforeContext,
    currentLine,
    afterContext,
    cursorPosition: { line, column },
    isInFunction,
    isInClass,
    isAfterComment,
    incompletePatterns,
  }
}

/**
 * Build AI prompt based on context
 */
function buildPrompt(context: CodeContext, suggestionType: string): string {
  const instruction = extractInstructionFromContext(context)

  const instructionHint = instruction
    ? `
Comment-based instruction (natural language, from the developer):
"${instruction}"

You MUST interpret this comment as the primary instruction and generate code that directly implements it.

Examples of how to behave:
- If the comment says: "// write hello world in div tag"
  Your completion MUST be exactly:
  <div>hello world</div>
- If the comment says: "// create a React button that logs 'clicked'"
  Your completion should be a minimal, valid React code snippet that does exactly that.
`
    : ""

  return `You are an expert code completion assistant. Generate a ${suggestionType} suggestion.

Language: ${context.language}
Framework: ${context.framework}

Context:
${context.beforeContext}
${context.currentLine.substring(0, context.cursorPosition.column)}|CURSOR|${context.currentLine.substring(context.cursorPosition.column)}
${context.afterContext}

${instructionHint}

Analysis:
- In Function: ${context.isInFunction}
- In Class: ${context.isInClass}
- After Comment: ${context.isAfterComment}
- Incomplete Patterns: ${context.incompletePatterns.join(", ") || "None"}

Instructions:
1. Provide ONLY the code that should be inserted at the cursor (no explanations, no surrounding markdown, no comments unless explicitly requested)
2. Do NOT wrap the code in backticks
3. Maintain proper indentation and style
4. Follow ${context.language} best practices
5. Make the suggestion contextually appropriate and strictly follow the comment instruction if present

Generate suggestion:`
}

/**
 * Generate suggestion using AI service
 */
async function generateSuggestion(
  prompt: string,
  context: CodeContext,
  suggestionType: string,
): Promise<SuggestionResult> {
  try {
    // Replace this with your actual AI service call
    const response = await fetch(`${AI_BASE_URL}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: AI_MODEL,
        prompt,
        stream: false,
        options: {
          temperature: 0.7,
          num_predict: 300,
        },
      }),
    })

    if (!response.ok) {
      const errorBody = await response.text()
      throw new Error(`AI service error: ${response.status} ${errorBody}`)
    }

    const data = await response.json()
    let suggestion = data.response

    // Clean up the suggestion
    if (suggestion.includes("```")) {
      const codeMatch = suggestion.match(/```[\w]*\n?([\s\S]*?)```/)
      suggestion = codeMatch ? codeMatch[1].trim() : suggestion
    }

    // Remove cursor markers if present
    suggestion = suggestion.replace(/\|CURSOR\|/g, "").trim()

    return { suggestion, source: "llm" }
  } catch (error) {
    const friendlyMessage = buildAIServiceError(error, AI_BASE_URL)
    console.error("AI generation error:", friendlyMessage)
    const fallback = generateRuleBasedSuggestion(context, suggestionType)
    if (fallback) {
      return { suggestion: fallback, source: "rule-based", warning: friendlyMessage }
    }
    throw new Error(friendlyMessage)
  }
}

// Helper functions for code analysis
function detectLanguage(content: string, fileName?: string): string {
  if (fileName) {
    const ext = fileName.split(".").pop()?.toLowerCase()
    const extMap: Record<string, string> = {
      ts: "TypeScript",
      tsx: "TypeScript",
      js: "JavaScript",
      jsx: "JavaScript",
      py: "Python",
      java: "Java",
      go: "Go",
      rs: "Rust",
      php: "PHP",
    }
    if (ext && extMap[ext]) return extMap[ext]
  }

  // Content-based detection
  if (content.includes("interface ") || content.includes(": string")) return "TypeScript"
  if (content.includes("def ") || content.includes("import ")) return "Python"
  if (content.includes("func ") || content.includes("package ")) return "Go"

  return "JavaScript"
}

function detectFramework(content: string): string {
  if (content.includes("import React") || content.includes("useState")) return "React"
  if (content.includes("import Vue") || content.includes("<template>")) return "Vue"
  if (content.includes("@angular/") || content.includes("@Component")) return "Angular"
  if (content.includes("next/") || content.includes("getServerSideProps")) return "Next.js"

  return "None"
}

function detectInFunction(lines: string[], currentLine: number): boolean {
  for (let i = currentLine - 1; i >= 0; i--) {
    const line = lines[i]
    if (line?.match(/^\s*(function|def|const\s+\w+\s*=|let\s+\w+\s*=)/)) return true
    if (line?.match(/^\s*}/)) break
  }
  return false
}

function detectInClass(lines: string[], currentLine: number): boolean {
  for (let i = currentLine - 1; i >= 0; i--) {
    const line = lines[i]
    if (line?.match(/^\s*(class|interface)\s+/)) return true
  }
  return false
}

function detectAfterComment(line: string, column: number): boolean {
  const beforeCursor = line.substring(0, column)
  return /\/\/.*$/.test(beforeCursor) || /#.*$/.test(beforeCursor)
}

function detectIncompletePatterns(line: string, column: number): string[] {
  const beforeCursor = line.substring(0, column)
  const patterns: string[] = []

  if (/^\s*(if|while|for)\s*\($/.test(beforeCursor.trim())) patterns.push("conditional")
  if (/^\s*(function|def)\s*$/.test(beforeCursor.trim())) patterns.push("function")
  if (/\{\s*$/.test(beforeCursor)) patterns.push("object")
  if (/\[\s*$/.test(beforeCursor)) patterns.push("array")
  if (/=\s*$/.test(beforeCursor)) patterns.push("assignment")
  if (/\.\s*$/.test(beforeCursor)) patterns.push("method-call")

  return patterns
}

function getLastNonEmptyLine(lines: string[], currentLine: number): string {
  for (let i = currentLine - 1; i >= 0; i--) {
    const line = lines[i]
    if (line.trim() !== "") return line
  }
  return ""
}

function extractInstructionFromContext(context: CodeContext): string | null {
  const immediateLine = context.currentLine?.trim()
  const candidates = [
    immediateLine,
    ...context.beforeContext.split("\n").slice(-3).map((line) => line.trim()).reverse(),
  ]

  for (const candidate of candidates) {
    if (!candidate) continue
    const match = candidate.match(/^(?:\/\/|#|<!--|\/\*|\*)\s*(.+?)(?:\*\/|-->)?$/)
    if (match && match[1]) {
      return match[1].trim()
    }
  }

  return null
}

function quoteLiteral(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return `""`
  if (/^["'`].*["'`]$/.test(trimmed) || /^[\w\d_.]+$/.test(trimmed)) {
    return trimmed
  }
  return `"${trimmed.replace(/"/g, '\\"')}"`
}

function toPascalCase(value: string) {
  return value
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((chunk) => chunk[0].toUpperCase() + chunk.slice(1).toLowerCase())
    .join("")
}

function generateRuleBasedSuggestion(context: CodeContext, suggestionType: string): string | null {
  const instruction = extractInstructionFromContext(context)
  if (!instruction) return null

  const htmlWrapMatch = instruction.match(
    /(?:write|render|create|add)\s+(.+?)\s+(?:inside|in|within)\s+(?:an?\s+)?(div|span|p|section|button|h[1-6])/i,
  )
  if (htmlWrapMatch) {
    const content = htmlWrapMatch[1].trim()
    const tag = htmlWrapMatch[2].toLowerCase()
    return `<${tag}>${content}</${tag}>`
  }

  const htmlTagMatch = instruction.match(
    /(?:write|create|add)\s+(?:an?\s+)?(div|span|p|section|button|input|ul|ol)\s+(?:tag\s+)?(?:with\s+text\s+)?(.+)/i,
  )
  if (htmlTagMatch) {
    const tag = htmlTagMatch[1].toLowerCase()
    const content = htmlTagMatch[2].trim()
    if (tag === "input") {
      return `<input type="text" placeholder="${content}" />`
    }
    return `<${tag}>${content}</${tag}>`
  }

  const consoleMatch = instruction.match(/(?:console\.?\s*log|log)\s+(.*)/i)
  if (consoleMatch && consoleMatch[1]) {
    return `console.log(${quoteLiteral(consoleMatch[1])});`
  }

  const functionMatch = instruction.match(
    /(?:create|write|add)\s+(?:an?\s+)?(?:arrow\s+)?function\s+(?:called|named)?\s*([a-zA-Z0-9_]+)/i,
  )
  if (functionMatch) {
    const fnName = functionMatch[1]
    const paramsMatch = instruction.match(/with\s+(?:params|parameters)\s+([a-z0-9_,\s]+)/i)
    const params = paramsMatch ? paramsMatch[1].split(/,|\s+/).filter(Boolean).join(", ") : ""
    const lowerLang = context.language.toLowerCase()
    if (lowerLang.includes("type") || lowerLang.includes("tsx")) {
      return `const ${fnName} = (${params}) => {\n  // TODO: implement ${fnName}\n}\n`
    }
    return `function ${fnName}(${params}) {\n  // TODO: implement ${fnName}\n}\n`
  }

  const componentMatch = instruction.match(
    /(?:create|write|add)\s+(?:a\s+)?react\s+component\s+(?:called|named)?\s*([a-zA-Z0-9_]+)/i,
  )
  if (componentMatch) {
    const componentName = toPascalCase(componentMatch[1])
    return `import React from "react"\n\nconst ${componentName}: React.FC = () => {\n  return (\n    <div>${componentName} component</div>\n  )\n}\n\nexport default ${componentName}\n`
  }

  const textMatch = instruction.match(/write\s+["']?(.+?)["']?\s*$/i)
  if (textMatch && suggestionType === "completion") {
    return textMatch[1]
  }

  return null
}