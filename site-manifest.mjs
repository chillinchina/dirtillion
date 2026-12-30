// One route list for the server and the build, matching the live site.
export const PAGE_ROUTES = new Map([
  ['/', 'index.html'],
  ['/index.html', 'index.html'],
  ['/about', 'page-about.html'],
  ['/privacy', 'page-about.html'],
  ['/rules', 'page-about.html'],
  ['/about.html', 'about.html'],
  ['/admin', 'admin.html'],
  ['/admin.html', 'admin.html'],
]);

export const STATIC_FILES = new Set([
  '/style.css',
  '/main.js',
  '/spritework.js',
  '/voice.js',
  '/manifest.webmanifest',
  '/robots.txt',
  '/admin.js',
]);

export const STATIC_DIRS = ['/assets/', '/flags/'];

export const BUILD_FILES = [
  ...new Set([...PAGE_ROUTES.values(), ...[...STATIC_FILES].map((p) => p.slice(1))]),
];

export const BUILD_DIRS = STATIC_DIRS.map((dir) => dir.slice(1, -1));

// Server-side modules copied into dist/ next to the site files.
export const SERVER_FILES = ['server.mjs', 'site-manifest.mjs', 'mock-backend.mjs', 'packs.mjs', 'gear.mjs', 'gear-data.mjs', 'item-names.mjs', 'chess.mjs', 'voice-local.mjs'];
