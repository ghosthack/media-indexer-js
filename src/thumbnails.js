import sharp from 'sharp';
import { promises as fs } from 'fs';
import path from 'path';
import ExifReader from 'exifreader';
import ffmpeg from 'fluent-ffmpeg';
import convert from 'heic-convert';
import { promisify } from 'util';

export class ThumbnailGenerator {
  constructor(database, options = {}) {
    this.database = database;
    
    // Default options - these will be overridden by config
    const defaultOptions = {
      outputDir: 'output/thumbnails',
      maxDimension: 512,
      quality: 0.85,
      format: 'jpeg',
      supportedFormats: new Set(['jpeg', 'png', 'webp', 'avif', 'jxl']),
      concurrency: 2,
      video: {
        enabled: true,
        ffmpegPath: null,
        timeOffset: '00:00:01',
        fallbackTimeOffset: '10%',
        timeout: 30000,
        supportedFormats: ['.mp4', '.mov', '.avi', '.mkv', '.webm', '.m4v', '.flv', '.wmv', '.asf', '.3gp']
      },
      processorMapping: {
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
        '.bmp': ['ffmpeg', 'sharp'],
        '.tiff': ['ffmpeg', 'sharp'],
        '.tif': ['ffmpeg', 'sharp'],
        '.raw': ['ffmpeg'],
        '.dng': ['ffmpeg'],
        '.cr2': ['ffmpeg'],
        '.nef': ['ffmpeg'],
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
        sharp: { enabled: true, timeout: 10000 },
        'heic-convert': { enabled: true, timeout: 15000, quality: 0.9 },
        ffmpeg: { enabled: true, timeout: 30000, videoTimeOffset: '00:00:01', videoFallbackTimeOffset: '10%' }
      }
    };

    // Deep merge the options
    this.options = this.mergeConfig(defaultOptions, options);
    
    // Set FFmpeg path if provided
    if (this.options.video.ffmpegPath) {
      ffmpeg.setFfmpegPath(this.options.video.ffmpegPath);
    }
    
    // Get all supported formats from processor mapping
    this.supportedFormats = new Set(Object.keys(this.options.processorMapping));
    this.videoFormats = new Set(this.options.video.supportedFormats);
    this.imageFormats = new Set(Object.keys(this.options.processorMapping).filter(ext => 
      !this.videoFormats.has(ext)
    ));
  }

  mergeConfig(defaultConfig, userConfig) {
    const merged = { ...defaultConfig };
    
    for (const [key, value] of Object.entries(userConfig || {})) {
      if (typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Set)) {
        merged[key] = this.mergeConfig(merged[key] || {}, value);
      } else {
        merged[key] = value;
      }
    }
    
