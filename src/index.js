#!/usr/bin/env node

import { Command } from 'commander';
import { promises as fs } from 'fs';
import { MediaDatabase } from './database.js';
import { FileScanner } from './scanner.js';
import { ContentHasher } from './hasher.js';
import { ThumbnailGenerator } from './thumbnails.js';
import { HtmlGenerator } from './html-generator.js';
import { ConfigManager } from './config.js';
import path from 'path';

const program = new Command();

program
  .name('media-indexer')
  .description('Cross-platform media indexing solution')
  .version('1.0.0');

// Global options
program
  .option('-c, --config <path>', 'Configuration file path', 'media-indexer.yml')
  .option('-d, --database <path>', 'Database file path')
  .option('-v, --verbose', 'Enable verbose output');

// Bootstrap command
program
  .command('bootstrap')
  .description('Create initial YAML configuration file')
  .option('-f, --force', 'Overwrite existing configuration')
  .action(async (options) => {
    try {
      const configPath = program.opts().config;
      const config = new ConfigManager(configPath);
      
      const exists = await config.configExists();
      if (exists && !options.force) {
        console.error(`Configuration file already exists at ${configPath}`);
        console.log('Use --force to overwrite, or specify a different path with -c');
        process.exit(1);
      }
      
      await config.createDefaultConfig();
      console.log('\nNext steps:');
      console.log('1. Edit the configuration file to add your media directories');
      console.log('2. Run "add-root" to add directories to scan');
      console.log('3. Run "scan-full" to start indexing');
    } catch (error) {
      console.error('Error creating configuration:', error.message);
      process.exit(1);
    }
  });

// Add root command
program
  .command('add-root')
  .description('Add root paths to be scanned')
  .argument('<paths...>', 'One or more directory paths to add')
  .action(async (paths) => {
    try {
      const config = new ConfigManager(program.opts().config);
      await config.initialize();
      
      const database = new MediaDatabase(config.get('database.path'));
      await database.initialize();
      
      let added = 0;
      for (const rootPath of paths) {
        const absolutePath = path.resolve(rootPath);
        
        try {
          const { promises: fs } = await import('fs');
          const stat = await fs.stat(absolutePath);
          if (!stat.isDirectory()) {
            console.error(`Not a directory: ${absolutePath}`);
            continue;
          }
        } catch (error) {
          console.error(`Cannot access directory: ${absolutePath}`);
          continue;
        }
        
        const wasAdded = config.addRoot(absolutePath);
        database.addScanRoot(absolutePath);
        
        if (wasAdded) {
          console.log(`Added root: ${absolutePath}`);
          added++;
        } else {
          console.log(`Root already exists: ${absolutePath}`);
        }
      }
      
      if (added > 0) {
        await config.saveConfig();
      }
      
      database.close();
      console.log(`\nTotal roots configured: ${config.getRoots().length}`);
    } catch (error) {
      console.error('Error adding roots:', error.message);
      process.exit(1);
    }
  });

// Quick scan command (renamed from fast)
program
  .command('quick-scan')
  .alias('quick')
  .description('Scan filesystem roots using basic fast hashes')
  .action(async () => {
    try {
      const config = new ConfigManager(program.opts().config);
      await config.initialize();
      
      const database = new MediaDatabase(config.get('database.path'));
      await database.initialize();
      
      const scannerConfig = config.getScanningConfig();
      scannerConfig.configRoots = config.getRoots();
      const scanner = new FileScanner(database, scannerConfig);
      
      console.log('Starting quick scan...');
      const startTime = Date.now();
      
      await scanner.scanRoots();
      
      const endTime = Date.now();
      const duration = Math.round((endTime - startTime) / 1000);
      
      console.log(`\nQuick scan completed in ${duration} seconds`);
      console.log(`Total files indexed: ${database.getFileCount()}`);
      
      database.close();
    } catch (error) {
      console.error('Error during quick scan:', error.message);
      process.exit(1);
    }
  });

