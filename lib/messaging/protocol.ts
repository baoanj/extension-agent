// ============================================================
// Message Protocol — All message types between extension components
// ============================================================

// --- Base types ---
export type MessageSource = 'sidepanel' | 'background' | 'content';
export type MessageTarget = 'sidepanel' | 'background' | 'content';

interface BaseMessage {
  id: string;
  timestamp: number;
  source: MessageSource;
  target: MessageTarget;
}

// --- Permission types ---
export type PermissionTier = 'AUTO' | 'CONFIRM' | 'CONFIRM_ALWAYS';
export type PermissionChoice = 'ALLOW_ONCE' | 'ALWAYS_ALLOW' | 'DENY';

interface AlwaysAllowRule {
  toolName: string;
  pattern: string; // "*" = all, "click:*" = all clicks, "click:button" = click buttons only
  domain?: string; // optional: only always-allow on specific domains
  createdAt: number;
}

// --- Action types ---
export type ActionType =
  // Page observation
  | 'get_page_state'
  | 'get_element_info'
  | 'get_selected_text'
  | 'get_page_url'
  | 'search_page'
  | 'extract_text'
  // Wait
  | 'wait_for_element'
  | 'wait_for_text'
  | 'wait_for_navigation'
  | 'wait_for_page_load'
  | 'wait_seconds'
  // Navigation
  | 'go_to_url'
  | 'go_back'
  | 'go_forward'
  | 'switch_tab'
  // Interaction
  | 'click'
  | 'type_text'
  | 'press_key'
  | 'select_option'
  | 'check_checkbox'
  | 'upload_file'
  | 'drag_and_drop'
  | 'hover'
  | 'scroll'
  | 'focus'
  | 'set_value'
  | 'switch_iframe'
  | 'dismiss_dialog'
  // Utility
  | 'execute_js';

// --- Error types ---
export type ErrorType =
  | 'ELEMENT_NOT_FOUND'
  | 'ELEMENT_NOT_VISIBLE'
  | 'ELEMENT_BLOCKED'
  | 'ELEMENT_DISABLED'
  | 'ACTION_TIMEOUT'
  | 'SECURITY_ERROR'
  | 'IFRAME_ACCESS_ERROR'
  | 'UNKNOWN_ERROR';

// --- Action Command ---
export interface ActionCommand {
  type: ActionType;
  [key: string]: unknown;
}

// --- Action Result ---
export interface ActionResult {
  success: boolean;
  data?: unknown;
  error?: string;
  errorType?: ErrorType;
  recoveryHint?: string;
  newPageState?: PageSnapshot;
}

// --- DOM Snapshot types ---
export interface AxNode {
  role: string;
  name: string;
  index?: number; // Assigned only if interactive
  tagName: string;
  attributes: Record<string, string>;
  children: AxNode[];
  depth: number;
  isInteractive: boolean;
  isInShadowDOM: boolean;
  iframeSrc?: string;
}

export interface IndexedElement {
  index: number;
  role: string;
  name: string;
  tagName: string;
  selector: string;
  boundingBox: { x: number; y: number; width: number; height: number };
  isEditable: boolean;
  isCheckable: boolean;
  isSelectable: boolean;
  options?: { value: string; label: string; selected: boolean }[];
  currentValue?: string;
  isDisabled: boolean;
  isVisible: boolean;
  isInShadowDOM: boolean;
  isInIframe: boolean;
  iframeIndex?: number;
}

export interface PageSnapshot {
  url: string;
  title: string;
  accessibilityTree: string;
  interactiveElements: IndexedElement[];
  viewport: { width: number; height: number };
  scrollPosition: { x: number; y: number };
  focusedElement: number | null;
  selection: { text: string; startElement: number; endElement: number } | null;
}

// --- Agent state types ---
export type AgentStatus = 'idle' | 'thinking' | 'acting' | 'observing' | 'streaming' | 'error';

export interface StepInfo {
  stepNumber: number;
  status: AgentStatus;
  toolCalls?: ToolCallInfo[];
  toolResults?: ToolResultInfo[];
  text?: string;
  finishReason?: string;
}

export interface ToolCallInfo {
  toolName: string;
  args: Record<string, unknown>;
}

export interface ToolResultInfo {
  toolName: string;
  result: ActionResult;
}

export interface PermissionRequest {
  requestId: string;
  toolName: string;
  params: Record<string, unknown>;
  description: string;
  tier: PermissionTier;
}

