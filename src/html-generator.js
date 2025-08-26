import { promises as fs } from 'fs';
import path from 'path';

export class HtmlGenerator {
  constructor(database, options = {}) {
    this.database = database;
    this.options = {
      outputDir: 'output/html',
      maxPageSize: 200 * 1024 * 1024, // 200MB
      itemsPerPage: null, // Auto-calculate based on maxPageSize
      pageTitle: 'Media Index',
      showFileInfo: true,
      enableKeyboardNavigation: true,
      ...options
    };
  }

  async initialize() {
    await this.ensureDirectoryExists(this.options.outputDir);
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

  async generateIndex() {
    console.log('Generating HTML index...');
    
    const files = this.database.db.prepare(`
      SELECT 
        fm.id, fm.file_path, fm.extension, fm.size_bytes, fm.last_modified,
        mt.base64_data, mt.width as thumb_width, mt.height as thumb_height
      FROM file_metadata fm
      LEFT JOIN mini_thumbnails mt ON fm.id = mt.file_metadata_id
      WHERE mt.base64_data IS NOT NULL
      ORDER BY fm.last_modified DESC
    `).all();

    if (files.length === 0) {
      console.log('No files with thumbnails found. Generate thumbnails first.');
      return;
    }

    console.log(`Found ${files.length} files with thumbnails`);
    
    const pages = this.createPages(files);
    console.log(`Creating ${pages.length} pages`);
    
    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      const pageNum = i + 1;
      const fileName = pageNum === 1 ? 'index.html' : `page-${pageNum}.html`;
      const filePath = path.join(this.options.outputDir, fileName);
      
      const html = this.generatePageHtml(page, pageNum, pages.length);
      await fs.writeFile(filePath, html, 'utf8');
      
      console.log(`Generated page ${pageNum}/${pages.length}: ${fileName} (${page.length} items)`);
    }

    console.log(`HTML index generated successfully in ${this.options.outputDir}`);
  }

  async generatePlainIndex() {
    console.log('Generating plain HTML index...');
    
    const files = this.database.db.prepare(`
      SELECT 
        fm.id, fm.file_path, fm.extension, fm.size_bytes, fm.last_modified,
        mt.base64_data, mt.width as thumb_width, mt.height as thumb_height
      FROM file_metadata fm
      LEFT JOIN mini_thumbnails mt ON fm.id = mt.file_metadata_id
      ORDER BY fm.last_modified DESC
    `).all();

    if (files.length === 0) {
      console.log('No files found for HTML generation.');
      return;
    }

    console.log(`Found ${files.length} files for plain HTML generation`);
    
    const pages = this.createPages(files);
    console.log(`Creating ${pages.length} plain HTML pages`);
    
    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      const pageNum = i + 1;
      const fileName = `index_${pageNum}.html`;
      const filePath = path.join(this.options.outputDir, fileName);
      
      const html = this.generatePlainPageHtml(page, pageNum, pages.length);
      await fs.writeFile(filePath, html, 'utf8');
      
      console.log(`Generated plain page ${pageNum}/${pages.length}: ${fileName} (${page.length} items)`);
    }

