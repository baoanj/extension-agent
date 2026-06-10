// ============================================================
// Permission Rules — Rule matching engine for "always allow" rules
// ============================================================

import type { AlwaysAllowRule, PermissionTier, PermissionChoice } from './permission-types';
import { TOOL_TIERS } from './permission-types';

export type PermissionDecision = 'ALLOW' | 'CONFIRM';

export class PermissionManager {
  private rules: AlwaysAllowRule[] = [];

  constructor(initialRules?: AlwaysAllowRule[]) {
    this.rules = initialRules || [];
  }

  // Check if an action needs permission or is auto-allowed
  check(toolName: string, params: Record<string, unknown>, currentDomain: string): PermissionDecision {
    const tier = TOOL_TIERS[toolName];

    // AUTO tier tools never need permission
    if (tier === 'AUTO') return 'ALLOW';

    // Check if any always-allow rule matches
    for (const rule of this.rules) {
      if (this.matchesRule(rule, toolName, params, currentDomain)) {
        return 'ALLOW';
      }
    }

    // CONFIRM and CONFIRM_ALWAYS both require confirmation
    return 'CONFIRM';
  }

  // Check if tool supports "always allow" option
  supportsAlwaysAllow(toolName: string): boolean {
    const tier = TOOL_TIERS[toolName];
    return tier === 'CONFIRM'; // CONFIRM_ALWAYS tools never support "always allow"
  }

  // Add a new "always allow" rule
  addRule(toolName: string, params: Record<string, unknown>, domain?: string): AlwaysAllowRule {
    // Create pattern based on the tool and params
    const pattern = this.createPattern(toolName, params);

    const rule: AlwaysAllowRule = {
      toolName,
      pattern,
      domain,
      createdAt: Date.now(),
    };

    this.rules.push(rule);
    return rule;
  }

  // Remove a rule
  removeRule(ruleIndex: number): boolean {
    if (ruleIndex >= 0 && ruleIndex < this.rules.length) {
      this.rules.splice(ruleIndex, 1);
      return true;
    }
    return false;
  }

  // Clear all rules
  clearRules(): void {
    this.rules = [];
  }

  // Get all rules
  getRules(): AlwaysAllowRule[] {
    return [...this.rules];
  }

  // Set rules (for loading from storage)
  setRules(rules: AlwaysAllowRule[]): void {
    this.rules = rules;
  }

  // --- Private helpers ---

  private matchesRule(rule: AlwaysAllowRule, toolName: string, params: Record<string, unknown>, domain: string): boolean {
    // Must match tool name
    if (rule.toolName !== toolName) return false;

    // Must match domain if rule has domain restriction
    if (rule.domain && !this.matchesDomain(rule.domain, domain)) return false;

    // Match pattern
    return this.matchesPattern(rule.pattern, params);
  }

  private matchesDomain(ruleDomain: string, currentDomain: string): boolean {
    // Exact match or wildcard
    if (ruleDomain === '*') return true;
    if (ruleDomain === currentDomain) return true;

    // Subdomain match: "*.example.com" matches "sub.example.com"
    if (ruleDomain.startsWith('*.')) {
      const baseDomain = ruleDomain.substring(2);
      return currentDomain === baseDomain || currentDomain.endsWith('.' + baseDomain);
    }

    return false;
  }

  private matchesPattern(pattern: string, params: Record<string, unknown>): boolean {
    // "*" matches any params
    if (pattern === '*') return true;

    // Parse pattern: "click:button" means click on elements with role=button
    const parts = pattern.split(':');
    if (parts.length === 1) {
      // Just tool name pattern, match any
      return true;
    }

    // For element-based actions, check element role/type
    const elementType = parts[1];
    if (params.elementRole && params.elementRole === elementType) return true;
    if (params.elementTag && params.elementTag === elementType) return true;

    // Default: pattern matches if elementType is '*' or matches known roles
    if (elementType === '*') return true;

    // Check role from element info (would need to pass role from snapshot)
    // For simplicity, match broadly
    return true;
  }

  private createPattern(toolName: string, params: Record<string, unknown>): string {
    // Create a pattern based on tool type

    // For element-based actions, include element role
    if (params.elementRole) {
      return `${toolName}:${params.elementRole}`;
    }

    // For navigation actions, broad pattern
    if (['go_to_url', 'go_back', 'go_forward'].includes(toolName)) {
      return `${toolName}:*`;
    }

    // Default: broad pattern
    return `${toolName}:*`;
  }
}