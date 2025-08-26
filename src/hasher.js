import { createReadStream } from 'fs';
import { createHash } from 'crypto';
import path from 'path';

export class ContentHasher {
  constructor(database, options = {}) {
    this.database = database;
    this.options = {
      algorithm: 'sha256',
      bufferSize: 64 * 1024, // 64KB chunks
      concurrency: 4,
      ...options
    };
  }

  async hashAllFiles() {
    const files = this.database.db.prepare(`
      SELECT * FROM file_metadata 
      WHERE content_hash IS NULL OR content_hash = ''
      ORDER BY size_bytes ASC
    `).all();

    console.log(`Found ${files.length} files to hash`);
    
    const batches = this.createBatches(files, this.options.concurrency);
    
    for (const batch of batches) {
      await Promise.all(batch.map(file => this.hashFile(file)));
    }
  }

  async hashFile(fileRecord) {
    try {
      console.log(`Hashing: ${fileRecord.file_path}`);
      const hash = await this.computeFileHash(fileRecord.file_path, this.options.algorithm);
      
      this.database.db.prepare(`
        UPDATE file_metadata 
        SET content_hash = ?, hash_algorithm = ?, updated_at = strftime('%s', 'now')
        WHERE id = ?
      `).run(hash, this.options.algorithm.toUpperCase(), fileRecord.id);
      
      console.log(`Hashed: ${fileRecord.file_path} -> ${hash.substring(0, 16)}...`);
      return hash;
    } catch (error) {
      console.error(`Error hashing ${fileRecord.file_path}:`, error.message);
      return null;
    }
  }

  async computeFileHash(filePath, algorithm = 'sha256') {
    return new Promise((resolve, reject) => {
      const hash = createHash(algorithm);
      const stream = createReadStream(filePath, { highWaterMark: this.options.bufferSize });
      
      stream.on('data', chunk => {
        hash.update(chunk);
      });
      
      stream.on('end', () => {
        resolve(hash.digest('hex'));
      });
      
      stream.on('error', error => {
        reject(new Error(`Failed to hash ${filePath}: ${error.message}`));
      });
    });
  }

  generateQuickHash(filePath, sizeBytes, lastModified) {
    const data = `${path.basename(filePath)}:${sizeBytes}:${lastModified}`;
    return createHash('sha256').update(data, 'utf8').digest('hex');
  }

  async findDuplicates(useContentHash = true) {
    const hashField = useContentHash ? 'content_hash' : 'quick_hash';
    const hashName = useContentHash ? 'content' : 'quick';
    
    const duplicates = this.database.db.prepare(`
      SELECT ${hashField} as hash, COUNT(*) as count, 
             GROUP_CONCAT(file_path, '|') as file_paths,
             GROUP_CONCAT(id, '|') as ids,
             SUM(size_bytes) as total_size
      FROM file_metadata 
      WHERE ${hashField} IS NOT NULL AND ${hashField} != ''
      GROUP BY ${hashField}
      HAVING count > 1
      ORDER BY count DESC, total_size DESC
    `).all();

    console.log(`Found ${duplicates.length} ${hashName} hash duplicates`);
    
    return duplicates.map(dup => ({
      hash: dup.hash,
      count: dup.count,
      totalSize: dup.total_size,
      files: dup.file_paths.split('|'),
      ids: dup.ids.split('|').map(id => parseInt(id))
    }));
  }

  async generateMissingQuickHashes() {
    const files = this.database.db.prepare(`
      SELECT * FROM file_metadata 
      WHERE quick_hash IS NULL OR quick_hash = ''
    `).all();

    console.log(`Generating quick hashes for ${files.length} files`);
    
    for (const file of files) {
      const quickHash = this.generateQuickHash(
        file.file_path,
        file.size_bytes,
        file.last_modified
      );
      
      this.database.db.prepare(`
        UPDATE file_metadata 
        SET quick_hash = ?, updated_at = strftime('%s', 'now')
        WHERE id = ?
      `).run(quickHash, file.id);
    }
  }

  createBatches(items, batchSize) {
    const batches = [];
    for (let i = 0; i < items.length; i += batchSize) {
      batches.push(items.slice(i, i + batchSize));
    }
    return batches;
  }

  async getHashingProgress() {
    const total = this.database.db.prepare(`
      SELECT COUNT(*) as count FROM file_metadata
    `).get().count;

    const hashed = this.database.db.prepare(`
      SELECT COUNT(*) as count FROM file_metadata 
      WHERE content_hash IS NOT NULL AND content_hash != ''
    `).get().count;

    const quickHashed = this.database.db.prepare(`
      SELECT COUNT(*) as count FROM file_metadata 
      WHERE quick_hash IS NOT NULL AND quick_hash != ''
    `).get().count;

    return {
      total,
      contentHashed: hashed,
      quickHashed,
      contentProgress: total > 0 ? (hashed / total * 100).toFixed(1) : 0,
      quickProgress: total > 0 ? (quickHashed / total * 100).toFixed(1) : 0
    };
  }

  async validateHashes(sampleSize = 100) {
    const files = this.database.db.prepare(`
      SELECT * FROM file_metadata 
      WHERE content_hash IS NOT NULL AND content_hash != ''
      ORDER BY RANDOM() 
      LIMIT ?
    `).all(sampleSize);

    console.log(`Validating ${files.length} random file hashes`);
    
    let valid = 0;
    let invalid = 0;
    
    for (const file of files) {
      try {
        const currentHash = await this.computeFileHash(file.file_path, file.hash_algorithm?.toLowerCase() || 'sha256');
        
        if (currentHash === file.content_hash) {
          valid++;
        } else {
          invalid++;
          console.warn(`Hash mismatch for ${file.file_path}`);
          console.warn(`  Stored: ${file.content_hash}`);
          console.warn(`  Current: ${currentHash}`);
        }
      } catch (error) {
        invalid++;
        console.error(`Error validating ${file.file_path}:`, error.message);
      }
    }

    console.log(`Validation complete: ${valid} valid, ${invalid} invalid`);
    return { valid, invalid, total: files.length };
  }

  getSupportedAlgorithms() {
    return ['sha256', 'sha512', 'sha1', 'md5'];
  }
}