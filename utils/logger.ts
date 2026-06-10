// ============================================================
// Logger — Structured logging for debugging
// ============================================================

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LOG_PREFIX = '[WebAgent]';

export function log(level: LogLevel, context: string, message: string, data?: any): void {
  const timestamp = new Date().toISOString();
  const prefix = `${LOG_PREFIX} [${context}]`;

  const logFn = {
    debug: console.debug,
    info: console.info,
    warn: console.warn,
    error: console.error,
  }[level];

  if (data) {
    logFn(`${timestamp} ${prefix} ${message}`, data);
  } else {
    logFn(`${timestamp} ${prefix} ${message}`);
  }
}

export const logger = {
  debug: (context: string, message: string, data?: any) => log('debug', context, message, data),
  info: (context: string, message: string, data?: any) => log('info', context, message, data),
  warn: (context: string, message: string, data?: any) => log('warn', context, message, data),
  error: (context: string, message: string, data?: any) => log('error', context, message, data),
};