import { AgentLoopController, AgentLoopCallbacks, AgentLoopConfig } from '@/lib/agent/agent-loop';
import { PermissionManager } from '@/lib/permissions/permission-rules';
import { TOOL_TIERS, describeAction } from '@/lib/permissions/permission-types';
import { apiSettingsStorage, permissionRulesStorage } from '@/storage/settings';
import type { PermissionChoice } from '@/lib/messaging/protocol';

export default defineBackground(() => {
  console.log('[WebAgent] Background service worker initialized');

  // --- State ---
  let sidepanelPort: chrome.runtime.Port | null = null;
  let agentLoop: AgentLoopController | null = null;
  let permissionManager = new PermissionManager();
  let pendingPermissionResolve: ((choice: PermissionChoice) => void) | null = null;

  // --- Load settings and permissions from storage ---
  async function loadSettings(): Promise<AgentLoopConfig> {
    const settings = await apiSettingsStorage.getValue();
    return {
      apiUrl: settings.apiUrl,
      apiKey: settings.apiKey,
      model: settings.model,
      maxSteps: settings.maxSteps,
      temperature: settings.temperature,
    };
  }

  async function loadPermissionRules(): Promise<void> {
    const rules = await permissionRulesStorage.getValue();
    permissionManager.setRules(rules);
  }

  // Initialize
  loadPermissionRules();

  // --- Port management for sidepanel communication ---
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name === 'agent-channel') {
      sidepanelPort = port;
      console.log('[WebAgent] Sidepanel connected via Port');

      port.onMessage.addListener(async (msg) => {
        await handleSidepanelMessage(msg);
      });

      port.onDisconnect.addListener(() => {
        console.log('[WebAgent] Sidepanel disconnected');
        sidepanelPort = null;
      });
    }
  });

  // --- Open sidepanel when extension icon clicked ---
  chrome.action.onClicked.addListener(async (tab) => {
    if (tab.id) {
      await chrome.sidePanel.open({ tabId: tab.id });
    }
  });

  // --- Handle messages from sidepanel ---
  async function handleSidepanelMessage(msg: any) {
    switch (msg.type) {
      case 'USER_CHAT_MESSAGE':
        await handleUserChatMessage(msg);
        break;
      case 'PERMISSION_RESPONSE':
        handlePermissionResponse(msg);
        break;
      case 'STOP_AGENT':
        handleStopAgent();
        break;
      case 'SETTINGS_UPDATE':
        await handleSettingsUpdate(msg);
        break;
      case 'ENSURE_CONTENT_SCRIPT':
        await ensureContentScript(msg.tabId);
        break;
      default:
        console.warn('[WebAgent] Unknown message from sidepanel:', msg.type);
    }
  }

  // --- Also listen for one-shot messages (not via Port) ---
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'ENSURE_CONTENT_SCRIPT') {
      ensureContentScript(msg.tabId).then(() => sendResponse({ success: true })).catch((err) => sendResponse({ success: false, error: err.message }));
      return true;
    }
  });

  // --- Ensure content script is injected on a tab ---
  async function ensureContentScript(tabId: number) {
    try {
      // Check if tab is a valid web page
      const tab = await chrome.tabs.get(tabId);
      if (!tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://') || tab.url.startsWith('about:')) {
        console.log('[WebAgent] Tab is a browser internal page, skipping injection');
        return;
      }

      // Try to ping content script first
      try {
        await chrome.tabs.sendMessage(tabId, { type: 'PING' });
        console.log('[WebAgent] Content script already present on tab:', tabId);
        return;
      } catch {
        // Content script not present, inject it
      }

      // Inject content script
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content-scripts/content.js'],
      });
      console.log('[WebAgent] Content script injected on tab:', tabId);

      // Wait a moment for initialization
      await new Promise(resolve => setTimeout(resolve, 150));

      // Verify injection
      try {
        await chrome.tabs.sendMessage(tabId, { type: 'PING' });
        console.log('[WebAgent] Content script verified on tab:', tabId);
      } catch {
        console.warn('[WebAgent] Content script ping failed after injection, may need reload');
      }
    } catch (err) {
      console.error('[WebAgent] Failed to ensure content script:', err);
    }
  }

  // --- Handle user chat message ---
  async function handleUserChatMessage(msg: any) {
    const { text, tabId } = msg;
    console.log('[WebAgent] User message:', text, 'tabId:', tabId);

    // First, check if the tab is a valid web page
    try {
      const tab = await chrome.tabs.get(tabId);
      const url = tab.url || '';

      // Check for browser internal pages
      if (!url ||
          url.startsWith('chrome://') ||
          url.startsWith('chrome-extension://') ||
          url.startsWith('about:') ||
          url.startsWith('edge://') ||
          url.startsWith('brave://')) {
        sendToSidepanel({
          type: 'AGENT_ERROR',
          error: 'Cannot run Agent on browser internal pages. Please navigate to a regular website (e.g., https://google.com).',
          errorType: 'INVALID_PAGE',
          recoverable: false,
          id: generateId(),
          timestamp: Date.now(),
          source: 'background',
          target: 'sidepanel',
        });
        return;
      }

      // Check for error pages (chrome-error://, etc.)
      if (url.startsWith('chrome-error://') || tab.status === 'unloaded') {
        sendToSidepanel({
          type: 'AGENT_ERROR',
          error: 'This page failed to load. Please navigate to a working website.',
          errorType: 'INVALID_PAGE',
          recoverable: false,
          id: generateId(),
          timestamp: Date.now(),
          source: 'background',
          target: 'sidepanel',
        });
        return;
      }
    } catch (tabErr) {
      sendToSidepanel({
        type: 'AGENT_ERROR',
        error: 'Tab not found. Please try again.',
        errorType: 'TAB_NOT_FOUND',
        recoverable: false,
        id: generateId(),
        timestamp: Date.now(),
        source: 'background',
        target: 'sidepanel',
      });
      return;
    }

    // Load settings
    const config = await loadSettings();
    console.log('[WebAgent] Loaded config:', { apiUrl: config.apiUrl, model: config.model, apiKey: config.apiKey ? '***configured***' : '(empty)', maxSteps: config.maxSteps });

    // Check if API key is configured
    // if (!config.apiKey) {
    //   sendToSidepanel({
    //     type: 'AGENT_ERROR',
    //     error: 'API key not configured. Please go to Settings and enter your API key.',
    //     errorType: 'INVALID_API_KEY',
    //     recoverable: false,
    //     id: generateId(),
    //     timestamp: Date.now(),
    //     source: 'background',
    //     target: 'sidepanel',
    //   });
    //   return;
    // }

    // Create agent loop callbacks
    const callbacks: AgentLoopCallbacks = {
      onStepUpdate: (step) => {
        sendToSidepanel({
          type: 'AGENT_STEP_UPDATE',
          step,
          id: generateId(),
          timestamp: Date.now(),
          source: 'background',
          target: 'sidepanel',
        });
      },

      onStreamText: (textDelta) => {
        sendToSidepanel({
          type: 'AGENT_STREAM_TEXT',
          textDelta,
          id: generateId(),
          timestamp: Date.now(),
          source: 'background',
          target: 'sidepanel',
        });
      },

      onPermissionRequest: async (request) => {
        sendToSidepanel({
          type: 'PERMISSION_REQUEST',
          request: {
            requestId: request.requestId,
            toolName: request.toolName,
            params: request.params,
            description: describeAction(request.toolName, request.params),
            tier: TOOL_TIERS[request.toolName],
          },
          id: generateId(),
          timestamp: Date.now(),
          source: 'background',
          target: 'sidepanel',
        });

        // Wait for user response (resolve the pending permission promise)
        return new Promise<PermissionChoice>((resolve) => {
          pendingPermissionResolve = resolve;
        });
      },

      onComplete: (finalText) => {
        sendToSidepanel({
          type: 'AGENT_COMPLETE',
          finalText,
          id: generateId(),
          timestamp: Date.now(),
          source: 'background',
          target: 'sidepanel',
        });
        agentLoop = null;
      },

      onError: (error, errorType, recoverable) => {
        sendToSidepanel({
          type: 'AGENT_ERROR',
          error,
          errorType,
          recoverable,
          id: generateId(),
          timestamp: Date.now(),
          source: 'background',
          target: 'sidepanel',
        });
        agentLoop = null;
      },
    };

    // Create and run agent loop
    agentLoop = new AgentLoopController(
      config,
      callbacks,
      permissionManager,
      sendToContentScript,
    );

    await agentLoop.run(text, tabId);
  }

  // --- Handle permission response ---
  function handlePermissionResponse(msg: any) {
    const { choice } = msg;
    console.log('[WebAgent] Permission response:', choice);

    if (pendingPermissionResolve) {
      pendingPermissionResolve(choice as PermissionChoice);
      pendingPermissionResolve = null;
    }

    // If user chose "always allow", save the rule
    if (choice === 'ALWAYS_ALLOW') {
      // Rules are already added by PermissionManager inside the tool execute
      // Save to storage asynchronously
      savePermissionRules();
    }
  }

  // --- Handle stop agent ---
  function handleStopAgent() {
    console.log('[WebAgent] Stop agent requested');
    if (agentLoop) {
      agentLoop.stop();
      agentLoop = null;
    }
  }

  // --- Handle settings update ---
  async function handleSettingsUpdate(msg: any) {
    console.log('[WebAgent] Settings update:', msg.settings);
    await apiSettingsStorage.setValue(msg.settings);
  }

  // --- Save permission rules to storage ---
  async function savePermissionRules() {
    await permissionRulesStorage.setValue(permissionManager.getRules());
  }

  // --- Helper: Send message to sidepanel via Port ---
  function sendToSidepanel(msg: any) {
    if (sidepanelPort) {
      try {
        sidepanelPort.postMessage(msg);
      } catch (err) {
        console.warn('[WebAgent] Failed to send message to sidepanel:', err);
        sidepanelPort = null;
      }
    } else {
      console.warn('[WebAgent] No sidepanel port available');
    }
  }

  // --- Helper: Send message to content script ---
  async function sendToContentScript(tabId: number, msg: any): Promise<any> {
    try {
      const response = await chrome.tabs.sendMessage(tabId, msg);
      return response;
    } catch (err: any) {
      console.log('[WebAgent] Content script not responding, attempting injection...');

      // Check if tab exists and is a valid web page
      try {
        const tab = await chrome.tabs.get(tabId);
        const url = tab.url || '';
        if (!url ||
            url.startsWith('chrome://') ||
            url.startsWith('chrome-extension://') ||
            url.startsWith('about:') ||
            url.startsWith('edge://') ||
            url.startsWith('brave://') ||
            url.startsWith('chrome-error://')) {
          return {
            type: msg.type === 'GET_PAGE_STATE' ? 'PAGE_STATE_RESPONSE' : 'ACTION_RESULT_RESPONSE',
            requestId: msg.requestId || generateId(),
            result: {
              success: false,
              error: 'Cannot run Agent on browser internal pages or error pages. Please navigate to a regular website.',
              errorType: 'INVALID_PAGE' as const,
            },
            pageState: null,
          };
        }
      } catch (tabErr) {
        return {
          type: msg.type === 'GET_PAGE_STATE' ? 'PAGE_STATE_RESPONSE' : 'ACTION_RESULT_RESPONSE',
          requestId: msg.requestId || generateId(),
          result: {
            success: false,
            error: `Tab ${tabId} not found`,
            errorType: 'UNKNOWN_ERROR' as const,
          },
          pageState: null,
        };
      }

      // Try to inject content script
      try {
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ['content-scripts/content.js'],
        });
        console.log('[WebAgent] Content script injected successfully');

        // Wait a bit for the script to initialize
        await new Promise(resolve => setTimeout(resolve, 100));

        // Retry sending message
        const response = await chrome.tabs.sendMessage(tabId, msg);
        return response;
      } catch (injectErr: any) {
        console.error('[WebAgent] Failed to inject content script:', injectErr);

        // Provide specific error message for common failure reasons
        let userMessage = 'Cannot interact with this page.';
        if (injectErr.message?.includes('error page')) {
          userMessage = 'This page failed to load (shows an error page). Please navigate to a working website.';
        } else if (injectErr.message?.includes('not allowed') || injectErr.message?.includes('permission')) {
          userMessage = 'This page does not allow script injection (e.g., Chrome Web Store, Settings pages).';
        } else {
          userMessage = `Cannot inject content script: ${injectErr.message}. Try refreshing the page.`;
        }

        return {
          type: msg.type === 'GET_PAGE_STATE' ? 'PAGE_STATE_RESPONSE' : 'ACTION_RESULT_RESPONSE',
          requestId: msg.requestId || generateId(),
          result: {
            success: false,
            error: userMessage,
            errorType: 'SECURITY_ERROR' as const,
          },
          pageState: null,
        };
      }
    }
  }

  // --- Helper: Generate ID ---
  function generateId(): string {
    return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }
});