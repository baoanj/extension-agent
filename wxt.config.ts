import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'Web Agent',
    description: 'LLM-powered browser agent that controls web pages through natural language',
    version: '1.0.0',
    permissions: [
      'sidePanel',
      'scripting',
      'activeTab',
      'storage',
      'webNavigation',
      'tabs',
    ],
    host_permissions: ['<all_urls>'],
    side_panel: {
      default_path: 'sidepanel/index.html',
    },
    action: {
      default_title: 'Open Web Agent',
    },
    web_accessible_resources: [
      {
        resources: ['content-main.js'],
        matches: ['<all_urls>'],
      },
    ],
  },
});