// Content hash command
program
  .command('content-hash')
  .alias('hash')
  .description('Generate full content hashes for scanned files')
  .action(async () => {
    try {
      const config = new ConfigManager(program.opts().config);
      await config.initialize();
      
      const database = new MediaDatabase(config.get('database.path'));
      await database.initialize();
      
      const hashingConfig = config.getHashingConfig();
      const hasher = new ContentHasher(database, hashingConfig);
      
      console.log('Starting content hashing...');
      const startTime = Date.now();
      
      await hasher.hashAllFiles();
      
      const endTime = Date.now();
      const duration = Math.round((endTime - startTime) / 1000);
      
      const progress = await hasher.getHashingProgress();
      console.log(`\nHashing completed in ${duration} seconds`);
      console.log(`Files hashed: ${progress.contentHashed}/${progress.total} (${progress.contentProgress}%)`);
      
      database.close();
    } catch (error) {
      console.error('Error during content hashing:', error.message);
      process.exit(1);
    }
  });

// Full scan command (renamed)
program
  .command('full-scan')
  .alias('full')
  .description('Scan filesystem and generate both quick and content hashes')
  .action(async () => {
    try {
      const config = new ConfigManager(program.opts().config);
      await config.initialize();
      
      const database = new MediaDatabase(config.get('database.path'));
      await database.initialize();
      
      console.log('Starting full scan...');
      const startTime = Date.now();
      
      // Phase 1: File scanning
      console.log('\n=== Phase 1: File Scanning ===');
      const scannerConfig = config.getScanningConfig();
      scannerConfig.configRoots = config.getRoots();
      const scanner = new FileScanner(database, scannerConfig);
      await scanner.scanRoots();
      
      // Phase 2: Content hashing
      console.log('\n=== Phase 2: Content Hashing ===');
      const hashingConfig = config.getHashingConfig();
      const hasher = new ContentHasher(database, hashingConfig);
      await hasher.hashAllFiles();
      
      const endTime = Date.now();
      const duration = Math.round((endTime - startTime) / 1000);
      
      console.log(`\n=== Full Scan Complete ===`);
      console.log(`Total time: ${duration} seconds`);
      console.log(`Total files indexed: ${database.getFileCount()}`);
      
      const progress = await hasher.getHashingProgress();
      console.log(`Files hashed: ${progress.contentHashed} (${progress.contentProgress}%)`);
      
      database.close();
    } catch (error) {
      console.error('Error during full scan:', error.message);
      process.exit(1);
    }
  });

// Thumbnails command
program
  .command('thumbnails')
  .alias('tn')
  .alias('th')
  .description('Generate thumbnails and mini thumbnails')
  .action(async () => {
    try {
      const config = new ConfigManager(program.opts().config);
      await config.initialize();
      
      const database = new MediaDatabase(config.get('database.path'));
      await database.initialize();
      
      console.log('Starting thumbnail generation...');
      const startTime = Date.now();
      
      const thumbnailConfig = config.getThumbnailConfig();
      const generator = new ThumbnailGenerator(database, thumbnailConfig);
      await generator.initialize();
      
      // Phase 1: Standard thumbnails
      console.log('\n=== Phase 1: Generating Thumbnails ===');
      await generator.generateAllThumbnails();
      
      // Phase 2: Mini thumbnails
      console.log('\n=== Phase 2: Generating Mini Thumbnails ===');
      await generator.generateMiniThumbnails();
      
      const endTime = Date.now();
      const duration = Math.round((endTime - startTime) / 1000);
      
      const progress = await generator.getThumbnailProgress();
      console.log(`\n=== Thumbnail Generation Complete ===`);
      console.log(`Total time: ${duration} seconds`);
      console.log(`Thumbnails: ${progress.thumbnails}/${progress.total} (${progress.thumbnailProgress}%)`);
      console.log(`Mini thumbnails: ${progress.miniThumbnails}/${progress.total} (${progress.miniProgress}%)`);
      
      database.close();
    } catch (error) {
      console.error('Error during thumbnail generation:', error.message);
      process.exit(1);
    }
  });

