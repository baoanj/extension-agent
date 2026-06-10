// ============================================================
// Storage — WXT storage definitions for settings, permissions, conversations
// ============================================================

import { storage } from 'wxt/utils/storage';
import type { ApiSettings, UiSettings, AlwaysAllowRule, ChatMessage } from '@/lib/messaging/protocol';

// --- API Settings ---
export const apiSettingsStorage = storage.defineItem<ApiSettings>('local:apiSettings', {
  defaultValue: {
    apiUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o',
    apiKey: '',
    maxSteps: 15,
    temperature: 0,
  },
});

// --- UI Settings ---
export const uiSettingsStorage = storage.defineItem<UiSettings>('local:uiSettings', {
  defaultValue: {
    theme: 'system',
    showToolInvocations: true,
    autoSnapshotAfterAction: true,
    confirmNavigation: true,
    confirmInteraction: true,
  },
});

// --- Permission Rules ---
export const permissionRulesStorage = storage.defineItem<AlwaysAllowRule[]>('local:permissionRules', {
  defaultValue: [],
});

// --- Conversations ---
export interface Conversation {
  id: string;
  tabId: number;
  url: string;
  title: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export const conversationsStorage = storage.defineItem<Conversation[]>('local:conversations', {
  defaultValue: [],
});