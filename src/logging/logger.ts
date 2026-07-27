import fs from 'node:fs';
import path from 'node:path';
import winston from 'winston';
import type { LogLevel } from '../config/config.js';
import { getLogsDir } from '../config/paths.js';

/** Winston logger instance used throughout the application. */
export type Logger = winston.Logger;

/** Options controlling logger construction. */
export interface LoggerOptions {
  /** Base log level for the console transport. */
  level: LogLevel;
  /** CLI home directory (used to locate the log folder). */
  homeDir: string;
  /** When true, forces the level to `debug` regardless of {@link level}. */
  verbose?: boolean;
  /** When true, suppresses the console transport (file logging still runs). */
  quietConsole?: boolean;
}

const consoleFormat = winston.format.combine(
  winston.format.colorize({ all: false }),
  winston.format.timestamp({ format: 'HH:mm:ss' }),
  winston.format.printf(({ timestamp, level, message, ...meta }) => {
    const extra = Object.keys(meta).length > 0 ? ` ${safeStringify(meta)}` : '';
    return `${String(timestamp)} ${level} ${String(message)}${extra}`;
  }),
);

const fileFormat = winston.format.combine(
  winston.format.timestamp(),
  winston.format.errors({ stack: true }),
  winston.format.json(),
);

/**
 * Create a configured Winston logger with a colorized console transport plus
 * rotating-friendly `app.log` (all levels) and `error.log` (errors only) file
 * transports.
 *
 * @param options - {@link LoggerOptions} controlling level and destinations.
 * @returns A ready-to-use {@link Logger}.
 */
export function createLogger(options: LoggerOptions): Logger {
  const logsDir = getLogsDir(options.homeDir);
  fs.mkdirSync(logsDir, { recursive: true });

  const level = options.verbose ? 'debug' : options.level;
  const transports: winston.transport[] = [
    new winston.transports.File({
      filename: path.join(logsDir, 'error.log'),
      level: 'error',
      format: fileFormat,
      maxsize: 5 * 1024 * 1024,
      maxFiles: 5,
    }),
    new winston.transports.File({
      filename: path.join(logsDir, 'app.log'),
      level: 'debug',
      format: fileFormat,
      maxsize: 10 * 1024 * 1024,
      maxFiles: 5,
    }),
  ];

  if (!options.quietConsole) {
    transports.push(new winston.transports.Console({ level, format: consoleFormat }));
  }

  return winston.createLogger({ level, transports });
}

/**
 * Create a logger that discards all output. Useful as a safe default in tests
 * or library contexts where logging is not desired.
 *
 * @returns A silent {@link Logger}.
 */
export function createSilentLogger(): Logger {
  return winston.createLogger({ silent: true, transports: [new winston.transports.Console()] });
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return '[unserializable]';
  }
}
