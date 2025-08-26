import Database from 'better-sqlite3';
import { promises as fs } from 'fs';
import path from 'path';

export class MediaDatabase {
  constructor(dbPath = 'media-index.db') {
    this.dbPath = dbPath;
    this.db = null;
  }

  async initialize() {
    await this.ensureDirectoryExists(path.dirname(this.dbPath));
    this.db = new Database(this.dbPath);
    
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.pragma('temp_store = MEMORY');
    this.db.pragma('mmap_size = 268435456');
    
    await this.createTables();
    await this.migrateSchema();
    await this.createIndexes();
  }

  async ensureDirectoryExists(dir) {
    if (dir && dir !== '.') {
      try {
        await fs.mkdir(dir, { recursive: true });
      } catch (error) {
        if (error.code !== 'EEXIST') {
          throw error;
        }
      }
    }
  }

  createTables() {
    const createFileMetadata = `
      CREATE TABLE IF NOT EXISTS file_metadata (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        file_path TEXT NOT NULL,
        extension TEXT,
        size_bytes INTEGER,
        last_modified INTEGER,
        last_scan_time INTEGER,
        quick_hash TEXT,
        content_hash TEXT,
        hash_algorithm TEXT DEFAULT 'SHA-256',
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER DEFAULT (strftime('%s', 'now'))
      )
    `;

    const createThumbnails = `
      CREATE TABLE IF NOT EXISTS thumbnails (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        file_metadata_id INTEGER NOT NULL,
        thumbnail_path TEXT,
        width INTEGER,
        height INTEGER,
        format TEXT DEFAULT 'JPEG',
        quality REAL DEFAULT 0.85,
        max_dimension INTEGER DEFAULT 512,
        exif_rotation INTEGER,
        processing_error TEXT,
        error_type TEXT,
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        FOREIGN KEY (file_metadata_id) REFERENCES file_metadata (id) ON DELETE CASCADE
      )
    `;

    const createMiniThumbnails = `
      CREATE TABLE IF NOT EXISTS mini_thumbnails (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        file_metadata_id INTEGER NOT NULL,
        base64_data TEXT,
        width INTEGER,
        height INTEGER,
        format TEXT DEFAULT 'JPEG',
        quality REAL DEFAULT 0.85,
        max_height INTEGER DEFAULT 100,
        exif_rotation INTEGER,
        processing_error TEXT,
        error_type TEXT,
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        FOREIGN KEY (file_metadata_id) REFERENCES file_metadata (id) ON DELETE CASCADE
      )
    `;

    const createRoots = `
      CREATE TABLE IF NOT EXISTS scan_roots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        root_path TEXT NOT NULL UNIQUE,
        enabled BOOLEAN DEFAULT 1,
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        last_scan_time INTEGER
      )
    `;

    const createConfig = `
      CREATE TABLE IF NOT EXISTS config (
        key TEXT PRIMARY KEY,
        value TEXT,
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER DEFAULT (strftime('%s', 'now'))
      )
    `;

    this.db.exec(createFileMetadata);
    this.db.exec(createThumbnails);
    this.db.exec(createMiniThumbnails);
    this.db.exec(createRoots);
    this.db.exec(createConfig);
  }

  createIndexes() {
    const indexes = [
      'CREATE INDEX IF NOT EXISTS idx_file_path ON file_metadata(file_path)',
      'CREATE INDEX IF NOT EXISTS idx_quick_hash ON file_metadata(quick_hash)',
      'CREATE INDEX IF NOT EXISTS idx_content_hash ON file_metadata(content_hash)',
      'CREATE INDEX IF NOT EXISTS idx_extension ON file_metadata(extension)',
      'CREATE INDEX IF NOT EXISTS idx_size ON file_metadata(size_bytes)',
      'CREATE INDEX IF NOT EXISTS idx_last_modified ON file_metadata(last_modified)',
      'CREATE INDEX IF NOT EXISTS idx_thumbnails_file_id ON thumbnails(file_metadata_id)',
      'CREATE INDEX IF NOT EXISTS idx_mini_thumbnails_file_id ON mini_thumbnails(file_metadata_id)',
      'CREATE INDEX IF NOT EXISTS idx_scan_roots_path ON scan_roots(root_path)'
    ];

    indexes.forEach(index => this.db.exec(index));
  }