// Regenerate thumbnails command
program
  .command('regen-thumbnails')
  .alias('regen-th')
  .description('Force regenerate all thumbnails and mini thumbnails')
  .option('--type <type>', 'Regenerate specific type: thumbnails, mini, or both', 'both')
  .option('--extension <ext>', 'Only regenerate files with specific extension (e.g., .heic, .bmp)')
  .option('--failed-only', 'Only regenerate files that previously failed')
  .action(async (options) => {
    try {
      const config = new ConfigManager(program.opts().config);
      await config.initialize();
      
      const database = new MediaDatabase(config.get('database.path'));
      await database.initialize();
      
      console.log('Force regenerating thumbnails...');
      const startTime = Date.now();
      
      const thumbnailConfig = config.getThumbnailConfig();
      const generator = new ThumbnailGenerator(database, thumbnailConfig);
      await generator.initialize();
      
      let whereClause = '';
      let params = [];
      
      // Build filter conditions
      if (options.extension) {
        whereClause += whereClause ? ' AND ' : ' WHERE ';
        whereClause += 'fm.extension = ?';
        params.push(options.extension.toLowerCase());
      }
      
      if (options.failedOnly) {
        whereClause += whereClause ? ' AND ' : ' WHERE ';
        whereClause += 't.processing_error IS NOT NULL';
      }
      
      // Get files to regenerate
      const query = `
        SELECT fm.*, t.id as thumbnail_id, t.thumbnail_path,
               mt.id as mini_thumbnail_id
        FROM file_metadata fm
        LEFT JOIN thumbnails t ON fm.id = t.file_metadata_id
        LEFT JOIN mini_thumbnails mt ON fm.id = mt.file_metadata_id
        ${whereClause}
        ORDER BY fm.size_bytes ASC
      `;
      
      const files = database.db.prepare(query).all(...params);
      console.log(`Found ${files.length} files to regenerate`);
      
      if (files.length === 0) {
        console.log('No files found matching criteria');
        database.close();
        return;
      }
      
      // Delete existing thumbnails/mini-thumbnails
      for (const file of files) {
        if (options.type === 'both' || options.type === 'thumbnails') {
          if (file.thumbnail_id) {
            if (file.thumbnail_path) {
              try {
                await fs.unlink(file.thumbnail_path);
              } catch (error) {
                console.warn(`Could not delete thumbnail file: ${file.thumbnail_path}`);
              }
            }
            database.db.prepare('DELETE FROM thumbnails WHERE id = ?').run(file.thumbnail_id);
          }
        }
        
        if (options.type === 'both' || options.type === 'mini') {
          if (file.mini_thumbnail_id) {
            database.db.prepare('DELETE FROM mini_thumbnails WHERE id = ?').run(file.mini_thumbnail_id);
          }
        }
      }
      
      // Regenerate thumbnails
      if (options.type === 'both' || options.type === 'thumbnails') {
        console.log('\n=== Phase 1: Regenerating Thumbnails ===');
        const batches = generator.createBatches(files, thumbnailConfig.concurrency);
        
        for (let i = 0; i < batches.length; i++) {
          const batch = batches[i];
          console.log(`Processing batch ${i + 1}/${batches.length}`);
          await Promise.all(batch.map(file => generator.generateThumbnail(file)));
        }
      }
      
      // Regenerate mini thumbnails
      if (options.type === 'both' || options.type === 'mini') {
        console.log('\n=== Phase 2: Regenerating Mini Thumbnails ===');
        for (const file of files) {
          await generator.generateMiniThumbnail(file);
        }
      }
      
      const endTime = Date.now();
      const duration = Math.round((endTime - startTime) / 1000);
      
      const progress = await generator.getThumbnailProgress();
      console.log(`\n=== Regeneration Complete ===`);
      console.log(`Total time: ${duration} seconds`);
      console.log(`Files processed: ${files.length}`);
      console.log(`Thumbnails: ${progress.thumbnails}/${progress.total} (${progress.thumbnailProgress}%)`);
      console.log(`Mini thumbnails: ${progress.miniThumbnails}/${progress.total} (${progress.miniProgress}%)`);
      
      database.close();
    } catch (error) {
      console.error('Error during thumbnail regeneration:', error.message);
      process.exit(1);
    }
  });

