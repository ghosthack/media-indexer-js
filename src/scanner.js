import { promises as fs } from 'fs';
import path from 'path';
import mime from 'mime-types';
import { createHash } from 'crypto';

export class FileScanner {
  constructor(database, options = {}) {
    this.database = database;
    this.options = {
      supportedExtensions: new Set([
        '.jpg', '.jpeg', '.png', '.gif', '.bmp', '.tiff', '.tif',
        '.webp', '.heic', '.heif', '.raw', '.dng', '.cr2', '.nef',
        '.mp4', '.mov', '.avi', '.mkv', '.webm', '.m4v',
        '.svg', '.avif', '.jxl'
      ]),
      followSymlinks: false,
      maxDepth: 50,
      ...options
    };
    
    // Ensure supportedExtensions is a Set
    if (Array.isArray(this.options.supportedExtensions)) {
      this.options.supportedExtensions = new Set(this.options.supportedExtensions);
    }
    
    this.processedPaths = new Set();
  }

  async scanRoots() {
    let roots = this.database.getScanRoots();
    
    // If no roots in database but roots exist in config, sync them
    if (roots.length === 0 && this.options.configRoots && this.options.configRoots.length > 0) {
      console.log('No scan roots in database, syncing from configuration...');
      for (const rootPath of this.options.configRoots) {
        this.database.addScanRoot(rootPath);
      }
      roots = this.database.getScanRoots();
      console.log(`Synced ${roots.length} roots from configuration to database`);
    }
    
    if (roots.length === 0) {
      console.log('No scan roots configured. Use "add-root" command to add directories to scan.');
      return;
    }
    
    const scanStartTime = Math.floor(Date.now() / 1000);
    
    for (const root of roots) {
      console.log(`Scanning root: ${root.root_path}`);
      try {
        await this.scanDirectory(root.root_path, 0);
        this.database.updateRootScanTime(root.root_path, scanStartTime);
        console.log(`Completed scanning: ${root.root_path}`);
      } catch (error) {
        console.error(`Error scanning root ${root.root_path}:`, error.message);
      }
    }
  }

  async scanDirectory(dirPath, depth = 0) {
    if (depth > this.options.maxDepth) {
      console.warn(`Maximum depth exceeded for: ${dirPath}`);
      return;
    }

    const resolvedPath = path.resolve(dirPath);
    
    if (this.processedPaths.has(resolvedPath)) {
      return;
    }
    this.processedPaths.add(resolvedPath);

    try {
      const stat = await fs.stat(resolvedPath);
      if (!stat.isDirectory()) {
        return;
      }

      const entries = await fs.readdir(resolvedPath, { withFileTypes: true });
      
      for (const entry of entries) {
        const fullPath = path.join(resolvedPath, entry.name);
        
        try {
          if (entry.isDirectory()) {
            if (this.shouldSkipDirectory(entry.name)) {
              continue;
            }
            await this.scanDirectory(fullPath, depth + 1);
          } else if (entry.isFile()) {
            await this.processFile(fullPath);
          } else if (entry.isSymbolicLink() && this.options.followSymlinks) {
            const targetPath = await fs.readlink(fullPath);
            const absoluteTarget = path.resolve(path.dirname(fullPath), targetPath);
            
            if (!this.processedPaths.has(absoluteTarget)) {
              const targetStat = await fs.stat(absoluteTarget);
              if (targetStat.isDirectory()) {
                await this.scanDirectory(absoluteTarget, depth + 1);
              } else if (targetStat.isFile()) {
                await this.processFile(absoluteTarget);
              }
            }
          }
        } catch (error) {
          console.error(`Error processing ${fullPath}:`, error.message);
          continue;
        }
      }
    } catch (error) {
      console.error(`Error reading directory ${resolvedPath}:`, error.message);
    }
  }

  shouldSkipDirectory(dirName) {
    const skipDirs = new Set([
      '.git', '.svn', '.hg', '.bzr',
      'node_modules', '__pycache__', '.DS_Store',
      'Thumbs.db', '.Trash', '.Trashes',
      '$RECYCLE.BIN', 'System Volume Information'
    ]);
    
    return skipDirs.has(dirName) || dirName.startsWith('.');
  }

  async processFile(filePath) {
    const extension = path.extname(filePath).toLowerCase();
    
    if (!this.isSupportedFile(extension)) {
      return;
    }

    try {
      const stats = await fs.stat(filePath);
      const lastModified = Math.floor(stats.mtime.getTime() / 1000);
      const sizeBytes = stats.size;
      const scanTime = Math.floor(Date.now() / 1000);

      const existingFile = this.database.findFileByPath(filePath);
      
      if (existingFile) {
        if (existingFile.last_modified === lastModified && 
            existingFile.size_bytes === sizeBytes) {
          return;
        }
        
        const updatedMetadata = {
          filePath,
          extension,
          sizeBytes,
          lastModified,
          lastScanTime: scanTime,
          quickHash: this.generateQuickHash(filePath, sizeBytes, lastModified),
          contentHash: existingFile.content_hash,
          hashAlgorithm: existingFile.hash_algorithm || 'SHA-256'
        };
        
        this.database.updateFileMetadata(existingFile.id, updatedMetadata);
        console.log(`Updated: ${filePath}`);
      } else {
        const metadata = {
          filePath,
          extension,
          sizeBytes,
          lastModified,
          lastScanTime: scanTime,
          quickHash: this.generateQuickHash(filePath, sizeBytes, lastModified),
          contentHash: null,
          hashAlgorithm: 'SHA-256'
        };
        
        const result = this.database.insertFileMetadata(metadata);
        console.log(`Added: ${filePath} (ID: ${result.lastInsertRowid})`);
      }
    } catch (error) {
      console.error(`Error processing file ${filePath}:`, error.message);
    }
  }

  isSupportedFile(extension) {
    return this.options.supportedExtensions.has(extension);
  }

  generateQuickHash(filePath, sizeBytes, lastModified) {
    const data = `${path.basename(filePath)}:${sizeBytes}:${lastModified}`;
    return createHash('sha256').update(data, 'utf8').digest('hex');
  }

  getSupportedMimeTypes() {
    const mimeTypes = [];
    for (const ext of this.options.supportedExtensions) {
      const mimeType = mime.lookup(ext);
      if (mimeType) {
        mimeTypes.push(mimeType);
      }
    }
    return mimeTypes;
  }

  async getDirectoryStats(dirPath) {
    let totalFiles = 0;
    let totalSize = 0;
    let supportedFiles = 0;

    const processDir = async (currentPath, depth = 0) => {
      if (depth > this.options.maxDepth) return;

      try {
        const entries = await fs.readdir(currentPath, { withFileTypes: true });
        
        for (const entry of entries) {
          const fullPath = path.join(currentPath, entry.name);
          
          if (entry.isDirectory() && !this.shouldSkipDirectory(entry.name)) {
            await processDir(fullPath, depth + 1);
          } else if (entry.isFile()) {
            const stats = await fs.stat(fullPath);
            totalFiles++;
            totalSize += stats.size;
            
            const extension = path.extname(fullPath).toLowerCase();
            if (this.isSupportedFile(extension)) {
              supportedFiles++;
            }
          }
        }
      } catch (error) {
        console.error(`Error reading directory ${currentPath}:`, error.message);
      }
    };

    await processDir(dirPath);
    
    return {
      totalFiles,
      supportedFiles,
      totalSize,
      unsupportedFiles: totalFiles - supportedFiles
    };
  }
}