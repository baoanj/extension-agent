export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  world: 'MAIN',

  main() {
    console.log('[WebAgent] MAIN world script initialized');

    // --- Error classes ---
    class ElementNotFoundError extends Error { constructor(msg: string) { super(msg); } }
    class ElementNotVisibleError extends Error { constructor(msg: string) { super(msg); } }
    class ElementBlockedError extends Error { constructor(msg: string) { super(msg); } }

    // --- Helper functions ---
    function shouldSkip(el: Element): boolean {
      if (!el || el.nodeType !== Node.ELEMENT_NODE) return true;
      const tag = el.tagName.toLowerCase();
      if (['script', 'style', 'meta', 'link', 'noscript', 'br', 'wbr'].includes(tag)) return true;
      const htmlEl = el as HTMLElement;
      if (htmlEl.style?.display === 'none') return true;
      if (htmlEl.style?.visibility === 'hidden') return true;
      if (el.getAttribute('aria-hidden') === 'true') return true;
      if (htmlEl.offsetWidth === 0 && htmlEl.offsetHeight === 0 && htmlEl.tagName !== 'INPUT') return true;
      return false;
    }

    function getRole(el: Element): string {
      const explicitRole = el.getAttribute('role');
      if (explicitRole) return explicitRole;
      const tagToRole: Record<string, string> = {
        'a': 'link', 'button': 'button', 'input': 'textbox', 'select': 'combobox',
        'textarea': 'textbox', 'img': 'image', 'h1': 'heading', 'h2': 'heading',
        'h3': 'heading', 'h4': 'heading', 'h5': 'heading', 'h6': 'heading',
        'table': 'table', 'nav': 'navigation', 'main': 'main', 'header': 'banner',
        'footer': 'contentinfo', 'aside': 'complementary', 'form': 'form',
        'ul': 'list', 'ol': 'list', 'li': 'listitem', 'details': 'group',
        'summary': 'button', 'dialog': 'dialog', 'section': 'region', 'article': 'article',
      };
      const tag = el.tagName.toLowerCase();
      if (tag === 'input') {
        const inputType = (el as HTMLInputElement).type;
        if (inputType === 'checkbox') return 'checkbox';
        if (inputType === 'radio') return 'radio';
        if (inputType === 'range') return 'slider';
        if (inputType === 'color') return 'colorpicker';
        if (inputType === 'file') return 'fileinput';
        if (inputType === 'submit' || inputType === 'button') return 'button';
        if (inputType === 'search') return 'searchbox';
      }
      return tagToRole[tag] || 'generic';
    }

    function getAccessibleName(el: Element): string {
      const labelledby = el.getAttribute('aria-labelledby');
      if (labelledby) return labelledby.split(' ').map(id => document.getElementById(id)?.textContent?.trim() || '').join(' ').trim();
      const ariaLabel = el.getAttribute('aria-label');
      if (ariaLabel) return ariaLabel.trim();
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
        const label = el.labels?.[0]?.textContent?.trim();
        if (label) return label;
        const placeholder = (el as HTMLInputElement).placeholder;
        if (placeholder) return placeholder;
      }
      if (el instanceof HTMLImageElement) return el.alt?.trim() || '';
      const title = el.getAttribute('title');
      if (title) return title.trim();
      const text = el.textContent?.trim();
      if (text) return truncate(text, 80);
      return '';
    }

    function isElementInteractive(el: Element): boolean {
      const tag = el.tagName.toLowerCase();
      if (['a', 'button', 'input', 'select', 'textarea', 'details', 'summary'].includes(tag)) return true;
      const interactiveRoles = ['button', 'link', 'tab', 'menuitem', 'option', 'checkbox', 'radio', 'switch', 'textbox', 'combobox', 'slider', 'searchbox'];
      const role = el.getAttribute('role');
      if (role && interactiveRoles.includes(role)) return true;
      if (el.hasAttribute('tabindex')) return true;
      if (el.hasAttribute('onclick')) return true;
      if (el.getAttribute('contenteditable') === 'true') return true;
      return false;
    }

    function isEditableElement(el: Element): boolean {
      if (el instanceof HTMLInputElement) return ['text', 'search', 'email', 'url', 'tel', 'password', 'number', 'date', 'time'].includes(el.type);
      if (el instanceof HTMLTextAreaElement) return true;
      if (el.getAttribute('contenteditable') === 'true') return true;
      if (el.getAttribute('role') === 'textbox') return true;
      return false;
    }

    function isCheckableElement(el: Element): boolean {
      if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) return true;
      const role = el.getAttribute('role');
      return role === 'checkbox' || role === 'radio' || role === 'switch';
    }

    function isElementVisible(el: Element): boolean {
      const htmlEl = el as HTMLElement;
      if (htmlEl.offsetWidth === 0 && htmlEl.offsetHeight === 0) return false;
      if (htmlEl.style?.display === 'none') return false;
      if (htmlEl.style?.visibility === 'hidden') return false;
      if (htmlEl.style?.opacity === '0') return false;
      if (el.getAttribute('aria-hidden') === 'true') return false;
      return true;
    }

    function isElementDisabled(el: Element): boolean {
      if (el instanceof HTMLInputElement || el instanceof HTMLButtonElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement || el instanceof HTMLOptionElement) {
        return el.disabled;
      }
      return el.getAttribute('disabled') !== null;
    }

    function getChildren(el: Element): Element[] {
      const children: Element[] = Array.from(el.children);
      if (el.shadowRoot) children.push(...Array.from(el.shadowRoot.children));
      return children;
    }

    function querySelectorAllDeep(selector: string, root: Element | Document): Element[] {
      const results: Element[] = [];
      function traverse(node: Element | Document | ShadowRoot) {
        results.push(...Array.from(node.querySelectorAll(selector)));
        for (const el of Array.from(node.querySelectorAll('*'))) {
          if (el.shadowRoot) traverse(el.shadowRoot);
        }
      }
      traverse(root);
      return results;
    }

    function isInShadowDOM(el: Element): boolean {
      let parent = el.parentNode;
      while (parent) { if (parent instanceof ShadowRoot) return true; parent = parent.parentNode; }
      return false;
    }

    function generateUniqueSelector(el: Element): string {
      if (el.id) return `#${CSS.escape(el.id)}`;
      if (el.className && typeof el.className === 'string') {
        const classes = el.className.split(' ').filter(c => c && !c.startsWith('__'));
        if (classes.length) {
          const selector = classes.map(c => `.${CSS.escape(c)}`).join('');
          if (document.querySelectorAll(selector).length === 1) return selector;
        }
      }
      const tag = el.tagName.toLowerCase();
      const parent = el.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter(c => c.tagName === el.tagName);
        const idx = siblings.indexOf(el) + 1;
        if (siblings.length === 1) return `${generateUniqueSelector(parent)} > ${tag}`;
        return `${generateUniqueSelector(parent)} > ${tag}:nth-child(${idx})`;
      }
      return tag;
    }

    function getElementRect(el: Element): { x: number; y: number; width: number; height: number } {
      const rect = el.getBoundingClientRect();
      return { x: Math.round(rect.left + window.scrollX), y: Math.round(rect.top + window.scrollY), width: Math.round(rect.width), height: Math.round(rect.height) };
    }

    function truncate(str: string, maxLen: number): string {
      if (str.length <= maxLen) return str;
      return str.substring(0, maxLen) + '...';
    }

    function parseKeyCombo(key: string): any {
      const parts = key.split('+');
      const result: any = { ctrlKey: false, shiftKey: false, altKey: false, metaKey: false };
      for (const part of parts) {
        const normalized = part.trim().toLowerCase();
        switch (normalized) {
          case 'ctrl': case 'control': result.ctrlKey = true; break;
          case 'shift': result.shiftKey = true; break;
          case 'alt': result.altKey = true; break;
          case 'meta': case 'cmd': case 'command': result.metaKey = true; break;
          default: result.key = normalized; result.code = keyToCode(normalized);
        }
      }
      return result;
    }

    function keyToCode(key: string): string {
      const map: Record<string, string> = { 'enter': 'Enter', 'tab': 'Tab', 'escape': 'Escape', 'esc': 'Escape', 'backspace': 'Backspace', 'delete': 'Delete', 'space': 'Space', 'arrowup': 'ArrowUp', 'arrowdown': 'ArrowDown', 'arrowleft': 'ArrowLeft', 'arrowright': 'ArrowRight' };
      return map[key] || key;
    }

    function getScrollDeltas(direction: string, amount: number): { x: number; y: number } {
      switch (direction) { case 'up': return { x: 0, y: -amount }; case 'down': return { x: 0, y: amount }; case 'left': return { x: -amount, y: 0 }; case 'right': return { x: amount, y: 0 }; default: return { x: 0, y: amount }; }
    }

    function classifyError(err: Error): string {
      if (err instanceof ElementNotFoundError) return 'ELEMENT_NOT_FOUND';
      if (err instanceof ElementNotVisibleError) return 'ELEMENT_NOT_VISIBLE';
      if (err instanceof ElementBlockedError) return 'ELEMENT_BLOCKED';
      if (err.message.includes('timeout') || err.message.includes('not found within')) return 'ACTION_TIMEOUT';
      if (err.message.includes('Security') || err.message.includes('cross-origin')) return 'SECURITY_ERROR';
      if (err.message.includes('iframe')) return 'IFRAME_ACCESS_ERROR';
      return 'UNKNOWN_ERROR';
    }

    function getRecoveryHint(err: Error): string {
      if (err instanceof ElementNotFoundError) return 'The page may have changed. Re-snapshot the page to find the correct element.';
      if (err instanceof ElementNotVisibleError) return 'Scroll to the element first using scroll with scrollToElement parameter.';
      if (err instanceof ElementBlockedError) return 'Dismiss any overlay/modal before clicking the element.';
      if (err.message.includes('timeout')) return 'Dynamic content may not be loaded yet. Use wait_for_element or wait_for_text first.';
      return 'Try a different approach or re-snapshot the page.';
    }

    // --- DomSnapshotEngine ---
    class DomSnapshotEngine {
      private elementMap: Map<number, Element> = new Map();
      private nextIndex: number = 1;

      snapshot(includeInteractiveOnly?: boolean): any {
        this.elementMap.clear();
        this.nextIndex = 1;
        const interactiveElements = this.extractInteractiveElements(document.body);
        const accessibilityTree = includeInteractiveOnly
          ? this.serializeInteractiveOnly(interactiveElements)
          : this.buildAndSerializeTree(document.body, 0);
        return {
          url: window.location.href, title: document.title, accessibilityTree, interactiveElements,
          viewport: { width: window.innerWidth, height: window.innerHeight },
          scrollPosition: { x: window.scrollX, y: window.scrollY },
          focusedElement: this.getFocusedElementIndex(),
          selection: this.getSelectionInfo(),
        };
      }

      getElementByIndex(index: number): Element | null { return this.elementMap.get(index) ?? null; }

      private buildAndSerializeTree(root: Element | Document, depth: number): string {
        const lines: string[] = [];
        const self = this;
        function traverse(node: Element, d: number) {
          if (lines.join('\n').length > 8000 || d > 12) return;
          if (shouldSkip(node)) return;
          const role = getRole(node);
          const name = getAccessibleName(node);
          const isInteractive = isElementInteractive(node);
          const index = isInteractive ? self.assignIndex(node) : undefined;
          const indent = '  '.repeat(d);
          let line = `${indent}[${index ?? '-'}] ${role} "${name}"`;
          const tag = node.tagName.toLowerCase();
          if (tag === 'input' || tag === 'textarea') {
            const value = (node as HTMLInputElement).value;
            if (value) line += ` value="${truncate(value, 50)}"`;
            const inputType = (node as HTMLInputElement).type;
            if (inputType !== 'text') line += ` type="${inputType}"`;
          }
          if (tag === 'a' && node instanceof HTMLAnchorElement) line += ` href="${truncate(node.href, 80)}"`;
          if (tag === 'select') line += ` options=${(node as HTMLSelectElement).options.length}`;
          if (tag === 'img' && node instanceof HTMLImageElement) line += ` alt="${truncate(node.alt || '', 50)}"`;
          if ((node as HTMLElement).disabled) line += ' [disabled]';
          lines.push(line);
          for (const child of getChildren(node)) traverse(child, d + 1);
        }
        traverse(root as Element, 0);
        return lines.join('\n');
      }

      private serializeInteractiveOnly(elements: any[]): string {
        return elements.map(el => {
          let line = `[${el.index}] ${el.role} "${el.name}"`;
          if (el.currentValue) line += ` value="${truncate(el.currentValue, 50)}"`;
          if (el.isDisabled) line += ' [disabled]';
          if (el.options) line += ` options=${el.options.length}`;
          return line;
        }).join('\n');
      }

      private extractInteractiveElements(root: Element): any[] {
        const elements: any[] = [];
        const interactiveSelectors = 'a,button,input,select,textarea,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="option"],[role="checkbox"],[role="radio"],[role="switch"],[role="textbox"],[role="combobox"],[role="slider"],[tabindex],details,summary,[onclick],[contenteditable="true"]';
        const allInteractive = querySelectorAllDeep(interactiveSelectors, root);
        for (const el of allInteractive) {
          if (shouldSkip(el)) continue;
          const index = this.nextIndex++;
          this.elementMap.set(index, el);
          const role = getRole(el);
          const name = getAccessibleName(el);
          const rect = getElementRect(el);
          const tag = el.tagName.toLowerCase();
          const elementInfo: any = {
            index, role, name, tagName: tag, selector: generateUniqueSelector(el), boundingBox: rect,
            isEditable: isEditableElement(el), isCheckable: isCheckableElement(el),
            isSelectable: tag === 'select' || role === 'combobox',
            isDisabled: isElementDisabled(el), isVisible: isElementVisible(el),
            isInShadowDOM: isInShadowDOM(el), isInIframe: false,
          };
          if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) elementInfo.currentValue = el.value;
          if (el instanceof HTMLSelectElement) {
            elementInfo.options = Array.from(el.options).map(opt => ({ value: opt.value, label: opt.text, selected: opt.selected }));
            elementInfo.currentValue = el.value;
          }
          if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) elementInfo.currentValue = el.checked ? 'checked' : 'unchecked';
          elements.push(elementInfo);
        }
        const iframes = root.querySelectorAll('iframe');
        for (const iframe of Array.from(iframes)) {
          try {
            const iframeDoc = (iframe as HTMLIFrameElement).contentDocument;
            if (iframeDoc && iframeDoc.body) {
              const iframeInteractive = querySelectorAllDeep(interactiveSelectors, iframeDoc.body);
              for (const el of iframeInteractive) {
                if (shouldSkip(el)) continue;
                const index = this.nextIndex++;
                this.elementMap.set(index, el);
                elements.push({ index, role: getRole(el), name: getAccessibleName(el), tagName: el.tagName.toLowerCase(), selector: generateUniqueSelector(el), boundingBox: getElementRect(el), isEditable: isEditableElement(el), isCheckable: isCheckableElement(el), isSelectable: el.tagName.toLowerCase() === 'select', isDisabled: isElementDisabled(el), isVisible: isElementVisible(el), isInShadowDOM: isInShadowDOM(el), isInIframe: true, iframeIndex: -1 });
              }
            }
          } catch { /* Cross-origin iframe */ }
        }
        return elements;
      }

      private getFocusedElementIndex(): number | null {
        const focused = document.activeElement;
        if (!focused) return null;
        for (const [index, el] of this.elementMap.entries()) { if (el === focused) return index; }
        return null;
      }

      private getSelectionInfo(): any | null {
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed) return null;
        return { text: selection.toString(), startElement: -1, endElement: -1 };
      }

      private assignIndex(el: Element): number {
        for (const [idx, element] of this.elementMap.entries()) { if (element === el) return idx; }
        const index = this.nextIndex++;
        this.elementMap.set(index, el);
        return index;
      }
    }

    // --- ActionExecutor ---
    class ActionExecutor {
      private snapshotEngine: DomSnapshotEngine;
      constructor(snapshotEngine: DomSnapshotEngine) { this.snapshotEngine = snapshotEngine; }

      async execute(action: any): Promise<any> {
        try { return { success: true, data: await this.dispatchAction(action) }; }
        catch (err: any) { return { success: false, error: err.message, errorType: classifyError(err), recoveryHint: getRecoveryHint(err) }; }
      }

      private async dispatchAction(action: any): Promise<any> {
        switch (action.type) {
          case 'click': return this.click(action);
          case 'type_text': return this.typeText(action);
          case 'press_key': return this.pressKey(action);
          case 'select_option': return this.selectOption(action);
          case 'check_checkbox': return this.checkCheckbox(action);
          case 'upload_file': return this.uploadFile(action);
          case 'drag_and_drop': return this.dragAndDrop(action);
          case 'hover': return this.hover(action);
          case 'scroll': return this.scroll(action);
          case 'focus': return this.focus(action);
          case 'set_value': return this.setValue(action);
          case 'switch_iframe': return this.switchIframe(action);
          case 'dismiss_dialog': return this.dismissDialog(action);
          case 'get_page_state': return this.snapshotEngine.snapshot(action.includeInteractiveOnly);
          case 'get_element_info': return this.getElementInfo(action);
          case 'get_selected_text': return this.getSelectedText();
          case 'get_page_url': return { url: window.location.href, title: document.title };
          case 'search_page': return this.searchPage(action);
          case 'extract_text': return this.extractText(action);
          case 'execute_js': return this.executeJs(action);
          default: throw new Error(`Unknown action type: ${action.type}`);
        }
      }

      private findElement(index: number): Element {
        const el = this.snapshotEngine.getElementByIndex(index);
        if (!el) throw new ElementNotFoundError(`Element index ${index} not found`);
        if (!isElementVisible(el)) throw new ElementNotVisibleError(`Element ${index} is not visible`);
        return el;
      }

      private click(action: any): any {
        const el = this.findElement(action.index);
        const rect = el.getBoundingClientRect();
        const topEl = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        if (topEl !== el && !el.contains(topEl)) throw new ElementBlockedError(`Element ${action.index} is blocked by overlay`);
        (el as HTMLElement).scrollIntoView({ behavior: 'instant', block: 'center' });
        el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }));
        el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false, cancelable: true }));
        if (action.doubleClick) { el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true })); }
        else { el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true })); el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); }
        return { clicked: true, elementName: getAccessibleName(el) };
      }

      private typeText(action: any): any {
        const el = this.findElement(action.index);
        const input = el as HTMLInputElement | HTMLTextAreaElement;
        if (!isEditableElement(el)) throw new Error(`Element ${action.index} is not editable`);
        (el as HTMLElement).focus();
        if (action.clearFirst !== false) {
          const setter = Object.getOwnPropertyDescriptor(input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')?.set;
          if (setter) setter.call(input, ''); else input.value = '';
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }
        const setter2 = Object.getOwnPropertyDescriptor(input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')?.set;
        if (setter2) setter2.call(input, action.text); else input.value = action.text;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        if (action.pressEnter) { el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); el.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', bubbles: true })); el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true })); }
        return { typed: true, currentValue: input.value };
      }

      private pressKey(action: any): any {
        if (action.index) { (this.findElement(action.index) as HTMLElement).focus(); }
        const parts = parseKeyCombo(action.key);
        const target = action.index ? this.findElement(action.index) : document.activeElement || document;
        for (const kind of ['keydown', 'keypress', 'keyup'] as const) {
          const init: KeyboardEventInit = { key: parts.key, code: parts.code, bubbles: true, cancelable: true };
          if (parts.ctrlKey) init.ctrlKey = true; if (parts.shiftKey) init.shiftKey = true; if (parts.altKey) init.altKey = true; if (parts.metaKey) init.metaKey = true;
          target.dispatchEvent(new KeyboardEvent(kind, init));
        }
        if (action.key === 'Enter' && target instanceof HTMLElement) {
          if (['button', 'link'].includes(getRole(target)) || target.tagName === 'A' || target.tagName === 'BUTTON') target.click();
        }
        return { pressed: true, key: action.key };
      }

      private selectOption(action: any): any {
        const el = this.findElement(action.index);
        const select = el as HTMLSelectElement;
        if (select.tagName !== 'SELECT') throw new Error(`Element ${action.index} is not a native select.`);
        let option: HTMLOptionElement | null | undefined = null;
        if (action.value) option = select.options.namedItem(action.value) ?? Array.from(select.options).find(o => o.value === action.value);
        else if (action.label) option = Array.from(select.options).find(o => o.text === action.label || o.text.includes(action.label));
        if (!option) throw new Error(`Option "${action.value || action.label}" not found`);
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
        if (setter) setter.call(select, option.value); else select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        select.dispatchEvent(new Event('input', { bubbles: true }));
        return { selected: true, value: option.value, label: option.text };
      }

      private checkCheckbox(action: any): any {
        const el = this.findElement(action.index);
        const input = el as HTMLInputElement;
        if (input.type === 'checkbox' || input.type === 'radio') { input.checked = action.checked; input.dispatchEvent(new MouseEvent('click', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); input.dispatchEvent(new Event('input', { bubbles: true })); }
        else (el as HTMLElement).click();
        return { checked: action.checked, elementName: getAccessibleName(el) };
      }

      private uploadFile(action: any): any {
        const el = this.findElement(action.index);
        const input = el as HTMLInputElement;
        if (input.type !== 'file') throw new Error(`Element ${action.index} is not a file input`);
        if (action.usePicker) { input.click(); return { filePickerOpened: true }; }
        if (action.fileName && action.fileContent) {
          const file = new File([atob(action.fileContent)], action.fileName, { type: action.mimeType || 'text/plain' });
          const dt = new DataTransfer(); dt.items.add(file); input.files = dt.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
          return { uploaded: true, fileName: action.fileName };
        }
        input.click(); return { filePickerOpened: true };
      }

      private dragAndDrop(action: any): any {
        const source = this.findElement(action.sourceIndex);
        const target = this.findElement(action.targetIndex);
        const sRect = source.getBoundingClientRect(), tRect = target.getBoundingClientRect();
        const dt = new DataTransfer();
        source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: sRect.left + sRect.width / 2, clientY: sRect.top + sRect.height / 2 }));
        target.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: tRect.left + tRect.width / 2, clientY: tRect.top + tRect.height / 2 }));
        target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: tRect.left + tRect.width / 2, clientY: tRect.top + tRect.height / 2 }));
        target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: tRect.left + tRect.width / 2, clientY: tRect.top + tRect.height / 2 }));
        source.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
        return { dragged: true, from: action.sourceIndex, to: action.targetIndex };
      }

      private hover(action: any): any {
        const el = this.findElement(action.index);
        (el as HTMLElement).scrollIntoView({ behavior: 'instant', block: 'center' });
        el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }));
        el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false, cancelable: true }));
        el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true }));
        return { hovered: true, elementName: getAccessibleName(el) };
      }

      private scroll(action: any): any {
        if (action.scrollToElement) { (this.findElement(action.scrollToElement) as HTMLElement).scrollIntoView({ behavior: 'instant', block: 'center' }); return { scrolled: true }; }
        const deltas = getScrollDeltas(action.direction || 'down', action.amount || 300);
        if (action.index) (this.findElement(action.index) as HTMLElement).scrollBy(deltas.x, deltas.y);
        else window.scrollBy(deltas.x, deltas.y);
        return { scrolled: true, newScrollPosition: { x: window.scrollX, y: window.scrollY } };
      }

      private focus(action: any): any { const el = this.findElement(action.index); (el as HTMLElement).focus(); return { focused: true, elementName: getAccessibleName(el) }; }

      private setValue(action: any): any {
        const el = this.findElement(action.index); const input = el as HTMLInputElement;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (setter) setter.call(input, action.value); else input.value = action.value;
        input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }));
        return { valueSet: true, currentValue: input.value };
      }

      private switchIframe(action: any): any {
        if (action.frameIndex === null) return { switched: true, frameUrl: window.location.href };
        const iframeEl = this.findElement(action.frameIndex);
        if (!(iframeEl instanceof HTMLIFrameElement)) throw new Error(`Element ${action.frameIndex} is not an iframe`);
        try { const doc = iframeEl.contentDocument; if (!doc) throw new Error('Cannot access iframe (cross-origin)'); return { switched: true, frameUrl: iframeEl.src }; }
        catch { throw new Error('Cannot access iframe (cross-origin)'); }
      }

      private dismissDialog(action: any): any {
        if (action.closeButtonIndex) { (this.findElement(action.closeButtonIndex) as HTMLElement).click(); return { dismissed: true, method: 'closeButton' }; }
        if (action.useEscape !== false) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true })); return { dismissed: true, method: 'escape' }; }
        for (const sel of ['[aria-label="Close"]', '[aria-label="close"]', '.close', '.modal-close', 'button[data-dismiss="modal"]']) {
          const el = document.querySelector(sel); if (el) { (el as HTMLElement).click(); return { dismissed: true, method: 'autoCloseButton' }; }
        }
        throw new Error('No close button found and Escape did not dismiss the dialog');
      }

      private getElementInfo(action: any): any {
        const el = this.findElement(action.index); const rect = el.getBoundingClientRect();
        return { tagName: el.tagName.toLowerCase(), role: getRole(el), name: getAccessibleName(el), attributes: Object.fromEntries(Array.from(el.attributes).map(a => [a.name, a.value])), boundingBox: { x: rect.left, y: rect.top, width: rect.width, height: rect.height }, isVisible: isElementVisible(el), isDisabled: isElementDisabled(el), isEditable: isEditableElement(el), innerHTML: truncate(el.innerHTML, 500), textContent: truncate(el.textContent || '', 500) };
      }

      private getSelectedText(): any { return { text: window.getSelection()?.toString() || '' }; }

      private searchPage(action: any): any {
        const query = action.query.toLowerCase(); const maxResults = action.maxResults || 10; const results: any[] = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
        while (walker.nextNode() && results.length < maxResults) { const el = walker.currentNode as Element; const text = el.textContent || ''; if (text.toLowerCase().includes(query)) results.push({ index: -1, name: getAccessibleName(el), role: getRole(el), textMatch: truncate(text, 200) }); }
        return { results, totalFound: results.length };
      }

      private extractText(action: any): any {
        const maxLen = action.maxLength || 5000;
        if (action.index) return { text: truncate(this.findElement(action.index).textContent || '', maxLen) };
        return { text: truncate(document.body.textContent || '', maxLen) };
      }

      private executeJs(action: any): any {
        try { const result = (0, eval)(action.expression); return { result: typeof result === 'object' ? JSON.stringify(result) : String(result) }; }
        catch (err: any) { return { error: err.message }; }
      }
    }

    // --- Initialize engines ---
    const snapshotEngine = new DomSnapshotEngine();
    const actionExecutor = new ActionExecutor(snapshotEngine);

    // --- Message bridge from ISOLATED world ---
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.data?.source !== 'WEBAGENT_ISOLATED') return;
      handleBridgeMessage(event.data);
    });

    async function handleBridgeMessage(msg: any) {
      try {
        switch (msg.type) {
          case 'GET_PAGE_STATE': {
            const pageState = snapshotEngine.snapshot(msg.includeInteractiveOnly);
            window.postMessage({ type: 'PAGE_STATE_RESPONSE', requestId: msg.requestId, pageState, source: 'WEBAGENT_MAIN' }, '*');
            break;
          }
          case 'EXECUTE_ACTION': {
            const result = await actionExecutor.execute(msg.action);
            const modifyingActions = ['click', 'type_text', 'press_key', 'select_option', 'check_checkbox', 'upload_file', 'drag_and_drop', 'hover', 'set_value', 'switch_iframe', 'dismiss_dialog', 'go_to_url'];
            if (modifyingActions.includes(msg.action?.type) && result.success) result.newPageState = snapshotEngine.snapshot();
            window.postMessage({ type: 'ACTION_RESULT_RESPONSE', requestId: msg.requestId, result, source: 'WEBAGENT_MAIN' }, '*');
            break;
          }
          case 'WAIT_FOR_ELEMENT': {
            const result = await waitForElement(msg);
            window.postMessage({ type: 'WAIT_FOR_RESULT_RESPONSE', requestId: msg.requestId, found: result.found, pageState: result.found ? snapshotEngine.snapshot() : undefined, error: result.error, source: 'WEBAGENT_MAIN' }, '*');
            break;
          }
          case 'WAIT_FOR_TEXT': {
            const result = await waitForText(msg.text, msg.timeoutMs);
            window.postMessage({ type: 'WAIT_FOR_RESULT_RESPONSE', requestId: msg.requestId, found: result.found, pageState: result.found ? snapshotEngine.snapshot() : undefined, error: result.error, source: 'WEBAGENT_MAIN' }, '*');
            break;
          }
          case 'WAIT_FOR_PAGE_LOAD': {
            await waitForPageLoad(msg.timeoutMs);
            window.postMessage({ type: 'WAIT_FOR_RESULT_RESPONSE', requestId: msg.requestId, found: true, pageState: snapshotEngine.snapshot(), source: 'WEBAGENT_MAIN' }, '*');
            break;
          }
          default:
            window.postMessage({ type: 'ACTION_RESULT_RESPONSE', requestId: msg.requestId, result: { success: false, error: `Unknown message type: ${msg.type}` }, source: 'WEBAGENT_MAIN' }, '*');
        }
      } catch (err: any) {
        window.postMessage({ type: 'ACTION_RESULT_RESPONSE', requestId: msg.requestId, result: { success: false, error: err.message || 'Unknown error in MAIN world', errorType: 'UNKNOWN_ERROR' }, source: 'WEBAGENT_MAIN' }, '*');
      }
    }

    async function waitForElement(msg: any): Promise<{ found: boolean; error?: string }> {
      const startTime = Date.now(); const timeout = msg.timeoutMs || 5000;
      while (Date.now() - startTime < timeout) {
        if (msg.selector) { const el = document.querySelector(msg.selector); if (el) return { found: true }; }
        if (msg.role || msg.name) {
          for (const el of document.querySelectorAll('*')) {
            if (msg.role && getRole(el) === msg.role && (!msg.name || getAccessibleName(el).includes(msg.name))) return { found: true };
          }
        }
        await sleep(200);
      }
      return { found: false, error: `Element not found within ${timeout}ms` };
    }

    async function waitForText(text: string, timeoutMs: number = 5000): Promise<{ found: boolean; error?: string }> {
      const startTime = Date.now();
      while (Date.now() - startTime < timeoutMs) { if (document.body.textContent?.includes(text)) return { found: true }; await sleep(200); }
      return { found: false, error: `Text "${text}" not found within ${timeoutMs}ms` };
    }

    async function waitForPageLoad(timeoutMs: number = 10000): Promise<void> {
      if (document.readyState === 'complete') return;
      const startTime = Date.now();
      while (Date.now() - startTime < timeoutMs) {
        await sleep(200);
        if (document.readyState === 'complete') return;
      }
    }

    function sleep(ms: number): Promise<void> { return new Promise(resolve => setTimeout(resolve, ms)); }
  },
});