  migrateSchema() {
    // Check if we need to add error columns to existing tables
    try {
      // Try to add processing_error and error_type columns if they don't exist
      try {
        this.db.exec('ALTER TABLE thumbnails ADD COLUMN processing_error TEXT');
        console.log('Added processing_error column to thumbnails table');
      } catch (error) {
        // Column already exists
      }
      
      try {
        this.db.exec('ALTER TABLE thumbnails ADD COLUMN error_type TEXT');
        console.log('Added error_type column to thumbnails table');
      } catch (error) {
        // Column already exists
      }
      
      try {
        this.db.exec('ALTER TABLE mini_thumbnails ADD COLUMN processing_error TEXT');
        console.log('Added processing_error column to mini_thumbnails table');
      } catch (error) {
        // Column already exists
      }
      
      try {
        this.db.exec('ALTER TABLE mini_thumbnails ADD COLUMN error_type TEXT');
        console.log('Added error_type column to mini_thumbnails table');
      } catch (error) {
        // Column already exists
      }
      
      // Drop NOT NULL constraint from thumbnail_path by recreating table if needed
      const columns = this.db.pragma('table_info(thumbnails)');
      const thumbnailPathCol = columns.find(col => col.name === 'thumbnail_path');
      
      if (thumbnailPathCol && thumbnailPathCol.notnull === 1) {
        console.log('Migrating thumbnails table to allow NULL thumbnail_path...');
        this.db.exec(`
          CREATE TABLE thumbnails_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            file_metadata_id INTEGER NOT NULL,
            thumbnail_path TEXT,
            width INTEGER,
            height INTEGER,
            format TEXT DEFAULT 'JPEG',
            quality REAL DEFAULT 0.85,
            max_dimension INTEGER DEFAULT 512,
            exif_rotation INTEGER,
            processing_error TEXT,
            error_type TEXT,
            created_at INTEGER DEFAULT (strftime('%s', 'now')),
            FOREIGN KEY (file_metadata_id) REFERENCES file_metadata (id) ON DELETE CASCADE
          );
          
          INSERT INTO thumbnails_new 
          SELECT id, file_metadata_id, thumbnail_path, width, height, format, quality, max_dimension, exif_rotation, 
                 processing_error, error_type, created_at 
          FROM thumbnails;
          
          DROP TABLE thumbnails;
          ALTER TABLE thumbnails_new RENAME TO thumbnails;
        `);
        console.log('Thumbnails table migration completed');
      }
      
    } catch (error) {
      console.warn('Schema migration warning:', error.message);
    }
  }

