import type { Database } from 'better-sqlite3';
import type { Migration } from './index.js';

export const migration: Migration = {
  version: 12,
  up: (db: Database) => {
    db.exec(
      `ALTER TABLE app_settings ADD COLUMN screenshot_config TEXT NOT NULL DEFAULT '${JSON.stringify(
        {
          ttlMinutes: 60,
          savePath: '',
        },
      )}'`,
    );
  },
};
