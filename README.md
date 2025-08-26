# Media Indexer

A cross-platform media indexing solution that traverses directory roots, extracts metadata, computes hashes, generates thumbnails, and produces browsable HTML index pages with a SQLite database backend.

## Features

- **Multi-platform**: Works on macOS, Windows, and Linux
- **Comprehensive media support**: JPEG, PNG, GIF, WebP, HEIC, RAW, video formats, and more
- **Advanced thumbnail processing**: Multi-layered fallback system with Sharp, heic-convert, and FFmpeg
- **Granular processor mapping**: Configurable processor routing per file extension
- **Video thumbnail generation**: FFmpeg integration with proper aspect ratio preservation
- **Dual hashing system**: Quick metadata-based hashes and full content hashes
- **Thumbnail generation**: Standard and mini thumbnails with EXIF orientation support
- **HTML index pages**: Paginated, keyboard-navigable galleries with file:// links
- **Command chaining**: Execute multiple operations in sequence with dependency resolution
- **Incremental operations**: Resume-safe scanning and processing
- **SQLite database**: Fast queries and portable storage
- **YAML configuration**: Flexible and human-readable settings

## Prerequisites

Install Node.js at https://nodejs.org/en/download

## Installation

```bash
npm install
```

## Quick Start

1. **Bootstrap configuration**:
   ```bash
   npm start bootstrap
   ```

2. **Add media directories**:
   ```bash
   npm start add-root /path/to/your/photos /path/to/your/videos
   ```

3. **Scan and index files**:
   ```bash
   npm start full-scan
   ```

4. **Generate thumbnails**:
   ```bash
   npm start thumbnails
   ```

5. **Create HTML gallery**:
   ```bash
   npm start html
   ```

6. **View your gallery**:
   Open `output/html/index.html` in your browser

## Commands

### Configuration
- `bootstrap` - Create initial YAML configuration file
- `add-root <paths...>` - Add directories to scan

### Scanning & Hashing
- `quick-scan` (alias: `fast`) - Quick filesystem scan with metadata hashes
- `content-hash` - Generate full content hashes (SHA-256)
- `full-scan` (alias: `scan-full`) - Complete scan with both hash types

### Media Processing
- `thumbnails` (alias: `th`) - Generate standard and mini thumbnails
- `regen-thumbnails` (alias: `regen-th`) - Force regenerate thumbnails with options
- `html` - Create paginated HTML galleries
- `plain-html` - Generate unstyled HTML galleries

### Command Chaining
- `chain <commands...>` - Execute multiple commands in sequence with dependency resolution

### Utilities
- `status` - Show indexing progress, statistics, and duplicate detection
- `diagnostic` - List processing failures with error details
- `duplicates` - Find duplicate files using hashes

## Configuration

The system uses a YAML configuration file (`media-indexer.yml`) with these main sections:

```yaml
database:
  path: 'media-index.db'

scanning:
  supportedExtensions:
    - '.jpg'
    - '.png'
    - '.mp4'
    # ... more formats
  followSymlinks: false
  maxDepth: 50

hashing:
  algorithm: 'sha256'
  bufferSize: 65536
  concurrency: 4

thumbnails:
  outputDir: 'output/thumbnails'
  maxDimension: 512
  quality: 0.85
  format: 'jpeg'
  concurrency: 2
  video:
    enabled: true
    timeOffset: '00:00:01'
    timeout: 30000
  processorMapping:
    '.jpg': ['sharp']
    '.heic': ['heic-convert', 'ffmpeg', 'sharp']
    '.bmp': ['ffmpeg', 'sharp']
    '.mp4': ['ffmpeg']
    # ... more extension mappings
  processorConfig:
    sharp: { enabled: true, timeout: 10000 }
    'heic-convert': { enabled: true, timeout: 15000 }
    ffmpeg: { enabled: true, timeout: 30000 }

html:
  outputDir: 'output/html'
  maxPageSize: 209715200  # 200MB
  pageTitle: 'Media Index'
  enableKeyboardNavigation: true

roots:
  - '/Users/username/Pictures'
  - '/Users/username/Movies'
```

## Architecture

### Components

1. **File Scanner**: Traverses directories and extracts file metadata
2. **Quick Hasher**: Generates fast hashes from metadata
3. **Content Hasher**: Computes full file content hashes
4. **Thumbnail Generator**: Creates standard thumbnails with multi-processor routing
5. **Mini Thumbnail Generator**: Creates base64-encoded mini thumbnails
6. **HTML Generator**: Produces paginated gallery pages
7. **Processor Router**: Routes files to appropriate processors (Sharp, heic-convert, FFmpeg)

### Database Schema