    return merged;
  }

  async initialize() {
    await this.ensureDirectoryExists(this.options.outputDir);
    
    // Check FFmpeg availability for video processing
    if (this.options.video.enabled) {
      try {
        await this.checkFFmpegAvailability();
        console.log('FFmpeg is available for video processing');
      } catch (error) {
        console.warn('FFmpeg not available, video thumbnail generation will be skipped:', error.message);
        this.options.video.enabled = false;
      }
    }
  }

  async ensureDirectoryExists(dir) {
    try {
      await fs.mkdir(dir, { recursive: true });
    } catch (error) {
      if (error.code !== 'EEXIST') {
        throw error;
      }
    }
  }

  async generateAllThumbnails() {
    // Get all supported extensions from processor mapping
    const supportedExtensions = [...this.supportedFormats];
    
    const placeholders = supportedExtensions.map(() => '?').join(',');
    const files = this.database.db.prepare(`
      SELECT fm.* FROM file_metadata fm
      LEFT JOIN thumbnails t ON fm.id = t.file_metadata_id
      WHERE t.id IS NULL AND fm.extension IN (${placeholders})
      ORDER BY fm.size_bytes ASC
    `).all(...supportedExtensions);

    console.log(`Found ${files.length} files needing thumbnails`);
    
    const batches = this.createBatches(files, this.options.concurrency);
    
    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i];
      console.log(`Processing batch ${i + 1}/${batches.length}`);
      await Promise.all(batch.map(file => this.generateThumbnail(file)));
    }
  }

  async generateThumbnail(fileRecord) {
    const thumbnailPath = path.join(
      this.options.outputDir,
      `${fileRecord.id}.${this.options.format}`
    );

    try {
      console.log(`Generating thumbnail: ${fileRecord.file_path}`);

      // Get processors for this extension
      const extension = fileRecord.extension.toLowerCase();
      const processors = this.options.processorMapping[extension] || ['sharp'];
      
      let thumbnailData = null;
      let lastError = null;

      // Try each processor in order
      for (const processor of processors) {
        if (!this.options.processorConfig[processor]?.enabled) {
          console.log(`Processor ${processor} is disabled, skipping`);
          continue;
        }

        try {
          console.log(`Trying processor: ${processor} for ${fileRecord.file_path}`);
          thumbnailData = await this.processWithProcessor(processor, fileRecord, thumbnailPath);
          
          if (thumbnailData) {
            console.log(`✓ Success with ${processor}: ${thumbnailPath} (${thumbnailData.width}x${thumbnailData.height})`);
            break;
          }
        } catch (error) {
          console.warn(`✗ ${processor} failed for ${fileRecord.file_path}: ${error.message}`);
          lastError = error;
          continue;
        }
      }

      if (thumbnailData) {
        this.database.insertThumbnail(thumbnailData);
        return thumbnailData;
      } else {
        // All processors failed
        throw lastError || new Error('All processors failed');
      }
      
    } catch (error) {
      const errorType = this.categorizeError(error);
      const errorMessage = `${errorType}: ${error.message}`;
      
      console.error(`Failed to generate thumbnail for ${fileRecord.file_path}: ${errorMessage}`);
      
      // Insert error record into database
      const errorThumbnailData = {
        fileMetadataId: fileRecord.id,
        thumbnailPath: null,
        width: null,
        height: null,
        format: this.options.format.toUpperCase(),
        quality: this.options.quality,
        maxDimension: this.options.maxDimension,
        exifRotation: 0,
        processingError: errorMessage,
        errorType: errorType
      };

      this.database.insertThumbnail(errorThumbnailData);
      return null;
    }
  }

  async processWithProcessor(processor, fileRecord, thumbnailPath) {
    let metadata = null;
    try {
      metadata = await this.extractImageMetadata(fileRecord.file_path);
    } catch (error) {
      console.warn(`Could not extract EXIF metadata from ${fileRecord.file_path}: ${error.message}`);
    }

    const extension = fileRecord.extension.toLowerCase();
    const isVideo = this.videoFormats.has(extension);

    switch (processor) {
      case 'sharp':
        return await this.generateWithSharp(fileRecord, thumbnailPath, metadata);
      
      case 'heic-convert':
        return await this.generateWithHeicConvert(fileRecord, thumbnailPath, metadata);
      
      case 'ffmpeg':
        if (isVideo) {
          return await this.generateVideoThumbnail(fileRecord, thumbnailPath);
        } else {
          return await this.generateImageWithFFmpeg(fileRecord, thumbnailPath, metadata);
        }
      
      default:
        throw new Error(`Unknown processor: ${processor}`);
    }
  }

  async generateMiniThumbnails() {
    const files = this.database.db.prepare(`
      SELECT fm.*, t.thumbnail_path FROM file_metadata fm
      JOIN thumbnails t ON fm.id = t.file_metadata_id AND t.processing_error IS NULL
      LEFT JOIN mini_thumbnails mt ON fm.id = mt.file_metadata_id
      WHERE mt.id IS NULL
      ORDER BY fm.size_bytes ASC
    `).all();

    console.log(`Found ${files.length} files needing mini thumbnails`);
    
    for (const file of files) {
      await this.generateMiniThumbnail(file);
    }
  }

  async generateMiniThumbnail(fileRecord) {
    try {
      console.log(`Generating mini thumbnail: ${fileRecord.file_path}`);
      
      const sourcePath = fileRecord.thumbnail_path || fileRecord.file_path;
      
      let metadata = null;
      try {
        metadata = await this.extractImageMetadata(fileRecord.file_path);
      } catch (error) {
        console.warn(`Could not extract EXIF metadata from ${fileRecord.file_path}: ${error.message}`);
      }

      const sharpInstance = sharp(sourcePath);
      
      if (metadata && metadata.exifRotation) {
        sharpInstance.rotate();
      }

      const buffer = await sharpInstance
        .resize(null, 100, {
          fit: 'inside',
          withoutEnlargement: true
        })
        .jpeg({
          quality: Math.round(this.options.quality * 100),
          progressive: true
        })
        .toBuffer();

      const base64Data = buffer.toString('base64');
      const imageMetadata = await sharp(buffer).metadata();

      const miniThumbnailData = {
        fileMetadataId: fileRecord.id,
        base64Data,
        width: imageMetadata.width,
        height: imageMetadata.height,
        format: 'JPEG',
        quality: this.options.quality,
        maxHeight: 100,
        exifRotation: metadata?.exifRotation || 0
      };

      this.database.insertMiniThumbnail(miniThumbnailData);
      console.log(`Generated mini thumbnail: ${fileRecord.file_path} (${imageMetadata.width}x${imageMetadata.height})`);
      
      return miniThumbnailData;
    } catch (error) {
      const errorType = this.categorizeError(error);
      const errorMessage = `${errorType}: ${error.message}`;
      
      console.error(`Failed to generate mini thumbnail for ${fileRecord.file_path}: ${errorMessage}`);
      
      // Insert error record into database
      const errorMiniThumbnailData = {
        fileMetadataId: fileRecord.id,
        base64Data: null,
        width: null,
        height: null,
        format: 'JPEG',
        quality: this.options.quality,
        maxHeight: 100,
        exifRotation: 0,
        processingError: errorMessage,
        errorType: errorType
      };

      this.database.insertMiniThumbnail(errorMiniThumbnailData);
      return null;
    }
  }

  async extractImageMetadata(filePath) {
    try {
      const buffer = await fs.readFile(filePath);
      const tags = ExifReader.load(buffer);
      
      let exifRotation = 0;
      if (tags.Orientation && tags.Orientation.value) {
        const orientation = tags.Orientation.value;
        switch (orientation) {
          case 3: exifRotation = 180; break;
          case 6: exifRotation = 90; break;
          case 8: exifRotation = 270; break;
          default: exifRotation = 0;
        }
      }

      return {
        exifRotation,
        make: tags.Make?.description || null,
        model: tags.Model?.description || null,
        dateTime: tags.DateTime?.description || null,
        width: tags.ImageWidth?.value || null,
        height: tags.ImageLength?.value || null
      };
    } catch (error) {
      return null;
    }
  }

  async regenerateThumbnails(fileIds = null) {
    let query = `
      SELECT fm.*, t.id as thumbnail_id, t.thumbnail_path 
      FROM file_metadata fm
      LEFT JOIN thumbnails t ON fm.id = t.file_metadata_id
    `;
    
    const params = [];
    if (fileIds && fileIds.length > 0) {
      query += ` WHERE fm.id IN (${fileIds.map(() => '?').join(',')})`;
      params.push(...fileIds);
    }

    const files = this.database.db.prepare(query).all(...params);
    
    console.log(`Regenerating thumbnails for ${files.length} files`);
    
    for (const file of files) {
      if (file.thumbnail_id) {
        try {
          await fs.unlink(file.thumbnail_path);
        } catch (error) {
          console.warn(`Could not delete old thumbnail: ${file.thumbnail_path}`);
        }
        
        this.database.db.prepare('DELETE FROM thumbnails WHERE id = ?').run(file.thumbnail_id);
        this.database.db.prepare('DELETE FROM mini_thumbnails WHERE file_metadata_id = ?').run(file.id);
      }
      
      await this.generateThumbnail(file);
      await this.generateMiniThumbnail(file);
    }
  }

  createBatches(items, batchSize) {
    const batches = [];
    for (let i = 0; i < items.length; i += batchSize) {
      batches.push(items.slice(i, i + batchSize));
    }
    return batches;
  }

  async getThumbnailProgress() {
    const total = this.database.db.prepare(`
      SELECT COUNT(*) as count FROM file_metadata
      WHERE extension IN (
        '.jpg', '.jpeg', '.png', '.gif', '.bmp', '.tiff', '.tif',
        '.webp', '.heic', '.heif', '.raw', '.dng', '.svg', '.avif', '.jxl'
      )
    `).get().count;

    const thumbnails = this.database.db.prepare(`
      SELECT COUNT(*) as count FROM thumbnails
    `).get().count;

    const miniThumbnails = this.database.db.prepare(`
      SELECT COUNT(*) as count FROM mini_thumbnails
    `).get().count;

    return {
      total,
      thumbnails,
      miniThumbnails,
      thumbnailProgress: total > 0 ? (thumbnails / total * 100).toFixed(1) : 0,
      miniProgress: total > 0 ? (miniThumbnails / total * 100).toFixed(1) : 0
    };
  }

  async cleanupOrphanedThumbnails() {
    const orphanedThumbnails = this.database.db.prepare(`
      SELECT t.* FROM thumbnails t
      LEFT JOIN file_metadata fm ON t.file_metadata_id = fm.id
      WHERE fm.id IS NULL
    `).all();

    console.log(`Found ${orphanedThumbnails.length} orphaned thumbnails`);
    
    for (const thumbnail of orphanedThumbnails) {
      try {
        await fs.unlink(thumbnail.thumbnail_path);
        console.log(`Deleted orphaned thumbnail: ${thumbnail.thumbnail_path}`);
      } catch (error) {
        console.warn(`Could not delete thumbnail file: ${thumbnail.thumbnail_path}`);
      }
    }

    const deletedThumbnails = this.database.db.prepare(`
      DELETE FROM thumbnails 
      WHERE file_metadata_id NOT IN (SELECT id FROM file_metadata)
    `).run();

    const deletedMiniThumbnails = this.database.db.prepare(`
      DELETE FROM mini_thumbnails 
      WHERE file_metadata_id NOT IN (SELECT id FROM file_metadata)
    `).run();

    console.log(`Cleaned up ${deletedThumbnails.changes} thumbnails and ${deletedMiniThumbnails.changes} mini thumbnails from database`);
  }

  getSupportedFormats() {
    return Array.from(this.options.supportedFormats);
  }

  categorizeError(error) {
    const message = error.message.toLowerCase();
    
    if (message.includes('enoent') || message.includes('no such file')) {
      return 'FILE_ACCESS_ERROR';
    }
    
    if (message.includes('eacces') || message.includes('permission')) {
      return 'PERMISSION_ERROR';
    }
    
    if (message.includes('unsupported') || message.includes('unknown format') || 
        message.includes('input buffer') || message.includes('invalid')) {
      return 'UNSUPPORTED_FORMAT';
    }
    
    if (message.includes('corrupt') || message.includes('premature') || 
        message.includes('truncated')) {
      return 'CORRUPTED_FILE';
    }
    
    if (message.includes('memory') || message.includes('allocation')) {
      return 'MEMORY_ERROR';
    }
    
    if (message.includes('timeout')) {
      return 'TIMEOUT_ERROR';
    }
    
    if (message.includes('heic') || message.includes('heif')) {
      return 'HEIC_CONVERSION_ERROR';
    }
    
    if (message.includes('bad seek') || message.includes('invalid seek')) {
      return 'VIDEO_SEEK_ERROR';
    }
    
    if (message.includes('no decoding plugin') || message.includes('compression format')) {
      return 'CODEC_NOT_SUPPORTED';
    }
    
    if (message.includes('ffmpeg') || message.includes('ffprobe')) {
      return 'FFMPEG_ERROR';
    }
    
    return 'PROCESSING_ERROR';
  }

  async generateImageThumbnail(fileRecord, thumbnailPath) {
    let metadata = null;
    try {
      metadata = await this.extractImageMetadata(fileRecord.file_path);
    } catch (error) {
      console.warn(`Could not extract EXIF metadata from ${fileRecord.file_path}: ${error.message}`);
    }

    // Try Sharp first
    try {
      return await this.generateWithSharp(fileRecord, thumbnailPath, metadata);
    } catch (sharpError) {
      console.warn(`Sharp failed for ${fileRecord.file_path}: ${sharpError.message}`);
      
      // Try fallback methods if enabled
      if (this.options.imageFallbacks.enabled) {
        return await this.generateWithFallbacks(fileRecord, thumbnailPath, metadata, sharpError);
      } else {
        throw sharpError;
      }
    }
  }

  async generateWithSharp(fileRecord, thumbnailPath, metadata) {
    const sharpInstance = sharp(fileRecord.file_path);
    
    if (metadata && metadata.exifRotation) {
      sharpInstance.rotate();
    }

    const { width, height } = await sharpInstance
      .resize(this.options.maxDimension, this.options.maxDimension, {
        fit: 'inside',
        withoutEnlargement: true
      })
      .toFormat(this.options.format, {
        quality: Math.round(this.options.quality * 100),
        progressive: true
      })
      .toFile(thumbnailPath);

    return {
      fileMetadataId: fileRecord.id,
      thumbnailPath,
      width,
      height,
      format: this.options.format.toUpperCase(),
      quality: this.options.quality,
      maxDimension: this.options.maxDimension,
      exifRotation: metadata?.exifRotation || 0
    };
  }

  async generateWithFallbacks(fileRecord, thumbnailPath, metadata, originalError) {
    const extension = fileRecord.extension.toLowerCase();
    
    // Try HEIC-specific conversion first
    if ((extension === '.heic' || extension === '.heif') && this.options.imageFallbacks.heicConvert) {
      try {
        console.log(`Trying HEIC conversion for ${fileRecord.file_path}`);
        return await this.generateWithHeicConvert(fileRecord, thumbnailPath, metadata);
      } catch (heicError) {
        console.warn(`HEIC conversion failed: ${heicError.message}`);
      }
    }
    
    // Try FFmpeg for images as last resort
    if (this.options.imageFallbacks.ffmpegImages && this.options.video.enabled) {
      try {
        console.log(`Trying FFmpeg image processing for ${fileRecord.file_path}`);
        return await this.generateImageWithFFmpeg(fileRecord, thumbnailPath, metadata);
      } catch (ffmpegError) {
        console.warn(`FFmpeg image processing failed: ${ffmpegError.message}`);
      }
    }
    
    // All fallbacks failed, throw the original error
    throw originalError;
  }

  async generateVideoThumbnail(fileRecord, thumbnailPath) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error(`Video processing timeout after ${this.options.video.timeout}ms`));
      }, this.options.video.timeout);

      ffmpeg(fileRecord.file_path)
        .on('start', (commandLine) => {
          console.log(`FFmpeg command: ${commandLine}`);
        })
        .on('error', (err) => {
          clearTimeout(timeout);
          // Try fallback time offset if the first one fails
          if (err.message.includes('Invalid seek') && !fileRecord._fallbackAttempted) {
            console.log(`Retrying with fallback time offset: ${this.options.video.fallbackTimeOffset}`);
            fileRecord._fallbackAttempted = true;
            
            this.generateVideoThumbnailWithOffset(fileRecord, thumbnailPath, this.options.video.fallbackTimeOffset)
              .then(resolve)
              .catch(reject);
          } else {
            reject(err);
          }
        })
        .on('end', async () => {
          clearTimeout(timeout);
          try {
            // Get dimensions of generated thumbnail
            const metadata = await sharp(thumbnailPath).metadata();
            
            resolve({
              fileMetadataId: fileRecord.id,
              thumbnailPath,
              width: metadata.width,
              height: metadata.height,
              format: this.options.format.toUpperCase(),
              quality: this.options.quality,
              maxDimension: this.options.maxDimension,
              exifRotation: 0
            });
          } catch (error) {
            reject(error);
          }
        })
        .screenshots({
          count: 1,
          timemarks: [this.options.video.timeOffset],
          filename: path.basename(thumbnailPath),
          folder: path.dirname(thumbnailPath),
          size: `${this.options.maxDimension}x?`
        });
    });
  }

  async generateVideoThumbnailWithOffset(fileRecord, thumbnailPath, timeOffset) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error(`Video processing timeout after ${this.options.video.timeout}ms`));
      }, this.options.video.timeout);

      ffmpeg(fileRecord.file_path)
        .on('error', (err) => {
          clearTimeout(timeout);
          reject(err);
        })
        .on('end', async () => {
          clearTimeout(timeout);
          try {
            const metadata = await sharp(thumbnailPath).metadata();
            
            resolve({
              fileMetadataId: fileRecord.id,
              thumbnailPath,
              width: metadata.width,
              height: metadata.height,
              format: this.options.format.toUpperCase(),
              quality: this.options.quality,
              maxDimension: this.options.maxDimension,
              exifRotation: 0
            });
          } catch (error) {
            reject(error);
          }
        })
        .screenshots({
          count: 1,
          timemarks: [timeOffset],
          filename: path.basename(thumbnailPath),
          folder: path.dirname(thumbnailPath),
          size: `${this.options.maxDimension}x?`
        });
    });
  }

  async checkFFmpegAvailability() {
    return new Promise((resolve, reject) => {
      ffmpeg.getAvailableFormats((err, formats) => {
        if (err) {
          reject(new Error(`FFmpeg not available: ${err.message}`));
        } else {
          resolve(formats);
        }
      });
    });
  }

  async getVideoInfo(filePath) {
    return new Promise((resolve, reject) => {
      ffmpeg.ffprobe(filePath, (err, metadata) => {
        if (err) {
          reject(err);
        } else {
          // Extract codec information
          const videoStream = metadata.streams.find(s => s.codec_type === 'video');
          const audioStream = metadata.streams.find(s => s.codec_type === 'audio');
          
          resolve({
            duration: metadata.format.duration,
            size: metadata.format.size,
            bitRate: metadata.format.bit_rate,
            videoCodec: videoStream?.codec_name,
            videoProfile: videoStream?.profile,
            videoLevel: videoStream?.level,
            width: videoStream?.width,
            height: videoStream?.height,
            fps: videoStream?.r_frame_rate,
            audioCodec: audioStream?.codec_name,
            audioProfile: audioStream?.profile
          });
        }
      });
    });
  }

  async generateWithHeicConvert(fileRecord, thumbnailPath, metadata) {
    console.log(`Converting HEIC file: ${fileRecord.file_path}`);
    
    // Read the HEIC file
    const inputBuffer = await fs.readFile(fileRecord.file_path);
    
    // Convert HEIC to JPEG buffer
    const jpegBuffer = await convert({
      buffer: inputBuffer,
      format: 'JPEG',
      quality: 0.9
    });
    
    // Use Sharp to process the converted buffer
    const sharpInstance = sharp(jpegBuffer);
    
    if (metadata && metadata.exifRotation) {
      sharpInstance.rotate();
    }

    const { width, height } = await sharpInstance
      .resize(this.options.maxDimension, this.options.maxDimension, {
        fit: 'inside',
        withoutEnlargement: true
      })
      .toFormat(this.options.format, {
        quality: Math.round(this.options.quality * 100),
        progressive: true
      })
      .toFile(thumbnailPath);

    return {
      fileMetadataId: fileRecord.id,
      thumbnailPath,
      width,
      height,
      format: this.options.format.toUpperCase(),
      quality: this.options.quality,
      maxDimension: this.options.maxDimension,
      exifRotation: metadata?.exifRotation || 0
    };
  }

  async generateImageWithFFmpeg(fileRecord, thumbnailPath, metadata) {
    console.log(`Using FFmpeg for image processing: ${fileRecord.file_path}`);
    
    return new Promise((resolve, reject) => {
      const timeoutMs = this.options.processorConfig?.ffmpeg?.timeout || 30000;
      const timeout = setTimeout(() => {
        reject(new Error(`Image processing timeout after ${timeoutMs}ms`));
      }, timeoutMs);

      ffmpeg(fileRecord.file_path)
        .on('start', (commandLine) => {
          console.log(`FFmpeg image command: ${commandLine}`);
        })
        .on('error', (err) => {
          clearTimeout(timeout);
          reject(err);
        })
        .on('end', async () => {
          clearTimeout(timeout);
          try {
            // Get dimensions of generated thumbnail
            const imageMetadata = await sharp(thumbnailPath).metadata();
            
            resolve({
              fileMetadataId: fileRecord.id,
              thumbnailPath,
              width: imageMetadata.width,
              height: imageMetadata.height,
              format: this.options.format.toUpperCase(),
              quality: this.options.quality,
              maxDimension: this.options.maxDimension,
              exifRotation: metadata?.exifRotation || 0
            });
          } catch (error) {
            reject(error);
          }
        })
        .output(thumbnailPath)
        .outputOptions([
          '-vf', `scale=${this.options.maxDimension}:${this.options.maxDimension}:force_original_aspect_ratio=decrease`,
          '-q:v', '2',  // High quality
          '-frames:v', '1'
        ])
        .run();
    });
  }
}