export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  // Use ISOLATED world (default) to access chrome.runtime API
  // Bridge messages to MAIN world script via window.postMessage

  main() {
    console.log('[WebAgent] Content script initialized (ISOLATED world - message bridge)');

    // --- Inject MAIN world script ---
    const script = document.createElement('script');
    script.src = chrome.runtime.getURL('content-main.js');
    script.type = 'text/javascript';
    (document.head || document.documentElement).appendChild(script);
    script.onload = () => script.remove();
    script.onerror = () => console.error('[WebAgent] Failed to load MAIN world script');

    // --- Message listener from background ---
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg.type === 'PING') {
        // Simple ping to verify content script is present
        sendResponse({ type: 'PONG', timestamp: Date.now() });
        return false; // Synchronous response
      }

      // Forward message to MAIN world script
      const requestId = msg.requestId || generateId();

      // Set up listener for response from MAIN world
      const responseHandler = (event: MessageEvent) => {
        if (event.source === window &&
            event.data?.type?.endsWith('_RESPONSE') &&
            event.data?.requestId === requestId) {
          window.removeEventListener('message', responseHandler);
          sendResponse(event.data);
        }
      };
      window.addEventListener('message', responseHandler);

      // Send message to MAIN world
      window.postMessage({ ...msg, requestId, source: 'WEBAGENT_ISOLATED' }, '*');

      // Keep channel open for async response
      return true;
    });

    function generateId(): string {
      return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    }

    // Signal ready
    chrome.runtime.sendMessage({ type: 'CONTENT_SCRIPT_READY' }).catch(() => {});
  },
});