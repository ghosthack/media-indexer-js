import { promises as fs } from 'fs';
import yaml from 'yaml';
import path from 'path';

export class ConfigManager {
  constructor(configPath = 'media-indexer.yml') {
    this.configPath = configPath;
    this.defaultConfig = {
      database: {
        path: 'media-index.db'
      },
      scanning: {
        supportedExtensions: [
          '.jpg', '.jpeg', '.png', '.gif', '.bmp', '.tiff', '.tif',
          '.webp', '.heic', '.heif', '.raw', '.dng', '.cr2', '.nef',
          '.mp4', '.mov', '.avi', '.mkv', '.webm', '.m4v',
          '.svg', '.avif', '.jxl'
        ],
        supportedCodecs: [
          'H.264', 'H.265', 'VP9', 'VP8', 'AV1',
          'avc1.64001E', 'avc1.640028', 'avc1.64001F'  // H.264 High Profile variants
        ],
        followSymlinks: false,
        maxDepth: 50,
        skipDirectories: [
          '.git', '.svn', '.hg', '.bzr',
          'node_modules', '__pycache__', '.DS_Store',
          'Thumbs.db', '.Trash', '.Trashes',
          '$RECYCLE.BIN', 'System Volume Information'
        ]
      },
      hashing: {
        algorithm: 'sha256',
        bufferSize: 65536, // 64KB
        concurrency: 4
      },
      thumbnails: {
        outputDir: 'output/thumbnails',
        maxDimension: 512,
        quality: 0.85,
        format: 'jpeg',
        concurrency: 2,
        miniThumbnails: {
          maxHeight: 100,
          quality: 0.85,
          format: 'jpeg'
        },
        video: {
          enabled: true,
          ffmpegPath: null,  // Auto-detect
          timeOffset: '00:00:01',  // Extract frame at 1 second
          fallbackTimeOffset: '10%',  // If 1 second fails, try 10% of duration
          timeout: 30000,  // 30 second timeout
          supportedFormats: ['.mp4', '.mov', '.avi', '.mkv', '.webm', '.m4v', '.flv', '.wmv', '.asf', '.3gp']
        },
        processorMapping: {
          // Define processing pipeline for each extension
          // Each extension can have multiple processors in order of preference
          '.jpg': ['sharp'],
          '.jpeg': ['sharp'],
          '.png': ['sharp'],
          '.gif': ['sharp'],
          '.webp': ['sharp'],
          '.avif': ['sharp'],
          '.jxl': ['sharp'],
          '.svg': ['sharp'],
          '.heic': ['heic-convert', 'ffmpeg', 'sharp'],
          '.heif': ['heic-convert', 'ffmpeg', 'sharp'],
          '.bmp': ['ffmpeg', 'sharp'],  // BMP often problematic with Sharp
          '.tiff': ['ffmpeg', 'sharp'],
          '.tif': ['ffmpeg', 'sharp'],
          '.raw': ['ffmpeg'],
          '.dng': ['ffmpeg'],
          '.cr2': ['ffmpeg'],
          '.nef': ['ffmpeg'],
          // Video formats
          '.mp4': ['ffmpeg'],
          '.mov': ['ffmpeg'],
          '.avi': ['ffmpeg'],
          '.mkv': ['ffmpeg'],
          '.webm': ['ffmpeg'],
          '.m4v': ['ffmpeg'],
          '.flv': ['ffmpeg'],
          '.wmv': ['ffmpeg'],
          '.asf': ['ffmpeg'],
          '.3gp': ['ffmpeg']
        },
        processorConfig: {
          sharp: {
            enabled: true,
            timeout: 10000
          },
          'heic-convert': {
            enabled: true,
            timeout: 15000,
            quality: 0.9
          },
          ffmpeg: {
            enabled: true,
            timeout: 30000,
            videoTimeOffset: '00:00:01',
            videoFallbackTimeOffset: '10%'
          }
        }
      },
      html: {
        outputDir: 'output/html',
        maxPageSize: 209715200, // 200MB in bytes
        itemsPerPage: null, // Auto-calculate based on maxPageSize
        pageTitle: 'Media Index',
        showFileInfo: true,
        enableKeyboardNavigation: true
      },
      performance: {
        memoryLimit: '2GB',
        useBufferPool: true,
        parallelThumbnails: true
      },
      roots: []
    };
    this.config = { ...this.defaultConfig };
  }

  async initialize() {
    try {
      await this.loadConfig();
    } catch (error) {
      if (error.code === 'ENOENT') {
        console.log('No config file found, using defaults');
      } else {
        console.error('Error loading config:', error.message);
        throw error;
      }
    }
  }

  async loadConfig() {
    const configData = await fs.readFile(this.configPath, 'utf8');
    const loadedConfig = yaml.parse(configData);
    this.config = this.mergeConfig(this.defaultConfig, loadedConfig);
    this.validateConfig();
    console.log(`Loaded configuration from ${this.configPath}`);
  }

