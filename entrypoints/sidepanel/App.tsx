import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ChatMessage,
  AgentStatus,
  StepInfo,
  PermissionRequest,
  PermissionChoice,
  ToolInvocationInfo,
} from '@/lib/messaging/protocol';
import { apiSettingsStorage } from '@/storage/settings';

// ============================================================
// Main App Component
// ============================================================

export default function App() {
  const [view, setView] = useState<'chat' | 'settings'>('chat');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<AgentStatus>('idle');
  const [currentStep, setCurrentStep] = useState<StepInfo | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const [pendingPermission, setPendingPermission] = useState<PermissionRequest | null>(null);
  const [inputValue, setInputValue] = useState('');
  const [tabId, setTabId] = useState<number | null>(null);

  const portRef = useRef<chrome.runtime.Port | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // --- Initialize Port connection ---
  useEffect(() => {
    const port = chrome.runtime.connect({ name: 'agent-channel' });
    portRef.current = port;

    port.onMessage.addListener((msg) => {
      handlePortMessage(msg);
    });

    port.onDisconnect.addListener(() => {
      console.log('[Sidepanel] Port disconnected');
      portRef.current = null;
    });

    // Get current tab ID and request background to inject content script
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]?.id) {
        setTabId(tabs[0].id);

        // Ask background to ensure content script is injected on this tab
        chrome.runtime.sendMessage({
          type: 'ENSURE_CONTENT_SCRIPT',
          tabId: tabs[0].id,
        }).catch(() => {
          // Background might not be ready yet
        });
      }
    });

    return () => {
      port.disconnect();
    };
  }, []);

  // --- Handle incoming messages from background ---
  const handlePortMessage = useCallback((msg: any) => {
    switch (msg.type) {
      case 'AGENT_STEP_UPDATE':
        setCurrentStep(msg.step);
        setStatus(msg.step.status);
        break;

      case 'AGENT_STREAM_TEXT':
        setStreamingText((prev) => prev + msg.textDelta);
        break;

      case 'PERMISSION_REQUEST':
        setPendingPermission(msg.request);
        break;

      case 'AGENT_COMPLETE':
        // Add assistant message
        const assistantMessage: ChatMessage = {
          id: generateId(),
          role: 'assistant',
          content: streamingText || msg.finalText,
          timestamp: Date.now(),
        };
        setMessages((prev) => [...prev, assistantMessage]);
        setStreamingText('');
        setStatus('idle');
        setCurrentStep(null);
        break;

      case 'AGENT_ERROR':
        setStatus('error');
        // Add error message
        const errorMessage: ChatMessage = {
          id: generateId(),
          role: 'assistant',
          content: `❌ Error: ${msg.error}${msg.recoverable ? ' (recoverable)' : ''}`,
          timestamp: Date.now(),
        };
        setMessages((prev) => [...prev, errorMessage]);
        break;

      default:
        console.log('[Sidepanel] Unknown message:', msg.type);
    }
  }, [streamingText]);

  // --- Send message ---
  const sendMessage = useCallback(() => {
    if (!inputValue.trim() || status !== 'idle' || !tabId) return;

    const userMessage: ChatMessage = {
      id: generateId(),
      role: 'user',
      content: inputValue.trim(),
      timestamp: Date.now(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInputValue('');
    setStatus('thinking');

    // Send to background
    portRef.current?.postMessage({
      type: 'USER_CHAT_MESSAGE',
      text: userMessage.content,
      tabId,
      id: generateId(),
      timestamp: Date.now(),
      source: 'sidepanel',
      target: 'background',
    });
  }, [inputValue, status, tabId]);

  // --- Respond to permission request ---
  const respondToPermission = useCallback((choice: PermissionChoice) => {
    if (!pendingPermission) return;

    portRef.current?.postMessage({
      type: 'PERMISSION_RESPONSE',
      requestId: pendingPermission.requestId,
      choice,
      id: generateId(),
      timestamp: Date.now(),
      source: 'sidepanel',
      target: 'background',
    });

    setPendingPermission(null);
  }, [pendingPermission]);

  // --- Stop agent ---
  const stopAgent = useCallback(() => {
    portRef.current?.postMessage({
      type: 'STOP_AGENT',
      id: generateId(),
      timestamp: Date.now(),
      source: 'sidepanel',
      target: 'background',
    });
    setStatus('idle');
    setCurrentStep(null);
  }, []);

  // --- Auto-scroll to bottom ---
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingText]);

  // --- Handle Enter key ---
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  return (
    <div className="app">
      {/* Header */}
      <header className="header">
        <h1>Web Agent</h1>
        <div className="header-nav">
          <button
            className={view === 'chat' ? 'active' : ''}
            onClick={() => setView('chat')}
          >
            Chat
          </button>
          <button
            className={view === 'settings' ? 'active' : ''}
            onClick={() => setView('settings')}
          >
            Settings
          </button>
        </div>
      </header>

      {/* Main content */}
      <main className="main">
        {view === 'chat' ? (
          <ChatView
            messages={messages}
            status={status}
            currentStep={currentStep}
            streamingText={streamingText}
            inputValue={inputValue}
            onInputChange={setInputValue}
            onKeyDown={handleKeyDown}
            onSend={sendMessage}
            onStop={stopAgent}
            messagesEndRef={messagesEndRef}
          />
        ) : (
          <SettingsPanel />
        )}
      </main>

      {/* Permission Dialog */}
      {pendingPermission && (
        <PermissionDialog
          request={pendingPermission}
          onChoice={respondToPermission}
        />
      )}
    </div>
  );
}

