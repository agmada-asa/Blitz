/**
 * Turns a lab's TypeScript into the script its sandboxed frame runs, and finds
 * what is wrong with it first.
 *
 * Three things happen here, none of which runs the code:
 *
 * - It is type-checked against the lab kit (`lib/labs/api.d.ts`) and React, so
 *   a made-up component or prop comes back as an error the agent can fix.
 * - Code a lab has no use for (network, storage, other frames) is refused with
 *   an explanation. The sandbox is what keeps Blitz safe, not this list: it
 *   saves a learner from meeting a lab that quietly doesn't work.
 * - Every loop gets a time limit, so a mistake stops the lab with an error
 *   instead of freezing the page.
 *
 * The files it reads are resolved from the server's working directory, like
 * the guide in `blitz-guide.ts`.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

import ts from "typescript"

/** Most characters of code in one lab. */
export const MAX_LAB_CODE_CHARACTERS = 90_000
/** Most problems reported at once; later ones are often caused by the first. */
const MAX_PROBLEMS = 12

/** The kit's API, which is also shown to the agent. */
const API_PATH = join(process.cwd(), "lib", "labs", "api.d.ts")
/** Where the lab pretends to be, so it finds React's types in Blitz's dependencies. */
const LAB_PATH = join(process.cwd(), "lib", "labs", "lab.tsx")

/** The only modules a lab can import. */
const ALLOWED_MODULES = new Set(["react", "blitz"])

/** Globals a lab can't use, and what to do instead. */
const FORBIDDEN: Readonly<Record<string, string>> = {
  fetch: "Labs have no network. Put the data in the code.",
  XMLHttpRequest: "Labs have no network. Put the data in the code.",
  WebSocket: "Labs have no network.",
  EventSource: "Labs have no network.",
  RTCPeerConnection: "Labs have no network.",
  Worker: "Labs can't start workers.",
  SharedWorker: "Labs can't start workers.",
  localStorage: "Use useSaved, which Blitz keeps.",
  sessionStorage: "Use useState or useSaved.",
  indexedDB: "Use useSaved, which Blitz keeps.",
  eval: "Labs can't run code from text. Write a small parser instead.",
  Function: "Labs can't run code from text. Write a small parser instead.",
  parent: "Labs can't reach the page around them.",
  top: "Labs can't reach the page around them.",
  opener: "Labs can't reach the page around them.",
  postMessage: "Labs can't reach the page around them.",
  alert: "Show a Feedback component instead.",
  confirm: "Show buttons in the lab instead.",
  prompt: "Use a TextInput instead.",
}

/** The options both the check and the output use. */
const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ["lib.es2023.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
  jsx: ts.JsxEmit.ReactJSX,
  strict: true,
  // Missing annotations are untidy but harmless; possible nulls are what crash a lab.
  noImplicitAny: false,
  noEmit: true,
  skipLibCheck: true,
  types: [],
  paths: { blitz: [API_PATH] },
}

/** A compiled lab, or what has to be fixed before there can be one. */
export type CompiledLab = { ok: true; compiled: string } | { ok: false; problems: string[] }

/** Parsed library files, kept because reading them is nearly all the time a check takes. */
const libraryFiles = new Map<string, ts.SourceFile | undefined>()

/** Reads the kit's API as the agent sees it. */
export function readLabApi(): string {
  return readFileSync(API_PATH, "utf8")
}

/** Writes a problem with the line it is on, so the agent can find it. */
function problemAt(file: ts.SourceFile, position: number, message: string): string {
  const { line } = file.getLineAndCharacterOfPosition(position)
  const text = file.text.split("\n")[line]?.trim().slice(0, 160) ?? ""
  return `Line ${line + 1}: ${message}\n    ${text}`
}