// HTML command
program
  .command('html')
  .description('Generate HTML index pages')
  .action(async () => {
    try {
      const config = new ConfigManager(program.opts().config);
      await config.initialize();
      
      const database = new MediaDatabase(config.get('database.path'));
      await database.initialize();
      
      console.log('Generating HTML index...');
      const startTime = Date.now();
      
      const htmlConfig = config.getHtmlConfig();
      const generator = new HtmlGenerator(database, htmlConfig);
      await generator.initialize();
      
      await generator.generateIndex();
      
      const endTime = Date.now();
      const duration = Math.round((endTime - startTime) / 1000);
      
      const stats = await generator.getGenerationStats();
      console.log(`\n=== HTML Generation Complete ===`);
      console.log(`Total time: ${duration} seconds`);
      console.log(`Files with thumbnails: ${stats.filesWithThumbnails}`);
      console.log(`Estimated pages: ${stats.estimatedPages}`);
      console.log(`Output directory: ${htmlConfig.outputDir}`);
      
      database.close();
    } catch (error) {
      console.error('Error during HTML generation:', error.message);
      process.exit(1);
    }
  });

// Status command - enhanced with index summary and duplicates
program
  .command('status')
  .description('Summarize index contents, unique files, duplicates, and processing errors')
  .action(async () => {
    try {
      const config = new ConfigManager(program.opts().config);
      await config.initialize();
      
      const database = new MediaDatabase(config.get('database.path'));
      await database.initialize();
      
      console.log('=== Media Indexer Status ===\n');
      
      // Configuration summary
      const configSummary = config.getConfigSummary();
      console.log('Configuration:');
      console.log(`  Config file: ${configSummary.configPath}`);
      console.log(`  Database: ${configSummary.databasePath}`);
      console.log(`  Scan roots: ${configSummary.rootCount}`);
      configSummary.roots.forEach(root => console.log(`    - ${root}`));
      console.log(`  Hash algorithm: ${configSummary.hashAlgorithm}`);
      console.log(`  Thumbnail format: ${configSummary.thumbnailFormat} (quality: ${configSummary.thumbnailQuality})`);
      console.log('');
      
      // Database statistics
      const fileCount = database.getFileCount();
      console.log('Index Summary:');
      console.log(`  Total files indexed: ${fileCount}`);
      
      if (fileCount > 0) {
        const hasher = new ContentHasher(database);
        const hashProgress = await hasher.getHashingProgress();
        console.log(`  Content hashed: ${hashProgress.contentHashed} (${hashProgress.contentProgress}%)`);
        console.log(`  Quick hashed: ${hashProgress.quickHashed} (${hashProgress.quickProgress}%)`);
        
        // Count unique files by content hash
        const uniqueByContent = database.db.prepare(`
          SELECT COUNT(DISTINCT content_hash) as count FROM file_metadata 
          WHERE content_hash IS NOT NULL AND content_hash != ''
        `).get().count;
        
        const uniqueByQuick = database.db.prepare(`
          SELECT COUNT(DISTINCT quick_hash) as count FROM file_metadata 
          WHERE quick_hash IS NOT NULL AND quick_hash != ''
        `).get().count;
        
        console.log(`  Unique by content hash: ${uniqueByContent}`);
        console.log(`  Unique by quick hash: ${uniqueByQuick}`);
        
        // Count duplicates
        const contentDuplicates = await hasher.findDuplicates(true);
        const quickDuplicates = await hasher.findDuplicates(false);
        
        console.log(`  Duplicate groups (content): ${contentDuplicates.length}`);
        console.log(`  Duplicate groups (quick): ${quickDuplicates.length}`);
        
        const generator = new ThumbnailGenerator(database);
        const thumbProgress = await generator.getThumbnailProgress();
        console.log(`  Thumbnails: ${thumbProgress.thumbnails} (${thumbProgress.thumbnailProgress}%)`);
        console.log(`  Mini thumbnails: ${thumbProgress.miniThumbnails} (${thumbProgress.miniProgress}%)`);
        
        // Count processing errors
        const thumbnailErrors = database.db.prepare(`
          SELECT COUNT(*) as count FROM file_metadata fm
          LEFT JOIN thumbnails t ON fm.id = t.file_metadata_id
          WHERE fm.extension IN (
            '.jpg', '.jpeg', '.png', '.gif', '.bmp', '.tiff', '.tif',
            '.webp', '.heic', '.heif', '.raw', '.dng', '.svg', '.avif', '.jxl'
          ) AND t.id IS NULL
        `).get().count;
        
        console.log(`  Thumbnail processing errors: ${thumbnailErrors}`);
        
        const htmlGen = new HtmlGenerator(database);
        const htmlStats = await htmlGen.getGenerationStats();
        console.log(`  Ready for HTML: ${htmlStats.filesWithThumbnails}`);
      }
      
      database.close();
    } catch (error) {
      console.error('Error getting status:', error.message);
      process.exit(1);
    }
  });

