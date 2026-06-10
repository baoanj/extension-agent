import { z } from 'zod';

// ============================================================
// Tool definitions — Zod schemas + metadata for LLM tools
// ============================================================

export type PermissionTier = 'AUTO' | 'CONFIRM' | 'CONFIRM_ALWAYS';

export interface ToolDef {
  description: string;
  parameters: z.ZodType;
  modifiesPage: boolean;
  tier: PermissionTier;
}

export const toolDefinitions: Record<string, ToolDef> = {
  // ===== PAGE OBSERVATION (AUTO) =====

  get_page_state: {
    description: 'Get the current page state including URL, title, accessibility tree, and indexed interactive elements. Use this to understand the current page layout and available actions.',
    parameters: z.object({
      includeInteractiveOnly: z.boolean().default(false)
        .describe('If true, only include interactive elements in the tree (saves tokens for large pages)'),
    }),
    modifiesPage: false,
    tier: 'AUTO',
  },

  get_element_info: {
    description: 'Get detailed information about a specific element by its index. Returns attributes, bounding box, current value, visibility status, and parent context.',
    parameters: z.object({
      index: z.number().int().positive()
        .describe('The element index from the accessibility tree'),
    }),
    modifiesPage: false,
    tier: 'AUTO',
  },

  get_selected_text: {
    description: 'Get the currently selected/highlighted text on the page.',
    parameters: z.object({}),
    modifiesPage: false,
    tier: 'AUTO',
  },

  get_page_url: {
    description: 'Get the current page URL and title.',
    parameters: z.object({}),
    modifiesPage: false,
    tier: 'AUTO',
  },

  search_page: {
    description: 'Search for text on the page. Returns matching elements with their indices and context.',
    parameters: z.object({
      query: z.string().describe('Text to search for'),
      maxResults: z.number().default(10).describe('Maximum results to return'),
    }),
    modifiesPage: false,
    tier: 'AUTO',
  },

  extract_text: {
    description: 'Extract text content from the page or a specific element. Returns the raw text.',
    parameters: z.object({
      index: z.number().int().positive().optional()
        .describe('Element index to extract text from (omit for full page text)'),
      maxLength: z.number().default(5000).describe('Maximum text length to return'),
    }),
    modifiesPage: false,
    tier: 'AUTO',
  },

  // ===== WAIT/DYNAMIC (AUTO) =====

  wait_for_element: {
    description: 'Wait for an element matching a selector or role to appear on the page. Returns the new page state when element appears.',
    parameters: z.object({
      selector: z.string().optional().describe('CSS selector to wait for'),
      role: z.string().optional().describe('ARIA role to wait for'),
      name: z.string().optional().describe('Accessible name to wait for'),
      timeoutMs: z.number().default(5000).describe('Maximum wait in milliseconds'),
    }),
    modifiesPage: false,
    tier: 'AUTO',
  },

  wait_for_text: {
    description: 'Wait for specific text to appear on the page. Useful after actions that trigger dynamic content loading.',
    parameters: z.object({
      text: z.string().describe('Text to wait for'),
      timeoutMs: z.number().default(5000).describe('Maximum wait in milliseconds'),
    }),
    modifiesPage: false,
    tier: 'AUTO',
  },

  wait_for_navigation: {
    description: 'Wait for the page URL to change (navigation to complete). Returns the new page state.',
    parameters: z.object({
      expectedUrl: z.string().optional().describe('Expected URL pattern after navigation'),
      timeoutMs: z.number().default(10000).describe('Maximum wait in milliseconds'),
    }),
    modifiesPage: false,
    tier: 'AUTO',
  },

  wait_for_page_load: {
    description: 'Wait for the current page to finish loading after a navigation action. Returns the new page state.',
    parameters: z.object({
      timeoutMs: z.number().default(10000).describe('Maximum wait time in milliseconds'),
    }),
    modifiesPage: false,
    tier: 'AUTO',
  },

  wait_seconds: {
    description: 'Wait for a specified number of seconds. Use sparingly -- prefer wait_for_element or wait_for_text for dynamic content.',
    parameters: z.object({
      seconds: z.number().min(0.5).max(10).describe('Seconds to wait'),
    }),
    modifiesPage: false,
    tier: 'AUTO',
  },

  // ===== NAVIGATION (CONFIRM) =====

  go_to_url: {
    description: 'Navigate to a URL. This will change the page context entirely. Confirm before navigating.',
    parameters: z.object({
      url: z.string().describe('The URL to navigate to'),
    }),
    modifiesPage: true,
    tier: 'CONFIRM',
  },

  go_back: {
    description: 'Go back to the previous page in browser history.',
    parameters: z.object({}),
    modifiesPage: true,
    tier: 'CONFIRM',
  },

  go_forward: {
    description: 'Go forward to the next page in browser history.',
    parameters: z.object({}),
    modifiesPage: true,
    tier: 'CONFIRM',
  },

  switch_tab: {
    description: 'Switch to a different browser tab by its index. Returns the new tab\'s page state.',
    parameters: z.object({
      tabIndex: z.number().int().describe('The tab index (0-based) to switch to'),
    }),
    modifiesPage: true,
    tier: 'CONFIRM',
  },

  // ===== INTERACTION (CONFIRM) =====

  click: {
    description: 'Click an element by its index. Use for buttons, links, and other clickable elements. The element will be scrolled into view if needed.',
    parameters: z.object({
      index: z.number().int().positive().describe('Element index to click'),
      button: z.enum(['left', 'right', 'middle']).default('left')
        .describe('Mouse button for the click'),
      doubleClick: z.boolean().default(false).describe('Whether to double-click'),
    }),
    modifiesPage: true,
    tier: 'CONFIRM',
  },

  type_text: {
    description: 'Type text into an input field or textarea. By default clears existing text first. Set clearFirst=false to append.',
    parameters: z.object({
      index: z.number().int().positive().describe('Element index to type into'),
      text: z.string().describe('The text to type'),
      clearFirst: z.boolean().default(true).describe('Clear existing text before typing'),
      pressEnter: z.boolean().default(false).describe('Press Enter after typing'),
    }),
    modifiesPage: true,
    tier: 'CONFIRM',
  },

  press_key: {
    description: 'Press a keyboard key or key combination. Examples: "Enter", "Tab", "Escape", "Ctrl+A", "Ctrl+C", "ArrowDown". Dispatched at the currently focused element.',
    parameters: z.object({
      key: z.string().describe('Key or key combo to press (e.g., "Enter", "Ctrl+A")'),
      index: z.number().int().positive().optional()
        .describe('Optional: element index to focus first before pressing key'),
    }),
    modifiesPage: true,
    tier: 'CONFIRM',
  },

  select_option: {
    description: 'Select an option in a dropdown/select element by value or label.',
    parameters: z.object({
      index: z.number().int().positive().describe('Select element index'),
      value: z.string().optional().describe('Option value to select'),
      label: z.string().optional().describe('Option label to select (alternative to value)'),
    }),
    modifiesPage: true,
    tier: 'CONFIRM',
  },

  check_checkbox: {
    description: 'Check or uncheck a checkbox or radio button.',
    parameters: z.object({
      index: z.number().int().positive().describe('Checkbox/radio element index'),
      checked: z.boolean().describe('True to check, false to uncheck'),
    }),
    modifiesPage: true,
    tier: 'CONFIRM',
  },

  upload_file: {
    description: 'Upload a file to a file input element. Either triggers the native file picker or uploads content directly.',
    parameters: z.object({
      index: z.number().int().positive().describe('File input element index'),
      fileName: z.string().optional().describe('Name of the file to upload'),
      fileContent: z.string().optional().describe('Base64-encoded file content'),
      mimeType: z.string().optional().describe('MIME type of the file'),
      usePicker: z.boolean().default(false)
        .describe('If true, opens native file picker (user must select manually)'),
    }),
    modifiesPage: true,
    tier: 'CONFIRM',
  },

  drag_and_drop: {
    description: 'Drag an element and drop it on a target element. Simulates the full drag sequence.',
    parameters: z.object({
      sourceIndex: z.number().int().positive().describe('Element to drag'),
      targetIndex: z.number().int().positive().describe('Element to drop onto'),
      offsetX: z.number().default(0).describe('Offset from center of source for grab point'),
      offsetY: z.number().default(0).describe('Offset from center of target for drop point'),
    }),
    modifiesPage: true,
    tier: 'CONFIRM',
  },

  hover: {
    description: 'Hover over an element. Useful for revealing tooltips, dropdown menus, hover cards, or preview panels.',
    parameters: z.object({
      index: z.number().int().positive().describe('Element index to hover over'),
    }),
    modifiesPage: true,
    tier: 'CONFIRM',
  },

  scroll: {
    description: 'Scroll the page or a specific element.',
    parameters: z.object({
      direction: z.enum(['up', 'down', 'left', 'right']).default('down'),
      amount: z.number().default(300).describe('Pixels to scroll'),
      index: z.number().int().positive().optional()
        .describe('Optional: element index to scroll (instead of page)'),
      scrollToElement: z.number().int().positive().optional()
        .describe('Scroll to bring this element into view'),
    }),
    modifiesPage: false,
    tier: 'CONFIRM',
  },

  focus: {
    description: 'Focus an element. Useful before typing or pressing keys.',
    parameters: z.object({
      index: z.number().int().positive().describe('Element index to focus'),
    }),
    modifiesPage: false,
    tier: 'CONFIRM',
  },

  set_value: {
    description: 'Set the value of an input element directly (bypasses normal input events). Use for range sliders, color pickers, and other special inputs.',
    parameters: z.object({
      index: z.number().int().positive().describe('Element index'),
      value: z.string().describe('The value to set'),
    }),
    modifiesPage: true,
    tier: 'CONFIRM',
  },

  switch_iframe: {
    description: 'Switch the active context to an iframe. All subsequent actions will operate within this iframe. Set frameIndex to null to switch back to the top-level page.',
    parameters: z.object({
      frameIndex: z.number().int().positive().nullable()
        .describe('Iframe element index, or null to switch back to top-level'),
    }),
    modifiesPage: true,
    tier: 'CONFIRM',
  },

  dismiss_dialog: {
    description: 'Dismiss a modal, popup, or overlay dialog. Clicks the close/dismiss button or presses Escape.',
    parameters: z.object({
      closeButtonIndex: z.number().int().positive().optional()
        .describe('Index of the close/dismiss button'),
      useEscape: z.boolean().default(true)
        .describe('Try pressing Escape to dismiss (fallback if no close button index)'),
    }),
    modifiesPage: true,
    tier: 'CONFIRM',
  },

  // ===== DANGEROUS (CONFIRM_ALWAYS) =====

  execute_js: {
    description: 'Execute a JavaScript expression in the page context. DANGEROUS -- always requires confirmation. Use only when other tools cannot accomplish the task.',
    parameters: z.object({
      expression: z.string().describe('JavaScript expression to execute'),
      description: z.string().describe('Human-readable description of what this JS does'),
    }),
    modifiesPage: true,
    tier: 'CONFIRM_ALWAYS',
  },
};