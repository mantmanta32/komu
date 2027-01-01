import type { ToastNotification, TradingSettings, TradingSignal } from '../types/trading';

const DB_NAME = 'UTC_KOMUTA_DB';
const DB_VERSION = 1;

const STORE_SETTINGS = 'settings';
const STORE_SIGNALS = 'signals';
const STORE_NOTIFICATIONS = 'notifications';
const STORE_LOGS = 'logs';
const STORE_KV = 'kv';

const LEGACY_SETTINGS_KEY = 'utc_settings';
const LEGACY_SIGNALS_KEY = 'utc_signals';
const MIGRATION_FLAG_KEY = 'migrated_from_local_storage_v1';

const MAX_NOTIFICATION_RECORDS = 500;
const MAX_LOG_RECORDS = 1000;

export type LogLevel = 'info' | 'warn' | 'error';

export interface StoredLogEntry {
  id?: number;
  timestamp: number;
  level: LogLevel;
  message: string;
  detail?: string;
}

export interface StorageStats {
  available: boolean;
  dbName: string;
  signalCount: number;
  notificationCount: number;
  logCount: number;
  estimatedUsageBytes: number | null;
  estimatedQuotaBytes: number | null;
}

export interface DatabaseBackup {
  exportedAt: string;
  dbName: string;
  dbVersion: number;
  settings: TradingSettings | null;
  signals: TradingSignal[];
  notifications: ToastNotification[];
  logs: StoredLogEntry[];
}

interface SettingsRecord {
  id: 'main';
  data: TradingSettings;
  updatedAt: number;
}

interface KvRecord<T = unknown> {
  key: string;
  value: T;
  updatedAt: number;
}

function promisifyRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function promisifyTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

class StorageDatabase {
  private db: IDBDatabase | null = null;
  private openPromise: Promise<IDBDatabase | null> | null = null;
  private available = typeof window !== 'undefined' && 'indexedDB' in window && !!window.indexedDB;

  public isAvailable(): boolean {
    return this.available;
  }

