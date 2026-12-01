/** Structured logging. stderr only, JSON Lines. Never stdout. */
const LEVELS: Record<string, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const REDACT_KEYS = ['password', 'token', 'secret', 'authorization', 'cookie', 'apikey', 'privatekey'];
const MAX_RECORDS = 1000;

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = REDACT_KEYS.some((r) => key.toLowerCase().includes(r)) ? '[redacted]' : redact(item);
    }
    return out;
  }
  return value;
}

export class Logger {
  private written = 0;
  private threshold: number;

  constructor(private readonly moduleId: string, private readonly callId = '',
              level = process.env.LEGO_LOG_LEVEL ?? 'info') {
    this.threshold = LEVELS[String(level).toLowerCase()] ?? LEVELS.info;
  }

  debug(msg: string, fields: Record<string, unknown> = {}): void { this.emit('debug', msg, fields); }
  info(msg: string, fields: Record<string, unknown> = {}): void { this.emit('info', msg, fields); }
  warn(msg: string, fields: Record<string, unknown> = {}): void { this.emit('warn', msg, fields); }
  error(msg: string, fields: Record<string, unknown> = {}): void { this.emit('error', msg, fields); }

  private emit(level: string, msg: string, fields: Record<string, unknown>): void {
    if (LEVELS[level] < this.threshold || this.written >= MAX_RECORDS) return;
    const record: Record<string, unknown> = {
      ts: new Date().toISOString(), level, msg, module: this.moduleId,
      ...(this.callId ? { callId: this.callId } : {}),
      ...(redact(fields) as Record<string, unknown>),
    };
    try {
      process.stderr.write(`${JSON.stringify(record)}\n`);
      this.written += 1;
    } catch { /* logging must never change behaviour */ }
  }
}