// Duplicates command
program
  .command('duplicates')
  .description('Find duplicate files')
  .option('--content', 'Use content hash (slower but more accurate)')
  .option('--quick', 'Use quick hash (faster but less accurate)')
  .action(async (options) => {
    try {
      const config = new ConfigManager(program.opts().config);
      await config.initialize();
      
      const database = new MediaDatabase(config.get('database.path'));
      await database.initialize();
      
      const hasher = new ContentHasher(database);
      const useContentHash = options.content || (!options.quick);
      
      console.log(`Finding duplicates using ${useContentHash ? 'content' : 'quick'} hash...`);
      
      const duplicates = await hasher.findDuplicates(useContentHash);
      
      if (duplicates.length === 0) {
        console.log('No duplicates found.');
      } else {
        console.log(`Found ${duplicates.length} groups of duplicates:\n`);
        
        duplicates.forEach((group, index) => {
          console.log(`Group ${index + 1} (${group.count} files, ${Math.round(group.totalSize / 1024)} KB total):`);
          console.log(`  Hash: ${group.hash.substring(0, 16)}...`);
          group.files.forEach(file => console.log(`    ${file}`));
          console.log('');
        });
      }
      
      database.close();
    } catch (error) {
      console.error('Error finding duplicates:', error.message);
      process.exit(1);
    }
  });

// Diagnostic command
program
  .command('diagnostic')
  .description('List media files that failed processing (thumbnails, mini thumbnails)')
  .action(async () => {
    try {
      const config = new ConfigManager(program.opts().config);
      await config.initialize();
      
      const database = new MediaDatabase(config.get('database.path'));
      await database.initialize();
      
      console.log('=== Processing Diagnostic Report ===\n');
      
      // Files that failed thumbnail generation
      const thumbnailFailures = database.db.prepare(`
        SELECT fm.file_path, fm.extension, fm.size_bytes, fm.last_modified
        FROM file_metadata fm
        LEFT JOIN thumbnails t ON fm.id = t.file_metadata_id
        WHERE fm.extension IN (
          '.jpg', '.jpeg', '.png', '.gif', '.bmp', '.tiff', '.tif',
          '.webp', '.heic', '.heif', '.raw', '.dng', '.svg', '.avif', '.jxl'
        ) AND t.id IS NULL
        ORDER BY fm.file_path
      `).all();
      
      if (thumbnailFailures.length > 0) {
        console.log(`Thumbnail Generation Failures (${thumbnailFailures.length} files):`);
        thumbnailFailures.forEach(file => {
          const size = (file.size_bytes / 1024 / 1024).toFixed(2);
          const date = new Date(file.last_modified * 1000).toLocaleDateString();
          console.log(`  ${file.file_path}`);
          console.log(`    Extension: ${file.extension}, Size: ${size}MB, Modified: ${date}`);
        });
        console.log('');
      } else {
        console.log('✓ No thumbnail generation failures found\n');
      }
      
      // Files with thumbnails but missing mini thumbnails
      const miniThumbnailFailures = database.db.prepare(`
        SELECT fm.file_path, fm.extension, t.thumbnail_path
        FROM file_metadata fm
        JOIN thumbnails t ON fm.id = t.file_metadata_id
        LEFT JOIN mini_thumbnails mt ON fm.id = mt.file_metadata_id
        WHERE mt.id IS NULL
        ORDER BY fm.file_path
      `).all();
      
      if (miniThumbnailFailures.length > 0) {
        console.log(`Mini Thumbnail Generation Failures (${miniThumbnailFailures.length} files):`);
        miniThumbnailFailures.forEach(file => {
          console.log(`  ${file.file_path}`);
          console.log(`    Thumbnail exists: ${file.thumbnail_path}`);
        });
        console.log('');
      } else {
        console.log('✓ No mini thumbnail generation failures found\n');
      }
      
      // Files that couldn't be hashed
      const hashFailures = database.db.prepare(`
        SELECT file_path, extension, size_bytes 
        FROM file_metadata 
        WHERE (content_hash IS NULL OR content_hash = '') AND size_bytes > 0
        ORDER BY file_path
      `).all();
      
      if (hashFailures.length > 0) {
        console.log(`Content Hash Failures (${hashFailures.length} files):`);
        hashFailures.forEach(file => {
          const size = (file.size_bytes / 1024 / 1024).toFixed(2);
          console.log(`  ${file.file_path}`);
          console.log(`    Extension: ${file.extension}, Size: ${size}MB`);
        });
        console.log('');
      } else {
        console.log('✓ No content hash failures found\n');
      }
      
      console.log('Summary:');
      console.log(`  Thumbnail failures: ${thumbnailFailures.length}`);
      console.log(`  Mini thumbnail failures: ${miniThumbnailFailures.length}`);
      console.log(`  Hash failures: ${hashFailures.length}`);
      console.log(`  Total processing issues: ${thumbnailFailures.length + miniThumbnailFailures.length + hashFailures.length}`);
      
      database.close();
    } catch (error) {
      console.error('Error running diagnostic:', error.message);
      process.exit(1);
    }
  });