  public async open(): Promise<IDBDatabase | null> {
    if (!this.available) return null;
    if (this.db) return this.db;
    if (this.openPromise) return this.openPromise;

    this.openPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = window.indexedDB.open(DB_NAME, DB_VERSION);

        req.onupgradeneeded = () => {
          const db = req.result;

          if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
            db.createObjectStore(STORE_SETTINGS, { keyPath: 'id' });
          }

          if (!db.objectStoreNames.contains(STORE_SIGNALS)) {
            const sigStore = db.createObjectStore(STORE_SIGNALS, { keyPath: 'id' });
            sigStore.createIndex('byTimestamp', 'timestamp', { unique: false });
            sigStore.createIndex('bySymbol', 'symbol', { unique: false });
            sigStore.createIndex('byStatus', 'status', { unique: false });
            sigStore.createIndex('byDirection', 'direction', { unique: false });
          }

          if (!db.objectStoreNames.contains(STORE_NOTIFICATIONS)) {
            const notifStore = db.createObjectStore(STORE_NOTIFICATIONS, { keyPath: 'id' });
            notifStore.createIndex('byTimestamp', 'timestamp', { unique: false });
            notifStore.createIndex('byType', 'type', { unique: false });
          }

          if (!db.objectStoreNames.contains(STORE_LOGS)) {
            const logStore = db.createObjectStore(STORE_LOGS, { keyPath: 'id', autoIncrement: true });
            logStore.createIndex('byTimestamp', 'timestamp', { unique: false });
            logStore.createIndex('byLevel', 'level', { unique: false });
          }

          if (!db.objectStoreNames.contains(STORE_KV)) {
            db.createObjectStore(STORE_KV, { keyPath: 'key' });
          }
        };

        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            db.close();
            this.db = null;
            this.openPromise = null;
          };
          this.db = db;
          resolve(db);
        };

        req.onerror = () => {
          this.available = false;
          this.openPromise = null;
          resolve(null);
        };

        req.onblocked = () => {
          this.openPromise = null;
          resolve(null);
        };
      } catch {
        this.available = false;
        this.openPromise = null;
        resolve(null);
      }
    });

    return this.openPromise;
  }

  public async migrateFromLocalStorageIfNeeded(): Promise<{
    migratedSettings: boolean;
    migratedSignals: number;
  }> {
    const db = await this.open();
    if (!db) return { migratedSettings: false, migratedSignals: 0 };

    try {
      const alreadyDone = await this.getKv<boolean>(MIGRATION_FLAG_KEY);
      if (alreadyDone) return { migratedSettings: false, migratedSignals: 0 };

      let migratedSettings = false;
      let migratedSignals = 0;

      const rawSettings = localStorage.getItem(LEGACY_SETTINGS_KEY);
      if (rawSettings) {
        try {
          const parsed = JSON.parse(rawSettings) as TradingSettings;
          if (parsed && typeof parsed === 'object') {
            const existing = await this.getSettings();
            if (!existing) {
              await this.putSettings(parsed);
              migratedSettings = true;
            }
          }
        } catch {
          // ignore malformed legacy settings
        }
      }

      const rawSignals = localStorage.getItem(LEGACY_SIGNALS_KEY);
      if (rawSignals) {
        try {
          const parsed = JSON.parse(rawSignals) as TradingSignal[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            await this.putSignalsBulk(parsed);
            migratedSignals = parsed.length;
          }
        } catch {
          // ignore malformed legacy signals
        }
      }

      await this.setKv(MIGRATION_FLAG_KEY, true);

      // Keep localStorage clean after verified IndexedDB write
      localStorage.removeItem(LEGACY_SETTINGS_KEY);
      localStorage.removeItem(LEGACY_SIGNALS_KEY);

      return { migratedSettings, migratedSignals };
    } catch {
      return { migratedSettings: false, migratedSignals: 0 };
    }
  }

  public async getSettings(): Promise<TradingSettings | null> {
    const db = await this.open();
    if (!db) return null;
    try {
      const tx = db.transaction(STORE_SETTINGS, 'readonly');
      const rec = await promisifyRequest<SettingsRecord | undefined>(
        tx.objectStore(STORE_SETTINGS).get('main')
      );
      return rec?.data ?? null;
    } catch {
      return null;
    }
  }

  public async putSettings(settings: TradingSettings): Promise<boolean> {
    const db = await this.open();
    if (!db) return false;
    try {
      const tx = db.transaction(STORE_SETTINGS, 'readwrite');
      tx.objectStore(STORE_SETTINGS).put({
        id: 'main',
        data: settings,
        updatedAt: Date.now(),
      } satisfies SettingsRecord);
      await promisifyTransaction(tx);
      return true;
    } catch {
      return false;
    }
  }

  public async getAllSignals(): Promise<TradingSignal[]> {
    const db = await this.open();
    if (!db) return [];
    try {
      const tx = db.transaction(STORE_SIGNALS, 'readonly');
      const items = await promisifyRequest<TradingSignal[]>(
        tx.objectStore(STORE_SIGNALS).getAll()
      );
      if (!Array.isArray(items)) return [];
      items.sort((a, b) => b.timestamp - a.timestamp);
      return items;
    } catch {
      return [];
    }
  }

  public async putSignal(signal: TradingSignal): Promise<boolean> {
    const db = await this.open();
    if (!db) return false;
    try {
      const tx = db.transaction(STORE_SIGNALS, 'readwrite');
      tx.objectStore(STORE_SIGNALS).put(signal);
      await promisifyTransaction(tx);
      return true;
    } catch {
      return false;
    }
  }

  public async putSignalsBulk(signals: TradingSignal[]): Promise<boolean> {
    if (signals.length === 0) return true;
    const db = await this.open();
    if (!db) return false;
    try {
      const tx = db.transaction(STORE_SIGNALS, 'readwrite');
      const store = tx.objectStore(STORE_SIGNALS);
      for (const sig of signals) {
        if (sig && sig.id) store.put(sig);
      }
      await promisifyTransaction(tx);
      return true;
    } catch {
      return false;
    }
  }

  public async clearSignals(): Promise<boolean> {
    const db = await this.open();
    if (!db) return false;
    try {
      const tx = db.transaction(STORE_SIGNALS, 'readwrite');
      tx.objectStore(STORE_SIGNALS).clear();
      await promisifyTransaction(tx);
      return true;
    } catch {
      return false;
    }
  }

  public async addNotification(toast: ToastNotification): Promise<boolean> {
    const db = await this.open();
    if (!db) return false;
    try {
      const tx = db.transaction(STORE_NOTIFICATIONS, 'readwrite');
      const store = tx.objectStore(STORE_NOTIFICATIONS);
      store.put(toast);
      await promisifyTransaction(tx);

      // Prune oldest records if store exceeds cap
      await this.pruneStoreByTimestamp(STORE_NOTIFICATIONS, MAX_NOTIFICATION_RECORDS);
      return true;
    } catch {
      return false;
    }
  }

  public async getNotifications(limit = 200): Promise<ToastNotification[]> {
    const db = await this.open();
    if (!db) return [];
    try {
      const tx = db.transaction(STORE_NOTIFICATIONS, 'readonly');
      const items = await promisifyRequest<ToastNotification[]>(
        tx.objectStore(STORE_NOTIFICATIONS).getAll()
      );
      if (!Array.isArray(items)) return [];
      items.sort((a, b) => b.timestamp - a.timestamp);
      return items.slice(0, limit);
    } catch {
      return [];
    }
  }

  public async clearNotifications(): Promise<boolean> {
    const db = await this.open();
    if (!db) return false;
    try {
      const tx = db.transaction(STORE_NOTIFICATIONS, 'readwrite');
      tx.objectStore(STORE_NOTIFICATIONS).clear();
      await promisifyTransaction(tx);
      return true;
    } catch {
      return false;
    }
  }

  public async addLog(level: LogLevel, message: string, detail?: string): Promise<boolean> {
    const db = await this.open();
    if (!db) return false;
    try {
      const tx = db.transaction(STORE_LOGS, 'readwrite');
      tx.objectStore(STORE_LOGS).add({
        timestamp: Date.now(),
        level,
        message,
        detail,
      } satisfies StoredLogEntry);
      await promisifyTransaction(tx);

      await this.pruneStoreByTimestamp(STORE_LOGS, MAX_LOG_RECORDS);
      return true;
    } catch {
      return false;
    }
  }

  public async getLogs(limit = 500): Promise<StoredLogEntry[]> {
    const db = await this.open();
    if (!db) return [];
    try {
      const tx = db.transaction(STORE_LOGS, 'readonly');
      const items = await promisifyRequest<StoredLogEntry[]>(
        tx.objectStore(STORE_LOGS).getAll()
      );
      if (!Array.isArray(items)) return [];
      items.sort((a, b) => b.timestamp - a.timestamp);
      return items.slice(0, limit);
    } catch {
      return [];
    }
  }

  public async getKv<T>(key: string): Promise<T | null> {
    const db = await this.open();
    if (!db) return null;
    try {
      const tx = db.transaction(STORE_KV, 'readonly');
      const rec = await promisifyRequest<KvRecord<T> | undefined>(
        tx.objectStore(STORE_KV).get(key)
      );
      return rec ? rec.value : null;
    } catch {
      return null;
    }
  }

  public async setKv<T>(key: string, value: T): Promise<boolean> {
    const db = await this.open();
    if (!db) return false;
    try {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put({
        key,
        value,
        updatedAt: Date.now(),
      } satisfies KvRecord<T>);
      await promisifyTransaction(tx);
      return true;
    } catch {
      return false;
    }
  }

  public async getStats(): Promise<StorageStats> {
    const db = await this.open();
    let estimatedUsageBytes: number | null = null;
    let estimatedQuotaBytes: number | null = null;

    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        if (typeof est.usage === 'number') estimatedUsageBytes = est.usage;
        if (typeof est.quota === 'number') estimatedQuotaBytes = est.quota;
      } catch {
        // ignore unsupported quota API
      }
    }

    if (!db) {
      return {
        available: false,
        dbName: DB_NAME,
        signalCount: 0,
        notificationCount: 0,
        logCount: 0,
        estimatedUsageBytes,
        estimatedQuotaBytes,
      };
    }

    try {
      const tx = db.transaction([STORE_SIGNALS, STORE_NOTIFICATIONS, STORE_LOGS], 'readonly');
      const [signalCount, notificationCount, logCount] = await Promise.all([
        promisifyRequest<number>(tx.objectStore(STORE_SIGNALS).count()),
        promisifyRequest<number>(tx.objectStore(STORE_NOTIFICATIONS).count()),
        promisifyRequest<number>(tx.objectStore(STORE_LOGS).count()),
      ]);
      return {
        available: true,
        dbName: DB_NAME,
        signalCount,
        notificationCount,
        logCount,
        estimatedUsageBytes,
        estimatedQuotaBytes,
      };
    } catch {
      return {
        available: false,
        dbName: DB_NAME,
        signalCount: 0,
        notificationCount: 0,
        logCount: 0,
        estimatedUsageBytes,
        estimatedQuotaBytes,
      };
    }
  }

  public async exportBackup(): Promise<DatabaseBackup> {
    const [settings, signals, notifications, logs] = await Promise.all([
      this.getSettings(),
      this.getAllSignals(),
      this.getNotifications(MAX_NOTIFICATION_RECORDS),
      this.getLogs(MAX_LOG_RECORDS),
    ]);

    return {
      exportedAt: new Date().toISOString(),
      dbName: DB_NAME,
      dbVersion: DB_VERSION,
      settings,
      signals,
      notifications,
      logs,
    };
  }

  public async clearAll(): Promise<boolean> {
    const db = await this.open();
    if (!db) return false;
    try {
      const tx = db.transaction(
        [STORE_SETTINGS, STORE_SIGNALS, STORE_NOTIFICATIONS, STORE_LOGS, STORE_KV],
        'readwrite'
      );
      tx.objectStore(STORE_SETTINGS).clear();
      tx.objectStore(STORE_SIGNALS).clear();
      tx.objectStore(STORE_NOTIFICATIONS).clear();
      tx.objectStore(STORE_LOGS).clear();
      tx.objectStore(STORE_KV).clear();
      await promisifyTransaction(tx);
      return true;
    } catch {
      return false;
    }
  }

  private async pruneStoreByTimestamp(storeName: string, maxKeep: number): Promise<void> {
    const db = await this.open();
    if (!db) return;
    try {
      const countTx = db.transaction(storeName, 'readonly');
      const count = await promisifyRequest<number>(countTx.objectStore(storeName).count());
      const excess = count - maxKeep;
      if (excess <= 0) return;

      const pruneTx = db.transaction(storeName, 'readwrite');
      const idx = pruneTx.objectStore(storeName).index('byTimestamp');
      let deleted = 0;

      await new Promise<void>((resolve) => {
        const cursorReq = idx.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor || deleted >= excess) {
            resolve();
            return;
          }
          cursor.delete();
          deleted++;
          cursor.continue();
        };
        cursorReq.onerror = () => resolve();
      });
    } catch {
      // ignore prune error
    }
  }
}

export const storageDb = new StorageDatabase();