/** Whether an identifier refers to the global of that name, not a property, key or the lab's own variable. */
function isGlobalUse(node: ts.Identifier, declared: ReadonlySet<string>): boolean {
  if (declared.has(node.text)) return false
  const { parent } = node
  if (ts.isPropertyAccessExpression(parent) && parent.name === node)
    // window.fetch is the global; data.top isn't.
    return ts.isIdentifier(parent.expression) && /^(window|globalThis|self)$/.test(parent.expression.text)
  // The name of a property, method, field or enum member is the lab's own.
  if ((ts.isPropertyAssignment(parent) || ts.isClassElement(parent) || ts.isEnumMember(parent)) && parent.name === node)
    return false
  if (ts.isMethodDeclaration(parent) && parent.name === node) return false
  // Types are gone by the time the lab runs, so a type called Worker is fine. It doesn't make `new Worker()` so.
  if (ts.isTypeAliasDeclaration(parent) || ts.isInterfaceDeclaration(parent) || ts.isNamedTupleMember(parent)) return false
  if (ts.isJsxAttribute(parent) || ts.isTypeElement(parent) || ts.isTypeReferenceNode(parent)) return false
  if (ts.isBindingElement(parent) && parent.propertyName === node) return false
  return true
}

/** Finds imports, globals and props a lab can't use, and missing exports. */
function findMisuse(file: ts.SourceFile): string[] {
  const problems: string[] = []
  const declared = new Set<string>()
  let hasDefault = false
  let hasChecks = false

  /** Collects the names the lab declares itself, so its own `top` or `parent` is fine. */
  function collect(node: ts.Node): void {
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isBindingElement(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        ts.isEnumDeclaration(node)) &&
      node.name &&
      ts.isIdentifier(node.name)
    )
      declared.add(node.name.text)
    ts.forEachChild(node, collect)
  }

  /** Checks one part of the code and everything inside it. */
  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const name = node.moduleSpecifier.text
      if (!ALLOWED_MODULES.has(name))
        problems.push(problemAt(file, node.getStart(file), `"${name}" can't be imported. Only "react" and "blitz" can.`))
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
      problems.push(problemAt(file, node.getStart(file), "Labs can't load code while running."))
    if (ts.isIdentifier(node) && Object.hasOwn(FORBIDDEN, node.text) && isGlobalUse(node, declared))
      problems.push(problemAt(file, node.getStart(file), `${node.text} isn't available. ${FORBIDDEN[node.text]}`))
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && node.name.text === "className")
      problems.push(
        problemAt(file, node.getStart(file), "className does nothing in a lab. Use kit components, or a style with colour().")
      )
    if (ts.isExportAssignment(node) && !node.isExportEquals) hasDefault = true
    if (ts.isExportSpecifier(node)) {
      if (node.name.text === "default") hasDefault = true
      if (node.name.text === "checks") hasChecks = true
    }
    if (ts.canHaveModifiers(node)) {
      const kinds = ts.getModifiers(node)?.map((modifier) => modifier.kind) ?? []
      if (kinds.includes(ts.SyntaxKind.ExportKeyword)) {
        if (kinds.includes(ts.SyntaxKind.DefaultKeyword)) hasDefault = true
        if (
          ts.isVariableStatement(node) &&
          node.declarationList.declarations.some((one) => ts.isIdentifier(one.name) && one.name.text === "checks")
        )
          hasChecks = true
      }
    }
    ts.forEachChild(node, visit)
  }

  collect(file)
  visit(file)
  if (!hasDefault) problems.push("The lab's component must be the default export.")
  if (!hasChecks) problems.push('The lab must export its tests: export const checks: Check[] = [...]')
  return problems
}