  // File metadata operations
  insertFileMetadata(metadata) {
    const stmt = this.db.prepare(`
      INSERT INTO file_metadata 
      (file_path, extension, size_bytes, last_modified, last_scan_time, quick_hash, content_hash, hash_algorithm)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    return stmt.run(
      metadata.filePath,
      metadata.extension,
      metadata.sizeBytes,
      metadata.lastModified,
      metadata.lastScanTime,
      metadata.quickHash,
      metadata.contentHash,
      metadata.hashAlgorithm
    );
  }

  updateFileMetadata(id, metadata) {
    const stmt = this.db.prepare(`
      UPDATE file_metadata 
      SET file_path = ?, extension = ?, size_bytes = ?, last_modified = ?, 
          last_scan_time = ?, quick_hash = ?, content_hash = ?, hash_algorithm = ?,
          updated_at = strftime('%s', 'now')
      WHERE id = ?
    `);
    return stmt.run(
      metadata.filePath,
      metadata.extension,
      metadata.sizeBytes,
      metadata.lastModified,
      metadata.lastScanTime,
      metadata.quickHash,
      metadata.contentHash,
      metadata.hashAlgorithm,
      id
    );
  }

  findFileByPath(filePath) {
    const stmt = this.db.prepare('SELECT * FROM file_metadata WHERE file_path = ?');
    return stmt.get(filePath);
  }

  findFilesByQuickHash(quickHash) {
    const stmt = this.db.prepare('SELECT * FROM file_metadata WHERE quick_hash = ?');
    return stmt.all(quickHash);
  }

  findFilesByContentHash(contentHash) {
    const stmt = this.db.prepare('SELECT * FROM file_metadata WHERE content_hash = ?');
    return stmt.all(contentHash);
  }

  // Thumbnail operations
  insertThumbnail(thumbnail) {
    const stmt = this.db.prepare(`
      INSERT INTO thumbnails 
      (file_metadata_id, thumbnail_path, width, height, format, quality, max_dimension, exif_rotation, processing_error, error_type)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    return stmt.run(
      thumbnail.fileMetadataId,
      thumbnail.thumbnailPath,
      thumbnail.width,
      thumbnail.height,
      thumbnail.format,
      thumbnail.quality,
      thumbnail.maxDimension,
      thumbnail.exifRotation,
      thumbnail.processingError || null,
      thumbnail.errorType || null
    );
  }

  insertMiniThumbnail(miniThumbnail) {
    const stmt = this.db.prepare(`
      INSERT INTO mini_thumbnails 
      (file_metadata_id, base64_data, width, height, format, quality, max_height, exif_rotation, processing_error, error_type)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    return stmt.run(
      miniThumbnail.fileMetadataId,
      miniThumbnail.base64Data || null,
      miniThumbnail.width,
      miniThumbnail.height,
      miniThumbnail.format,
      miniThumbnail.quality,
      miniThumbnail.maxHeight,
      miniThumbnail.exifRotation,
      miniThumbnail.processingError || null,
      miniThumbnail.errorType || null
    );
  }

  // Root management
  addScanRoot(rootPath) {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO scan_roots (root_path) VALUES (?)
    `);
    return stmt.run(rootPath);
  }

  getScanRoots() {
    const stmt = this.db.prepare('SELECT * FROM scan_roots WHERE enabled = 1');
    return stmt.all();
  }

  updateRootScanTime(rootPath, scanTime) {
    const stmt = this.db.prepare(`
      UPDATE scan_roots SET last_scan_time = ? WHERE root_path = ?
    `);
    return stmt.run(scanTime, rootPath);
  }

  // Configuration
  setConfig(key, value) {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO config (key, value, updated_at) 
      VALUES (?, ?, strftime('%s', 'now'))
    `);
    return stmt.run(key, JSON.stringify(value));
  }

  getConfig(key, defaultValue = null) {
    const stmt = this.db.prepare('SELECT value FROM config WHERE key = ?');
    const result = stmt.get(key);
    return result ? JSON.parse(result.value) : defaultValue;
  }

  // Utility methods
  getAllFiles(limit = null, offset = 0) {
    let query = `
      SELECT fm.*, t.thumbnail_path, mt.base64_data as mini_thumbnail
      FROM file_metadata fm
      LEFT JOIN thumbnails t ON fm.id = t.file_metadata_id
      LEFT JOIN mini_thumbnails mt ON fm.id = mt.file_metadata_id
      ORDER BY fm.created_at DESC
    `;
    
    if (limit) {
      query += ` LIMIT ${limit} OFFSET ${offset}`;
    }
    
    const stmt = this.db.prepare(query);
    return stmt.all();
  }

  getFileCount() {
    const stmt = this.db.prepare('SELECT COUNT(*) as count FROM file_metadata');
    return stmt.get().count;
  }

  close() {
    if (this.db) {
      this.db.close();
    }
  }
}