  async saveConfig() {
    const configYaml = yaml.stringify(this.config, {
      indent: 2,
      lineWidth: 80,
      minContentWidth: 20
    });
    
    await fs.writeFile(this.configPath, configYaml, 'utf8');
    console.log(`Configuration saved to ${this.configPath}`);
  }

  async createDefaultConfig() {
    await this.saveConfig();
    console.log(`Default configuration created at ${this.configPath}`);
  }

  mergeConfig(defaultConfig, userConfig) {
    const merged = { ...defaultConfig };
    
    for (const [key, value] of Object.entries(userConfig || {})) {
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        merged[key] = this.mergeConfig(merged[key] || {}, value);
      } else {
        merged[key] = value;
      }
    }
    
    return merged;
  }

  validateConfig() {
    // Validate database config
    if (!this.config.database.path) {
      throw new Error('Database path is required');
    }

    // Validate scanning config
    if (!Array.isArray(this.config.scanning.supportedExtensions)) {
      throw new Error('Supported extensions must be an array');
    }

    // Validate hashing config
    const validAlgorithms = ['sha256', 'sha512', 'sha1', 'md5'];
    if (!validAlgorithms.includes(this.config.hashing.algorithm)) {
      throw new Error(`Hash algorithm must be one of: ${validAlgorithms.join(', ')}`);
    }

    // Validate thumbnail config
    if (this.config.thumbnails.quality < 0 || this.config.thumbnails.quality > 1) {
      throw new Error('Thumbnail quality must be between 0 and 1');
    }

    const validFormats = ['jpeg', 'png', 'webp', 'avif'];
    if (!validFormats.includes(this.config.thumbnails.format)) {
      throw new Error(`Thumbnail format must be one of: ${validFormats.join(', ')}`);
    }

    // Validate HTML config
    if (this.config.html.maxPageSize < 1024 * 1024) { // 1MB minimum
      throw new Error('HTML max page size must be at least 1MB');
    }

    // Validate roots
    if (!Array.isArray(this.config.roots)) {
      throw new Error('Roots must be an array');
    }
  }

  get(path, defaultValue = undefined) {
    const keys = path.split('.');
    let value = this.config;
    
    for (const key of keys) {
      if (value && typeof value === 'object' && key in value) {
        value = value[key];
      } else {
        return defaultValue;
      }
    }
    
    return value;
  }

  set(path, value) {
    const keys = path.split('.');
    const lastKey = keys.pop();
    let target = this.config;
    
    for (const key of keys) {
      if (!target[key] || typeof target[key] !== 'object') {
        target[key] = {};
      }
      target = target[key];
    }
    
    target[lastKey] = value;
  }

  addRoot(rootPath) {
    const absolutePath = path.resolve(rootPath);
    if (!this.config.roots.includes(absolutePath)) {
      this.config.roots.push(absolutePath);
      return true;
    }
    return false;
  }

  removeRoot(rootPath) {
    const absolutePath = path.resolve(rootPath);
    const index = this.config.roots.indexOf(absolutePath);
    if (index !== -1) {
      this.config.roots.splice(index, 1);
      return true;
    }
    return false;
  }

  getRoots() {
    return [...this.config.roots];
  }

  getDatabaseConfig() {
    return { ...this.config.database };
  }

  getScanningConfig() {
    return { ...this.config.scanning };
  }

  getHashingConfig() {
    return { ...this.config.hashing };
  }

  getThumbnailConfig() {
    return { ...this.config.thumbnails };
  }

  getHtmlConfig() {
    return { ...this.config.html };
  }

  getPerformanceConfig() {
    return { ...this.config.performance };
  }

  async configExists() {
    try {
      await fs.access(this.configPath);
      return true;
    } catch {
      return false;
    }
  }

  getConfigSummary() {
    return {
      configPath: this.configPath,
      databasePath: this.config.database.path,
      rootCount: this.config.roots.length,
      roots: this.config.roots,
      supportedExtensions: this.config.scanning.supportedExtensions.length,
      hashAlgorithm: this.config.hashing.algorithm,
      thumbnailFormat: this.config.thumbnails.format,
      thumbnailQuality: this.config.thumbnails.quality,
      maxPageSize: `${Math.round(this.config.html.maxPageSize / 1024 / 1024)}MB`
    };
  }

  generateExampleConfig() {
    const example = {
      ...this.defaultConfig,
      roots: [
        '/Users/username/Pictures',
        '/Users/username/Downloads'
      ]
    };
    
    return yaml.stringify(example, {
      indent: 2,
      lineWidth: 80,
      minContentWidth: 20
    });
  }

  async backup() {
    if (await this.configExists()) {
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupPath = `${this.configPath}.backup.${timestamp}`;
      
      const configData = await fs.readFile(this.configPath, 'utf8');
      await fs.writeFile(backupPath, configData, 'utf8');
      
      console.log(`Configuration backed up to ${backupPath}`);
      return backupPath;
    }
    return null;
  }

  async restore(backupPath) {
    const backupData = await fs.readFile(backupPath, 'utf8');
    await fs.writeFile(this.configPath, backupData, 'utf8');
    await this.loadConfig();
    console.log(`Configuration restored from ${backupPath}`);
  }
}