/** Type-checks a lab against the kit. */
function findTypeErrors(code: string): string[] {
  const host = ts.createCompilerHost(OPTIONS, true)
  const readFile = host.getSourceFile.bind(host)
  host.getSourceFile = (path, options, onError) => {
    if (path === LAB_PATH) return ts.createSourceFile(path, code, options, true, ts.ScriptKind.TSX)
    // The kit's API is read each time, as it is for the prompt, so the two never disagree after an update.
    if (path === API_PATH) return readFile(path, options, onError)
    if (!libraryFiles.has(path)) libraryFiles.set(path, readFile(path, options, onError))
    return libraryFiles.get(path)
  }
  const exists = host.fileExists.bind(host)
  host.fileExists = (path) => path === LAB_PATH || exists(path)
  const program = ts.createProgram([LAB_PATH], OPTIONS, host)
  const file = program.getSourceFile(LAB_PATH)
  if (!file) return ["The lab could not be read."]
  return [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)].map((diagnostic) =>
    problemAt(file, diagnostic.start ?? 0, ts.flattenDiagnosticMessageText(diagnostic.messageText, " ").slice(0, 600))
  )
}

/** Name of the function every loop calls. */
const TICK = "__blitzTick"

/** Longest one loop may hold the page, in milliseconds. The app can freeze with it, so it is short. */
const LOOP_LIMIT_MS = 2_000

/**
 * Stops a loop that never lets the page breathe. The clock starts at a loop's
 * first turns and is put back by a timer, which can only run once the code
 * has finished, so many short loops never add up to a stop.
 */
const LOOP_GUARD = `var __blitzTurns=0,__blitzSince=0;function ${TICK}(){if(++__blitzTurns%256)return;var now=performance.now();if(!__blitzSince){__blitzSince=now;setTimeout(function(){__blitzSince=0},0)}else if(now-__blitzSince>${LOOP_LIMIT_MS}){__blitzSince=0;throw new Error("A loop ran for more than ${LOOP_LIMIT_MS / 1000} seconds without finishing")}}`

/** Adds the time limit to the start of every loop's body. */
const guardLoops: ts.TransformerFactory<ts.SourceFile> = (context) => (source) => {
  const { factory } = context
  /** Puts the call before a loop's own statements. */
  const guarded = (body: ts.Statement): ts.Statement =>
    factory.createBlock(
      [
        factory.createExpressionStatement(factory.createCallExpression(factory.createIdentifier(TICK), undefined, [])),
        ...(ts.isBlock(body) ? body.statements : [body]),
      ],
      true
    )
  /** Rewrites loops, innermost first. */
  const visit = (node: ts.Node): ts.Node => {
    const next = ts.visitEachChild(node, visit, context)
    if (ts.isForStatement(next))
      return factory.updateForStatement(next, next.initializer, next.condition, next.incrementor, guarded(next.statement))
    if (ts.isWhileStatement(next)) return factory.updateWhileStatement(next, next.expression, guarded(next.statement))
    if (ts.isDoStatement(next)) return factory.updateDoStatement(next, guarded(next.statement), next.expression)
    if (ts.isForOfStatement(next))
      return factory.updateForOfStatement(next, next.awaitModifier, next.initializer, next.expression, guarded(next.statement))
    return next
  }
  return ts.visitNode(source, visit) as ts.SourceFile
}

/** Turns checked code into the script the frame runs, without checking it again. */
export function transpileLab(code: string): string {
  const { outputText } = ts.transpileModule(code, {
    fileName: "lab.tsx",
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
    transformers: { before: [guardLoops] },
  })
  return `${LOOP_GUARD}\n${outputText}`
}

/**
 * Checks and compiles a lab.
 * @param code The lab's TypeScript, as the agent wrote it.
 * @returns The script to run, or the problems to fix, each with its line.
 */
export function compileLab(code: string): CompiledLab {
  if (code.length > MAX_LAB_CODE_CHARACTERS)
    return { ok: false, problems: [`The code is ${code.length} characters. Keep it under ${MAX_LAB_CODE_CHARACTERS}.`] }
  const file = ts.createSourceFile(LAB_PATH, code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX)
  const problems = [...findMisuse(file), ...findTypeErrors(code)]
  if (problems.length) return { ok: false, problems: [...new Set(problems)].slice(0, MAX_PROBLEMS) }
  return { ok: true, compiled: transpileLab(code) }
}
