// ============================================================
// Agent Loop Controller — Core think-act-observe cycle with Vercel AI SDK
// ============================================================

import { streamText, tool } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { toolDefinitions } from '@/lib/tools/definitions';
import { buildSystemPrompt } from './system-prompt';
import { PermissionManager } from '@/lib/permissions/permission-rules';
import { TOOL_TIERS, describeAction } from '@/lib/permissions/permission-types';
import type { PageSnapshot, ActionResult, PermissionChoice } from '@/lib/messaging/protocol';

export interface AgentLoopConfig {
  apiUrl: string;
  apiKey: string;
  model: string;
  maxSteps: number;
  temperature?: number;
}

export interface AgentLoopCallbacks {
  onStepUpdate: (step: any) => void;
  onStreamText: (textDelta: string) => void;
  onPermissionRequest: (request: any) => Promise<PermissionChoice>;
  onComplete: (finalText: string) => void;
  onError: (error: string, errorType: string, recoverable: boolean) => void;
}

export class AgentLoopController {
  private config: AgentLoopConfig;
  private callbacks: AgentLoopCallbacks;
  private permissionManager: PermissionManager;
  private sendToContentScript: (tabId: number, msg: any) => Promise<any>;
  private currentTabId: number;
  private abortController: AbortController | null = null;

  constructor(
    config: AgentLoopConfig,
    callbacks: AgentLoopCallbacks,
    permissionManager: PermissionManager,
    sendToContentScript: (tabId: number, msg: any) => Promise<any>,
  ) {
    this.config = config;
    this.callbacks = callbacks;
    this.permissionManager = permissionManager;
    this.sendToContentScript = sendToContentScript;
    this.currentTabId = 0;
  }

  // Run the agent loop
  async run(userMessage: string, tabId: number): Promise<void> {
    this.currentTabId = tabId;
    this.abortController = new AbortController();

    try {
      // 1. Get current page snapshot from content script
      const pageStateResponse = await this.sendToContentScript(tabId, {
        type: 'GET_PAGE_STATE',
      });

      if (!pageStateResponse?.pageState) {
        // Use specific error message from content script if available
        const errorMsg = pageStateResponse?.result?.error || 'Could not get page state. Make sure you are on a regular website (not a browser internal page or error page).';
        const errorType = pageStateResponse?.result?.errorType || 'NO_PAGE';
        this.callbacks.onError(errorMsg, errorType, false);
        return;
      }

      const pageState: PageSnapshot = pageStateResponse.pageState;

      // 2. Build system prompt with page context
      const systemPrompt = buildSystemPrompt(pageState);

      // 3. Create the model instance
      console.log('[AgentLoop] Creating OpenAI provider with:', {
        baseURL: this.config.apiUrl,
        model: this.config.model,
        apiKey: this.config.apiKey ? '***configured***' : '(empty)',
      });
      const provider = createOpenAI({
        baseURL: this.config.apiUrl,
        apiKey: this.config.apiKey,
      });
      const model = provider(this.config.model);

      // 4. Build tools with execute functions
      const tools = this.buildTools(tabId);

      // 5. Run the agent loop
      const result = streamText({
        model,
        system: systemPrompt,
        prompt: userMessage,
        tools,
        maxSteps: this.config.maxSteps,
        temperature: this.config.temperature ?? 0,
        abortSignal: this.abortController.signal,

        onStepFinish: async (step) => {
          // Determine status
          let status = 'thinking';
          if (step.toolCalls && step.toolCalls.length > 0) {
            status = 'acting';
          } else if (step.toolResults && step.toolResults.length > 0) {
            status = 'observing';
          }

          this.callbacks.onStepUpdate({
            stepNumber: step.stepNumber,
            status,
            toolCalls: step.toolCalls?.map((tc: any) => ({
              toolName: tc.toolName,
              args: tc.args,
            })),
            toolResults: step.toolResults?.map((tr: any) => ({
              toolName: tr.toolName,
              result: tr.result,
            })),
            text: step.text,
            finishReason: step.finishReason,
          });
        },
      });

      // 6. Stream text chunks
      for await (const textPart of result.textStream) {
        this.callbacks.onStreamText(textPart);
      }

      // 7. Get final result
      const finalText = await result.text;
      this.callbacks.onComplete(finalText);

    } catch (err: any) {
      if (err.name === 'AbortError') {
        this.callbacks.onComplete('[Stopped by user]');
        return;
      }

      console.error('[AgentLoop] Error:', err);
      const errorType = classifyAgentError(err);
      const recoverable = isRecoverable(err);
      this.callbacks.onError(err.message || 'Unknown error', errorType, recoverable);
    }
  }