// --- Chat message types ---
export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolInvocations?: ToolInvocationInfo[];
  timestamp: number;
  isStreaming?: boolean;
}

export interface ToolInvocationInfo {
  toolCallId: string;
  toolName: string;
  params: Record<string, unknown>;
  result?: unknown;
  status: 'pending_confirmation' | 'executing' | 'completed' | 'failed';
  humanDescription: string;
}

// --- Settings types ---
export interface ApiSettings {
  apiUrl: string;
  model: string;
  apiKey: string;
  maxSteps: number;
  temperature: number;
}

export interface UiSettings {
  theme: 'system' | 'light' | 'dark';
  showToolInvocations: boolean;
  autoSnapshotAfterAction: boolean;
  confirmNavigation: boolean;
  confirmInteraction: boolean;
}

// ============================================================
// Message types for each communication channel
// ============================================================

// --- Sidepanel → Background ---
export interface UserChatMessage extends BaseMessage {
  type: 'USER_CHAT_MESSAGE';
  text: string;
  tabId: number;
}

export interface SettingsUpdateMessage extends BaseMessage {
  type: 'SETTINGS_UPDATE';
  settings: ApiSettings;
}

export interface PermissionResponseMessage extends BaseMessage {
  type: 'PERMISSION_RESPONSE';
  requestId: string;
  choice: PermissionChoice;
}

export interface StopAgentMessage extends BaseMessage {
  type: 'STOP_AGENT';
}

// --- Background → Sidepanel (via Port streaming) ---
export interface AgentStepUpdate extends BaseMessage {
  type: 'AGENT_STEP_UPDATE';
  step: StepInfo;
}

export interface AgentStreamText extends BaseMessage {
  type: 'AGENT_STREAM_TEXT';
  textDelta: string;
}

export interface PermissionRequestMessage extends BaseMessage {
  type: 'PERMISSION_REQUEST';
  request: PermissionRequest;
}

export interface AgentCompleteMessage extends BaseMessage {
  type: 'AGENT_COMPLETE';
  finalText: string;
}

export interface AgentErrorMessage extends BaseMessage {
  type: 'AGENT_ERROR';
  error: string;
  errorType: string;
  recoverable: boolean;
}

// --- Background → Content Script ---
export interface GetPageStateMessage {
  type: 'GET_PAGE_STATE';
  includeInteractiveOnly?: boolean;
}

export interface ExecuteActionMessage {
  type: 'EXECUTE_ACTION';
  action: ActionCommand;
}

export interface WaitForElementMessage {
  type: 'WAIT_FOR_ELEMENT';
  selector?: string;
  role?: string;
  name?: string;
  timeoutMs: number;
}

export interface WaitForTextMessage {
  type: 'WAIT_FOR_TEXT';
  text: string;
  timeoutMs: number;
}

export interface WaitForNavigationMessage {
  type: 'WAIT_FOR_NAVIGATION';
  expectedUrl?: string;
  timeoutMs: number;
}

export interface WaitForPageLoadMessage {
  type: 'WAIT_FOR_PAGE_LOAD';
  timeoutMs: number;
}

// --- Content Script → Background ---
export interface PageStateResponse {
  type: 'PAGE_STATE_RESPONSE';
  requestId: string;
  pageState: PageSnapshot;
}

export interface ActionResultResponse {
  type: 'ACTION_RESULT_RESPONSE';
  requestId: string;
  result: ActionResult;
}

export interface ContentScriptReady {
  type: 'CONTENT_SCRIPT_READY';
}

export interface WaitForResultResponse {
  type: 'WAIT_FOR_RESULT_RESPONSE';
  requestId: string;
  found: boolean;
  pageState?: PageSnapshot;
  error?: string;
}

// --- Union types for convenience ---
export type SidepanelToBackgroundMessage =
  | UserChatMessage
  | SettingsUpdateMessage
  | PermissionResponseMessage
  | StopAgentMessage;

export type BackgroundToSidepanelMessage =
  | AgentStepUpdate
  | AgentStreamText
  | PermissionRequestMessage
  | AgentCompleteMessage
  | AgentErrorMessage;

export type BackgroundToContentMessage =
  | GetPageStateMessage
  | ExecuteActionMessage
  | WaitForElementMessage
  | WaitForTextMessage
  | WaitForNavigationMessage
  | WaitForPageLoadMessage;

export type ContentToBackgroundMessage =
  | PageStateResponse
  | ActionResultResponse
  | ContentScriptReady
  | WaitForResultResponse;