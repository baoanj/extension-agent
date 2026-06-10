// ============================================================
// System prompt builder — Constructs dynamic system prompt with page state
// ============================================================

import type { PageSnapshot, IndexedElement } from '@/lib/messaging/protocol';

export function buildSystemPrompt(pageState: PageSnapshot): string {
  return `You are a browser automation agent. You control a web page through an accessibility tree representation with indexed interactive elements.

## Current Page State
URL: ${pageState.url}
Title: ${pageState.title}
Viewport: ${pageState.viewport.width}x${pageState.viewport.height}
Scroll: x=${pageState.scrollPosition.x}, y=${pageState.scrollPosition.y}

## Accessibility Tree
${pageState.accessibilityTree}

## Interactive Elements
${formatInteractiveElements(pageState.interactiveElements)}

## Instructions
- Use element indices (e.g., [5]) to identify elements for actions
- Before acting, observe the page state carefully using get_page_state
- After actions that change the page, you will receive an updated page state
- If an element is not visible, scroll to it first
- If an action fails, reflect on the error and try a different approach
- For multi-step tasks, break them down into individual actions
- For form filling: type into each field separately using type_text
- For dropdowns: use select_option, not click
- For checkboxes/radios: use check_checkbox
- For hover menus or tooltips: use hover first, then click the revealed element
- For elements inside iframes: use switch_iframe first, then operate within the iframe
- Always confirm navigation actions since they change the page context
- When you complete a task, summarize what you did
- When you cannot complete a task, explain what went wrong
- Prefer wait_for_element or wait_for_text over wait_seconds for dynamic content
- If a page is very large, use get_page_state with includeInteractiveOnly=true to save context`;
}

function formatInteractiveElements(elements: IndexedElement[]): string {
  if (!elements || elements.length === 0) return 'No interactive elements found';

  const lines: string[] = [];
  for (const el of elements) {
    let line = `[${el.index}] ${el.role} "${el.name}"`;

    if (el.currentValue) {
      line += ` value="${el.currentValue.substring(0, 50)}"`;
    }
    if (el.isDisabled) {
      line += ' [disabled]';
    }
    if (el.isSelectable && el.options) {
      const optSummary = el.options
        .filter(o => o.selected)
        .map(o => o.label)
        .join(', ');
      line += ` selected="${optSummary}"`;
      line += ` (${el.options.length} options)`;
    }
    if (el.isInIframe) {
      line += ' [in iframe]';
    }
    if (el.isInShadowDOM) {
      line += ' [in shadow DOM]';
    }

    lines.push(line);
  }

  return lines.join('\n');
}