    console.log(`Plain HTML index generated successfully in ${this.options.outputDir}`);
  }

  createPages(files) {
    if (!this.options.itemsPerPage) {
      return this.createPagesBySize(files);
    } else {
      return this.createPagesByCount(files);
    }
  }

  createPagesBySize(files) {
    const pages = [];
    let currentPage = [];
    let currentSize = 0;
    
    const baseHtmlSize = this.estimateBaseHtmlSize();
    
    for (const file of files) {
      const itemSize = this.estimateItemSize(file);
      
      if (currentSize + itemSize > this.options.maxPageSize && currentPage.length > 0) {
        pages.push(currentPage);
        currentPage = [file];
        currentSize = baseHtmlSize + itemSize;
      } else {
        currentPage.push(file);
        currentSize += itemSize;
      }
    }
    
    if (currentPage.length > 0) {
      pages.push(currentPage);
    }
    
    return pages;
  }

  createPagesByCount(files) {
    const pages = [];
    for (let i = 0; i < files.length; i += this.options.itemsPerPage) {
      pages.push(files.slice(i, i + this.options.itemsPerPage));
    }
    return pages;
  }

  estimateBaseHtmlSize() {
    return 50 * 1024; // 50KB for HTML structure, CSS, navigation
  }

  estimateItemSize(file) {
    const base64Size = file.base64_data ? file.base64_data.length : 0;
    const htmlOverhead = 500; // Estimated HTML overhead per item
    return base64Size + htmlOverhead;
  }

  generatePageHtml(files, pageNum, totalPages) {
    const navigation = this.generateNavigation(pageNum, totalPages);
    const items = files.map(file => this.generateItemHtml(file)).join('\n');
    
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${this.options.pageTitle} - Page ${pageNum}</title>
    <style>
        ${this.generateCss()}
    </style>
</head>
<body>
    <header>
        <h1>${this.options.pageTitle}</h1>
        <p>Page ${pageNum} of ${totalPages} (${files.length} items)</p>
        ${navigation}
    </header>
    
    <main class="gallery">
        ${items}
    </main>
    
    <footer>
        ${navigation}
        <p>Generated on ${new Date().toLocaleString()}</p>
    </footer>
    
    ${this.options.enableKeyboardNavigation ? this.generateKeyboardScript(pageNum, totalPages) : ''}
</body>
</html>`;
  }

  generatePlainPageHtml(files, pageNum, totalPages) {
    const navigation = this.generatePlainNavigation(pageNum, totalPages);
    const items = files.map(file => this.generatePlainItemHtml(file)).join('\n');
    
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${this.options.pageTitle} - Page ${pageNum}</title>
</head>
<body>
    <header>
        <h1>${this.options.pageTitle}</h1>
        <p>Page ${pageNum} of ${totalPages} (${files.length} items)</p>
        ${navigation}
    </header>
    
    <main>
        ${items}
    </main>
    
    <footer>
        ${navigation}
        <p>Generated on ${new Date().toLocaleString()}</p>
    </footer>
</body>
</html>`;
  }

  generateNavigation(pageNum, totalPages) {
    if (totalPages <= 1) return '';
    
    let nav = '<nav class="pagination">';
    
    // Previous page
    if (pageNum > 1) {
      const prevFile = pageNum === 2 ? 'index.html' : `page-${pageNum - 1}.html`;
      nav += `<a href="${prevFile}" class="nav-btn prev" title="Previous page (←)">&lt; Previous</a>`;
    }
    
    // Page numbers (show first, last, current and neighbors)
    const maxVisible = 7;
    let startPage = Math.max(1, pageNum - Math.floor(maxVisible / 2));
    let endPage = Math.min(totalPages, startPage + maxVisible - 1);
    
    if (endPage - startPage + 1 < maxVisible) {
      startPage = Math.max(1, endPage - maxVisible + 1);
    }
    
    nav += '<div class="page-numbers">';
    
    if (startPage > 1) {
      nav += `<a href="index.html" class="page-num">1</a>`;
      if (startPage > 2) nav += '<span class="ellipsis">...</span>';
    }
    
    for (let i = startPage; i <= endPage; i++) {
      const fileName = i === 1 ? 'index.html' : `page-${i}.html`;
      const current = i === pageNum ? ' current' : '';
      nav += `<a href="${fileName}" class="page-num${current}">${i}</a>`;
    }
    
    if (endPage < totalPages) {
      if (endPage < totalPages - 1) nav += '<span class="ellipsis">...</span>';
      nav += `<a href="page-${totalPages}.html" class="page-num">${totalPages}</a>`;
    }
    
    nav += '</div>';
    
    // Next page
    if (pageNum < totalPages) {
      nav += `<a href="page-${pageNum + 1}.html" class="nav-btn next" title="Next page (→)">Next &gt;</a>`;
    }
    
    nav += '</nav>';
    return nav;
  }

  generatePlainNavigation(pageNum, totalPages) {
    if (totalPages <= 1) return '';
    
    let nav = '<nav>';
    
    // First page link
    if (pageNum > 1) {
      nav += `<a href="index_1.html">First</a> `;
    }
    
    // Previous page
    if (pageNum > 1) {
      nav += `<a href="index_${pageNum - 1}.html">Prev</a> `;
    }
    
    // Page numbers - show a few around current page
    const maxVisible = 5;
    let startPage = Math.max(1, pageNum - Math.floor(maxVisible / 2));
    let endPage = Math.min(totalPages, startPage + maxVisible - 1);
    
    for (let i = startPage; i <= endPage; i++) {
      if (i === pageNum) {
        nav += `<strong>${i}</strong> `;
      } else {
        nav += `<a href="index_${i}.html">${i}</a> `;
      }
    }
    
    // Next page
    if (pageNum < totalPages) {
      nav += `<a href="index_${pageNum + 1}.html">Next</a> `;
    }
    
    // Last page link
    if (pageNum < totalPages) {
      nav += `<a href="index_${totalPages}.html">Last</a>`;
    }
    
    nav += '</nav>';
    return nav;
  }

  generateItemHtml(file) {
    const fileUri = this.createFileUri(file.file_path);
    const fileName = path.basename(file.file_path);
    const fileInfo = this.options.showFileInfo ? this.generateFileInfo(file) : '';
    
    return `<div class="media-item" tabindex="0">
        <a href="${fileUri}" title="${this.escapeHtml(fileName)}">
            <img src="data:image/jpeg;base64,${file.base64_data}" 
                 alt="${this.escapeHtml(fileName)}"
                 width="${file.thumb_width}" 
                 height="${file.thumb_height}"
                 loading="lazy">
        </a>
        <div class="item-info">
            <div class="filename" title="${this.escapeHtml(file.file_path)}">${this.escapeHtml(fileName)}</div>
            ${fileInfo}
        </div>
    </div>`;
  }

  generatePlainItemHtml(file) {
    const fileUri = this.createFileUri(file.file_path);
    const fileName = path.basename(file.file_path);
    
    // Handle missing thumbnails with placeholder
    let imgSrc;
    if (file.base64_data) {
      imgSrc = `data:image/jpeg;base64,${file.base64_data}`;
    } else {
      imgSrc = `unavailable/${fileName}`;
    }
    
    // Ensure no whitespace surrounding the imgage element
    return `<a href="${fileUri}"><img src="${imgSrc}" alt="${this.escapeHtml(fileName)}"></a>`;
  }

  generateFileInfo(file) {
    const size = this.formatFileSize(file.size_bytes);
    const date = new Date(file.last_modified * 1000).toLocaleDateString();
    const ext = file.extension.toUpperCase();
    
    return `<div class="file-details">
        <span class="file-size">${size}</span>
        <span class="file-ext">${ext}</span>
        <span class="file-date">${date}</span>
    </div>`;
  }

  createFileUri(filePath) {
    // Handle Windows paths and ensure proper URI encoding
    const normalizedPath = path.resolve(filePath).replace(/\\/g, '/');
    
    // Handle Windows drive letters
    if (process.platform === 'win32' && /^[A-Za-z]:/.test(normalizedPath)) {
      return `file:///${encodeURI(normalizedPath)}`;
    }
    
    return `file://${encodeURI(normalizedPath)}`;
  }

  formatFileSize(bytes) {
    if (bytes === 0) return '0 B';
    
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    const size = bytes / Math.pow(1024, i);
    
    return `${size.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  escapeHtml(text) {
    const div = { innerHTML: text };
    return div.innerHTML
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  generateCss() {
    return `
        * {
            box-sizing: border-box;
        }
        
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            margin: 0;
            padding: 20px;
            background: #f5f5f5;
            color: #333;
        }
        
        header, footer {
            text-align: center;
            margin: 20px 0;
        }
        
        h1 {
            color: #2c3e50;
            margin-bottom: 10px;
        }
        
        .pagination {
            display: flex;
            justify-content: center;
            align-items: center;
            gap: 10px;
            margin: 20px 0;
            flex-wrap: wrap;
        }
        
        .nav-btn {
            padding: 8px 16px;
            background: #3498db;
            color: white;
            text-decoration: none;
            border-radius: 4px;
            font-weight: bold;
        }
        
        .nav-btn:hover {
            background: #2980b9;
        }
        
        .page-numbers {
            display: flex;
            gap: 5px;
            align-items: center;
        }
        
        .page-num {
            padding: 6px 12px;
            background: white;
            border: 1px solid #ddd;
            text-decoration: none;
            color: #333;
            border-radius: 3px;
        }
        
        .page-num:hover {
            background: #e8f4f8;
        }
        
        .page-num.current {
            background: #3498db;
            color: white;
            border-color: #3498db;
        }
        
        .ellipsis {
            padding: 6px;
            color: #999;
        }
        
        .gallery {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
            gap: 20px;
            max-width: 1400px;
            margin: 0 auto;
        }
        
        .media-item {
            background: white;
            border-radius: 8px;
            overflow: hidden;
            box-shadow: 0 2px 8px rgba(0,0,0,0.1);
            transition: transform 0.2s, box-shadow 0.2s;
        }
        
        .media-item:hover,
        .media-item:focus {
            transform: translateY(-2px);
            box-shadow: 0 4px 16px rgba(0,0,0,0.15);
            outline: none;
        }
        
        .media-item:focus {
            box-shadow: 0 4px 16px rgba(52, 152, 219, 0.3);
        }
        
        .media-item a {
            display: block;
            text-decoration: none;
        }
        
        .media-item img {
            width: 100%;
            height: 150px;
            object-fit: cover;
            display: block;
        }
        
        .item-info {
            padding: 12px;
        }
        
        .filename {
            font-weight: 500;
            color: #2c3e50;
            margin-bottom: 8px;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        
        .file-details {
            display: flex;
            gap: 10px;
            font-size: 12px;
            color: #7f8c8d;
        }
        
        .file-ext {
            background: #ecf0f1;
            padding: 2px 6px;
            border-radius: 3px;
            font-weight: bold;
        }
        
        @media (max-width: 768px) {
            body {
                padding: 10px;
            }
            
            .gallery {
                grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
                gap: 15px;
            }
            
            .pagination {
                gap: 5px;
            }
            
            .nav-btn {
                padding: 6px 12px;
                font-size: 14px;
            }
        }
    `;
  }

  generateKeyboardScript(pageNum, totalPages) {
    const prevPage = pageNum > 1 ? (pageNum === 2 ? 'index.html' : `page-${pageNum - 1}.html`) : null;
    const nextPage = pageNum < totalPages ? `page-${pageNum + 1}.html` : null;
    
    return `<script>
        document.addEventListener('keydown', function(e) {
            if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
            
            switch(e.key) {
                case 'ArrowLeft':
                case 'h':
                    ${prevPage ? `window.location.href = '${prevPage}';` : ''}
                    break;
                case 'ArrowRight':
                case 'l':
                    ${nextPage ? `window.location.href = '${nextPage}';` : ''}
                    break;
                case 'Home':
                    window.location.href = 'index.html';
                    break;
                case 'End':
                    ${totalPages > 1 ? `window.location.href = 'page-${totalPages}.html';` : ''}
                    break;
            }
        });
        
        // Focus management for accessibility
        document.querySelectorAll('.media-item').forEach((item, index) => {
            item.addEventListener('keydown', function(e) {
                const items = Array.from(document.querySelectorAll('.media-item'));
                const currentIndex = items.indexOf(this);
                
                switch(e.key) {
                    case 'ArrowDown':
                        e.preventDefault();
                        const nextRow = currentIndex + ${this.getItemsPerRow()};
                        if (nextRow < items.length) items[nextRow].focus();
                        break;
                    case 'ArrowUp':
                        e.preventDefault();
                        const prevRow = currentIndex - ${this.getItemsPerRow()};
                        if (prevRow >= 0) items[prevRow].focus();
                        break;
                    case 'Enter':
                    case ' ':
                        e.preventDefault();
                        this.querySelector('a').click();
                        break;
                }
            });
        });
    </script>`;
  }

  getItemsPerRow() {
    // Estimate items per row based on container width and item size
    // This is a rough estimate for keyboard navigation
    return 6;
  }

  async getGenerationStats() {
    const files = this.database.db.prepare(`
      SELECT COUNT(*) as count FROM file_metadata fm
      JOIN mini_thumbnails mt ON fm.id = mt.file_metadata_id
    `).get().count;

    return {
      filesWithThumbnails: files,
      estimatedPages: Math.ceil(files / (this.options.itemsPerPage || 100))
    };
  }
}