  // Stop the agent loop
  stop(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
  }

  // Build tool definitions with execute functions
  private buildTools(tabId: number): Record<string, any> {
    const tools: Record<string, any> = {};

    for (const [name, def] of Object.entries(toolDefinitions)) {
      tools[name] = tool({
        description: def.description,
        parameters: def.parameters,
        execute: async (params: Record<string, unknown>) => {
          // Permission check
          const tier = TOOL_TIERS[name];
          const currentDomain = this.getCurrentDomain();

          if (tier !== 'AUTO') {
            // Check if allowed by existing rules
            const decision = this.permissionManager.check(name, params, currentDomain);

            if (decision === 'CONFIRM') {
              // Request permission from user
              const request = {
                requestId: generateId(),
                toolName: name,
                params,
                description: describeAction(name, params),
                tier,
              };

              const choice = await this.callbacks.onPermissionRequest(request);

              if (choice === 'DENY') {
                return { error: 'User denied this action', denied: true };
              }

              if (choice === 'ALWAYS_ALLOW') {
                this.permissionManager.addRule(name, params, currentDomain);
              }
            }
          }

          // Execute the action via content script
          try {
            const response = await this.sendToContentScript(tabId, {
              type: 'EXECUTE_ACTION',
              action: { type: name, ...params },
              requestId: generateId(),
            });

            const result: ActionResult = response?.result || {
              success: false,
              error: 'No response from content script',
            };

            // If action modified page, include new page state
            if (def.modifiesPage && result.success) {
              const newPageState = await this.sendToContentScript(tabId, {
                type: 'GET_PAGE_STATE',
              });
              result.newPageState = newPageState?.pageState;
            }

            return result;
          } catch (err: any) {
            return {
              success: false,
              error: err.message,
              errorType: 'EXECUTION_ERROR',
            };
          }
        },
      });
    }

    return tools;
  }

  private getCurrentDomain(): string {
    try {
      return new URL(this.config.apiUrl).hostname;
    } catch {
      return '';
    }
  }
}

// --- Error classification ---
function classifyAgentError(err: any): string {
  if (err.message?.includes('401') || err.message?.includes('Unauthorized')) {
    return 'INVALID_API_KEY';
  }
  if (err.message?.includes('403') || err.message?.includes('Forbidden')) {
    return 'ACCESS_DENIED';
  }
  if (err.message?.includes('404') || err.message?.includes('Not Found')) {
    return 'ENDPOINT_NOT_FOUND';
  }
  if (err.message?.includes('429') || err.message?.includes('Rate limit')) {
    return 'RATE_LIMITED';
  }
  if (err.message?.includes('timeout') || err.message?.includes('ETIMEDOUT')) {
    return 'TIMEOUT';
  }
  if (err.message?.includes('network') || err.message?.includes('ECONNREFUSED')) {
    return 'NETWORK_ERROR';
  }
  return 'UNKNOWN_ERROR';
}

function isRecoverable(err: any): boolean {
  const errorType = classifyAgentError(err);
  return ['TIMEOUT', 'RATE_LIMITED', 'NETWORK_ERROR'].includes(errorType);
}

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}