// ============================================================
// Chat View Component
// ============================================================

interface ChatViewProps {
  messages: ChatMessage[];
  status: AgentStatus;
  currentStep: StepInfo | null;
  streamingText: string;
  inputValue: string;
  onInputChange: (value: string) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onSend: () => void;
  onStop: () => void;
  messagesEndRef: React.RefObject<HTMLDivElement | null>;
}

function ChatView({
  messages,
  status,
  currentStep,
  streamingText,
  inputValue,
  onInputChange,
  onKeyDown,
  onSend,
  onStop,
  messagesEndRef,
}: ChatViewProps) {
  return (
    <>
      {/* Status indicator */}
      <StatusIndicator status={status} step={currentStep} />

      {/* Message list */}
      <div className="message-list">
        {messages.length === 0 && (
          <div className="empty-state">
            <p>👋 Welcome to Web Agent!</p>
            <p>Tell me what you'd like to do on this page.</p>
            <p className="examples">
              Examples:<br />
              • "Describe the current page"<br />
              • "Click the login button"<br />
              • "Fill in the search form with 'hello world'"<br />
              • "Help me complete this questionnaire"
            </p>
          </div>
        )}

        {messages.map((msg) => (
          <MessageItem key={msg.id} message={msg} />
        ))}

        {/* Streaming text */}
        {streamingText && (
          <div className="message assistant streaming">
            <div className="content">{streamingText}</div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <ChatInput
        value={inputValue}
        onChange={onInputChange}
        onKeyDown={onKeyDown}
        onSend={onSend}
        onStop={onStop}
        isRunning={status !== 'idle'}
      />
    </>
  );
}

// ============================================================
// Status Indicator Component
// ============================================================

interface StatusIndicatorProps {
  status: AgentStatus;
  step: StepInfo | null;
}

function StatusIndicator({ status, step }: StatusIndicatorProps) {
  const config = {
    idle: { label: 'Ready', color: 'gray', icon: '○' },
    thinking: { label: 'Thinking...', color: 'blue', icon: '◎' },
    acting: { label: 'Acting...', color: 'orange', icon: '▶' },
    observing: { label: 'Observing...', color: 'green', icon: '🔍' },
    streaming: { label: 'Responding...', color: 'purple', icon: '✎' },
    error: { label: 'Error', color: 'red', icon: '✕' },
  };

  const { label, color, icon } = config[status];

  return (
    <div className={`status-indicator ${color}`}>
      <span className="icon">{icon}</span>
      <span className="label">{label}</span>
      {step?.toolCalls && step.toolCalls.length > 0 && (
        <span className="tool-info">
          : {step.toolCalls[0].toolName}
        </span>
      )}
    </div>
  );
}

// ============================================================
// Message Item Component
// ============================================================

interface MessageItemProps {
  message: ChatMessage;
}

function MessageItem({ message }: MessageItemProps) {
  return (
    <div className={`message ${message.role}`}>
      <div className="role-label">
        {message.role === 'user' ? '👤 You' : '🤖 Agent'}
      </div>
      <div className="content">{message.content}</div>
      {message.toolInvocations && message.toolInvocations.length > 0 && (
        <div className="tool-invocations">
          {message.toolInvocations.map((inv) => (
            <ToolInvocation key={inv.toolCallId} invocation={inv} />
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================================
// Tool Invocation Component
// ============================================================

interface ToolInvocationProps {
  invocation: ToolInvocationInfo;
}

function ToolInvocation({ invocation }: ToolInvocationProps) {
  const [expanded, setExpanded] = useState(false);

  const statusIcon = {
    pending_confirmation: '⏳',
    executing: '⚙️',
    completed: '✅',
    failed: '❌',
  }[invocation.status];

  return (
    <div className={`tool-invocation ${invocation.status}`}>
      <div
        className="tool-header"
        onClick={() => setExpanded(!expanded)}
      >
        <span className="status-icon">{statusIcon}</span>
        <span className="tool-name">{invocation.toolName}</span>
        <span className="description">{invocation.humanDescription}</span>
        <span className="expand-icon">{expanded ? '▼' : '▶'}</span>
      </div>
      {expanded && (
        <div className="tool-details">
          <div className="params">
            <strong>Parameters:</strong>
            <pre>{JSON.stringify(invocation.params, null, 2)}</pre>
          </div>
          {invocation.result && (
            <div className="result">
              <strong>Result:</strong>
              <pre>{JSON.stringify(invocation.result, null, 2)}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================
// Chat Input Component
// ============================================================

interface ChatInputProps {
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onSend: () => void;
  onStop: () => void;
  isRunning: boolean;
}

function ChatInput({
  value,
  onChange,
  onKeyDown,
  onSend,
  onStop,
  isRunning,
}: ChatInputProps) {
  return (
    <div className="chat-input">
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Tell the agent what to do..."
        rows={1}
        disabled={isRunning}
      />
      {isRunning ? (
        <button className="stop-button" onClick={onStop}>
          ⏹ Stop
        </button>
      ) : (
        <button className="send-button" onClick={onSend} disabled={!value.trim()}>
          Send
        </button>
      )}
    </div>
  );
}

// ============================================================
// Permission Dialog Component
// ============================================================

interface PermissionDialogProps {
  request: PermissionRequest;
  onChoice: (choice: PermissionChoice) => void;
}

function PermissionDialog({ request, onChoice }: PermissionDialogProps) {
  return (
    <div className="permission-overlay">
      <div className="permission-dialog">
        <h3>🔐 Action Confirmation</h3>
        <p className="description">{request.description}</p>
        <div className="action-details">
          <span>Tool: <strong>{request.toolName}</strong></span>
        </div>
        <div className="buttons">
          <button
            className="allow-once"
            onClick={() => onChoice('ALLOW_ONCE')}
          >
            Allow Once
          </button>
          {request.tier !== 'CONFIRM_ALWAYS' && (
            <button
              className="always-allow"
              onClick={() => onChoice('ALWAYS_ALLOW')}
            >
              Always Allow
            </button>
          )}
          <button
            className="deny"
            onClick={() => onChoice('DENY')}
          >
            Deny
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// Settings Panel Component
// ============================================================

function SettingsPanel() {
  const [apiUrl, setApiUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [maxSteps, setMaxSteps] = useState(15);
  const [loading, setLoading] = useState(true);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);

  // Load settings from storage on mount
  useEffect(() => {
    apiSettingsStorage.getValue().then((settings) => {
      setApiUrl(settings.apiUrl);
      setModel(settings.model);
      setApiKey(settings.apiKey);
      setMaxSteps(settings.maxSteps);
      setLoading(false);
    });
  }, []);

  const handleSave = async () => {
    const settings = {
      apiUrl,
      model,
      apiKey,
      maxSteps,
      temperature: 0,
    };

    // Save using WXT storage API (consistent with background)
    await apiSettingsStorage.setValue(settings);

    // Also notify background (in case it's already running)
    chrome.runtime.sendMessage({
      type: 'SETTINGS_UPDATE',
      settings,
      id: generateId(),
      timestamp: Date.now(),
      source: 'sidepanel',
      target: 'background',
    }).catch(() => {
      // Background might not be ready, but storage is already saved
    });

    setTestResult('✅ Settings saved successfully!');
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);

    try {
      const response = await fetch(`${apiUrl}/models`, {
        headers: apiKey ? { 'Authorization': `Bearer ${apiKey}` } : {},
      });

      if (response.ok) {
        setTestResult('✅ Connection successful!');
      } else if (response.status === 401) {
        setTestResult('❌ Invalid API key (401 Unauthorized)');
      } else if (response.status === 404) {
        setTestResult('❌ Endpoint not found (404). Check your API URL.');
      } else {
        setTestResult(`❌ Error: ${response.status} ${response.statusText}`);
      }
    } catch (err: any) {
      setTestResult(`❌ Network error: ${err.message}`);
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return <div className="settings-panel"><p>Loading settings...</p></div>;
  }

  return (
    <div className="settings-panel">
      <h2>⚙️ Settings</h2>

      <div className="setting-group">
        <label>API URL</label>
        <input
          type="url"
          value={apiUrl}
          onChange={(e) => setApiUrl(e.target.value)}
          placeholder="https://api.openai.com/v1"
        />
        <span className="hint">OpenAI-compatible endpoint (OpenAI, Azure, local LLMs, etc.)</span>
      </div>

      <div className="setting-group">
        <label>Model</label>
        <input
          type="text"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder="gpt-4o"
        />
        <span className="hint">Model ID (e.g., gpt-4o, gpt-3.5-turbo, claude-3-opus via proxy)</span>
      </div>

      <div className="setting-group">
        <label>API Key</label>
        <input
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="sk-..."
        />
        <span className="hint">Stored locally in your browser. Never sent to third parties.</span>
      </div>

      <div className="setting-group">
        <label>Max Steps: {maxSteps}</label>
        <input
          type="range"
          min="1"
          max="30"
          value={maxSteps}
          onChange={(e) => setMaxSteps(Number(e.target.value))}
        />
        <span className="hint">Maximum tool-calling rounds per agent run (higher = more complex tasks)</span>
      </div>

      <div className="buttons-row">
        <button className="save-button" onClick={handleSave}>
          Save Settings
        </button>
        <button className="test-button" onClick={handleTestConnection} disabled={testing}>
          {testing ? 'Testing...' : 'Test Connection'}
        </button>
      </div>

      {testResult && (
        <div className="test-result">{testResult}</div>
      )}

      <div className="info">
        <p>💡 Your API key is stored locally in your browser.</p>
        <p>Supports any OpenAI-compatible endpoint.</p>
      </div>
    </div>
  );
}

// ============================================================
// Helpers
// ============================================================

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}