// Plain HTML command  
program
  .command('plain-html')
  .description('Generate unstyled HTML pages without CSS or JavaScript')
  .action(async () => {
    try {
      const config = new ConfigManager(program.opts().config);
      await config.initialize();
      
      const database = new MediaDatabase(config.get('database.path'));
      await database.initialize();
      
      console.log('Generating plain HTML index...');
      const startTime = Date.now();
      
      const htmlConfig = config.getHtmlConfig();
      const generator = new HtmlGenerator(database, htmlConfig);
      await generator.initialize();
      
      await generator.generatePlainIndex();
      
      const endTime = Date.now();
      const duration = Math.round((endTime - startTime) / 1000);
      
      const stats = await generator.getGenerationStats();
      console.log(`\n=== Plain HTML Generation Complete ===`);
      console.log(`Total time: ${duration} seconds`);
      console.log(`Files processed: ${stats.filesWithThumbnails}`);
      console.log(`Output directory: ${htmlConfig.outputDir}`);
      
      database.close();
    } catch (error) {
      console.error('Error during plain HTML generation:', error.message);
      process.exit(1);
    }
  });

// Chain command - execute multiple commands in sequence
program
  .command('chain')
  .description('Execute multiple commands in sequence')
  .argument('<commands...>', 'Commands to execute in order (e.g., "add-root ~/Photos" "full-scan" "thumbnails" "html")')
  .action(async (commands) => {
    try {
      console.log('=== Starting Command Chain ===');
      console.log(`Requested commands: ${commands.join(' -> ')}`);
      
      // Resolve dependencies and get the final execution order
      const resolvedCommands = resolveDependencies(commands);
      
      if (resolvedCommands.length !== commands.length) {
        console.log(`With dependencies: ${resolvedCommands.join(' -> ')}`);
      }
      
      for (let i = 0; i < resolvedCommands.length; i++) {
        const command = resolvedCommands[i];
        console.log(`\n--- Step ${i + 1}/${resolvedCommands.length}: ${command} ---`);
        
        // Parse command and arguments
        const parts = command.split(' ');
        const cmd = parts[0];
        const args = parts.slice(1);
        
        // Execute the command
        await executeCommand(cmd, args);
        
        console.log(`✓ Completed: ${command}`);
      }
      
      console.log('\n=== Command Chain Complete ===');
    } catch (error) {
      console.error('Error in command chain:', error.message);
      process.exit(1);
    }
  });

