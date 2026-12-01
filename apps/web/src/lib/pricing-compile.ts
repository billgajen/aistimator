/**
 * "Describe your pricing": the compile lives in the shared package since T-222
 * (packages/shared/src/setup/compile.ts), because it now runs in the worker, as
 * a job, never inside a web request. Re-exported for the code and tests that
 * import it from here.
 */
export { COMPILE_SYSTEM_PROMPT, compileUserPrompt, finishCompile, mergeCompileAnswers, recheckCompile, reviewBlocker, unaccountedInstructions, type CompileRequest, type CompileAIResponse, type CompileResult } from '@qolumns/shared'
