// ============================================================
// Permission types — Tier definitions and rule matching
// ============================================================

export type PermissionTier = 'AUTO' | 'CONFIRM' | 'CONFIRM_ALWAYS';
export type PermissionChoice = 'ALLOW_ONCE' | 'ALWAYS_ALLOW' | 'DENY';

export interface AlwaysAllowRule {
  toolName: string;
  pattern: string; // "*" = all, "click:*" = all clicks, "click:button" = click buttons only
  domain?: string; // optional: only always-allow on specific domains
  createdAt: number;
}

// Tool tier mapping
export const TOOL_TIERS: Record<string, PermissionTier> = {
  // READ — auto-execute
  get_page_state: 'AUTO',
  get_element_info: 'AUTO',
  get_selected_text: 'AUTO',
  get_page_url: 'AUTO',
  search_page: 'AUTO',
  extract_text: 'AUTO',

  // WAIT — auto-execute (passive observations)
  wait_for_element: 'AUTO',
  wait_for_text: 'AUTO',
  wait_for_navigation: 'AUTO',
  wait_for_page_load: 'AUTO',
  wait_seconds: 'AUTO',

  // NAVIGATE — confirm once, option to always allow for domain
  go_to_url: 'CONFIRM',
  go_back: 'CONFIRM',
  go_forward: 'CONFIRM',
  switch_tab: 'CONFIRM',

  // INTERACT — confirm once, option to always allow for element type on domain
  click: 'CONFIRM',
  type_text: 'CONFIRM',
  press_key: 'CONFIRM',
  select_option: 'CONFIRM',
  check_checkbox: 'CONFIRM',
  scroll: 'CONFIRM',
  hover: 'CONFIRM',
  drag_and_drop: 'CONFIRM',
  upload_file: 'CONFIRM',
  focus: 'CONFIRM',
  set_value: 'CONFIRM',
  switch_iframe: 'CONFIRM',
  dismiss_dialog: 'CONFIRM',

  // DANGEROUS — always confirm, no "always allow" option
  execute_js: 'CONFIRM_ALWAYS',
};

// Human-readable descriptions for permission requests
export function describeAction(toolName: string, params: Record<string, unknown>): string {
  switch (toolName) {
    case 'click':
      return `Click element [${params.index}]`;
    case 'type_text':
      return `Type "${params.text}" into element [${params.index}]`;
    case 'press_key':
      return `Press key "${params.key}"`;
    case 'select_option':
      return `Select option "${params.value || params.label}" in element [${params.index}]`;
    case 'check_checkbox':
      return `${params.checked ? 'Check' : 'Uncheck'} element [${params.index}]`;
    case 'go_to_url':
      return `Navigate to ${params.url}`;
    case 'go_back':
      return 'Go back to previous page';
    case 'go_forward':
      return 'Go forward to next page';
    case 'switch_tab':
      return `Switch to tab ${params.tabIndex}`;
    case 'scroll':
      return `Scroll ${params.direction} by ${params.amount}px`;
    case 'hover':
      return `Hover over element [${params.index}]`;
    case 'drag_and_drop':
      return `Drag element [${params.sourceIndex}] to [${params.targetIndex}]`;
    case 'upload_file':
      return `Upload file to element [${params.index}]`;
    case 'set_value':
      return `Set value "${params.value}" on element [${params.index}]`;
    case 'switch_iframe':
      return params.frameIndex ? `Switch to iframe [${params.frameIndex}]` : 'Switch back to top-level page';
    case 'dismiss_dialog':
      return 'Dismiss dialog/popup';
    case 'execute_js':
      return `Execute JavaScript: "${params.description}"`;
    default:
      return `Execute action: ${toolName}`;
  }
}