// Command dependencies - what prerequisites are needed
const COMMAND_DEPS = {
  'content-hash': ['quick-scan'],
  'hash': ['quick-scan'],
  'thumbnails': ['quick-scan'],
  'tn': ['quick-scan'], 
  'th': ['quick-scan'],
  'html': ['quick-scan', 'thumbnails'],
  'plain-html': ['quick-scan']
};

// Helper function to resolve command dependencies
function resolveDependencies(commands) {
  const resolved = new Set();
  const resolving = new Set();
  
  function resolve(cmd) {
    if (resolved.has(cmd)) return;
    if (resolving.has(cmd)) {
      throw new Error(`Circular dependency detected involving ${cmd}`);
    }
    
    resolving.add(cmd);
    const deps = COMMAND_DEPS[cmd] || [];
    
    for (const dep of deps) {
      resolve(dep);
    }
    
    resolving.delete(cmd);
    resolved.add(cmd);
  }
  
  // Resolve all commands and their dependencies
  const result = [];
  const added = new Set();
  
  for (const command of commands) {
    const parts = command.split(' ');
    const cmd = parts[0];
    
    // Add dependencies first
    const deps = COMMAND_DEPS[cmd] || [];
    for (const dep of deps) {
      if (!added.has(dep)) {
        result.push(dep);
        added.add(dep);
      }
    }
    
    // Add the command itself if not already added
    if (!added.has(command)) {
      result.push(command);
      added.add(command);
    }
  }
  
  return result;
}

// Helper function to execute individual commands
async function executeCommand(cmd, args = []) {
  const config = new ConfigManager(program.opts().config);
  await config.initialize();
  
  const database = new MediaDatabase(config.get('database.path'));
  await database.initialize();
  
  switch (cmd) {
    case 'add-root':
      if (args.length === 0) {
        throw new Error('add-root requires at least one path argument');
      }
      for (const rootPath of args) {
        const absolutePath = path.resolve(rootPath);
        const wasAdded = config.addRoot(absolutePath);
        database.addScanRoot(absolutePath);
        console.log(wasAdded ? `Added root: ${absolutePath}` : `Root already exists: ${absolutePath}`);
      }
      await config.saveConfig();
      break;
      
    case 'quick-scan':
    case 'quick':
      const scannerConfig = config.getScanningConfig();
      scannerConfig.configRoots = config.getRoots();
      const scanner = new FileScanner(database, scannerConfig);
      await scanner.scanRoots();
      break;
      
    case 'content-hash':
    case 'hash':
      const hashingConfig = config.getHashingConfig();
      const hasher = new ContentHasher(database, hashingConfig);
      await hasher.hashAllFiles();
      break;
      
    case 'full-scan':
    case 'full':
      await executeCommand('quick-scan');
      await executeCommand('content-hash');
      break;
      
    case 'thumbnails':
    case 'tn':
    case 'th':
      const thumbnailConfig = config.getThumbnailConfig();
      const generator = new ThumbnailGenerator(database, thumbnailConfig);
      await generator.initialize();
      await generator.generateAllThumbnails();
      await generator.generateMiniThumbnails();
      break;
      
    case 'html':
      const htmlConfig = config.getHtmlConfig();
      const htmlGenerator = new HtmlGenerator(database, htmlConfig);
      await htmlGenerator.initialize();
      await htmlGenerator.generateIndex();
      break;
      
    case 'plain-html':
      const plainHtmlConfig = config.getHtmlConfig();
      const plainHtmlGenerator = new HtmlGenerator(database, plainHtmlConfig);
      await plainHtmlGenerator.initialize();
      await plainHtmlGenerator.generatePlainIndex();
      break;
      
    default:
      throw new Error(`Unknown command: ${cmd}`);
  }
  
  database.close();
}

// Parse and execute
program.parse();

// If no command provided, show help
if (!process.argv.slice(2).length) {
  program.outputHelp();
}