- `file_metadata`: Core file information and hashes
- `thumbnails`: Standard thumbnail metadata, paths, and processing errors
- `mini_thumbnails`: Base64-encoded thumbnails for HTML embedding
- `scan_roots`: Configured directory roots
- `config`: Runtime configuration storage

## Performance Features

- **Streaming processing**: Handles large files without excessive memory usage
- **Concurrent operations**: Parallel hashing and thumbnail generation
- **Incremental updates**: Only processes new or changed files
- **SQLite optimization**: WAL mode, memory mapping, and proper indexing
- **Resume capability**: All operations are idempotent and resume-safe

## HTML Gallery Features

- **Pagination**: Automatic page splitting based on size limits
- **Keyboard navigation**: Arrow keys, vim-style (h/l), Home/End
- **Accessibility**: Proper focus management and alt text
- **Responsive design**: Works on desktop and mobile
- **File links**: Direct file:// URLs for local browsing
- **File information**: Size, date, and format display

## Supported Formats

### Images
- **Standard formats**: JPEG, PNG, GIF, BMP, TIFF
- **Modern formats**: WebP, AVIF, JPEG XL
- **Apple formats**: HEIC, HEIF (with heic-convert fallback)
- **RAW formats**: DNG, CR2, NEF (via FFmpeg)
- **Vector formats**: SVG

### Video
- **Common formats**: MP4, MOV, AVI, MKV
- **Web formats**: WebM, M4V
- **Additional formats**: FLV, WMV, ASF, 3GP
- **Codec support**: H.264, H.265, VP8, VP9, AV1

### Processing Features
- **Multi-processor routing**: Automatic fallback between Sharp, heic-convert, and FFmpeg
- **Aspect ratio preservation**: Videos and images maintain original proportions
- **Error categorization**: Detailed error tracking and diagnostics

## Platform Notes

### macOS
- Handles APFS filesystem artifacts
- Avoids infinite recursion in complex directory structures

### Windows
- Proper drive letter handling in file:// URLs
- NTFS junction and symlink awareness

### Linux
- Standard filesystem traversal
- Symlink following (configurable)

## Examples

### Basic workflow:
```bash
# Setup
npm start bootstrap
npm start add-root ~/Pictures ~/Movies

# Index everything
npm start full-scan
npm start thumbnails
npm start html

# Check status and diagnostics
npm start status
npm start diagnostic

# Find duplicates
npm start duplicates --content
```

### Command chaining workflow:
```bash
# Chain multiple operations
npm start chain add-root ~/Pictures full-scan thumbnails html

# Chain with specific operations
npm start chain quick-scan content-hash thumbnails
```

### Thumbnail regeneration:
```bash
# Regenerate all thumbnails
npm start regen-th

# Regenerate only failed thumbnails
npm start regen-th --failed-only

# Regenerate specific format
npm start regen-th --extension .heic

# Regenerate only mini thumbnails
npm start regen-th --type mini
```

### Incremental updates:
```bash
# Add new photos, then update index
npm start quick-scan     # Quick scan for new files
npm start content-hash   # Hash new files  
npm start thumbnails     # Generate missing thumbnails
npm start html           # Update gallery
```

## Troubleshooting

### Performance Issues
- **Large memory usage**: Reduce thumbnail concurrency in config
- **Slow scanning**: Check if following symlinks unnecessarily  
- **Database locks**: Ensure only one instance runs at a time

### Thumbnail Issues
- **Missing thumbnails**: Check `npm start diagnostic` for processing errors
- **HEIC files failing**: System will auto-fallback to heic-convert and FFmpeg
- **BMP files failing**: FFmpeg processor should handle problematic BMP formats
- **Video thumbnails stretched**: Aspect ratios are preserved automatically
- **Regenerate failed thumbnails**: Use `npm start regen-th --failed-only`

### Processor Issues  
- **Sharp errors**: Check native library compilation
- **FFmpeg missing**: Install FFmpeg for video and RAW image support
- **heic-convert issues**: Fallback to FFmpeg for HEIC processing

## Requirements

### Core Dependencies
- Node.js 18+
- Sharp (native image processing)
- SQLite3 support
- Sufficient disk space for thumbnails and HTML output

### Optional Dependencies (Auto-installed)
- **heic-convert**: Enhanced HEIC/HEIF support
- **fluent-ffmpeg**: Video processing and image fallbacks
- **FFmpeg**: Video thumbnails and RAW image processing (system dependency)

### System Requirements
- **FFmpeg** (optional): For video thumbnails and advanced image format support
  - macOS: `brew install ffmpeg`
  - Ubuntu: `sudo apt install ffmpeg`  
  - Windows: Download from https://ffmpeg.org/