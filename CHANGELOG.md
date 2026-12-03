# Changelog

Format mengikuti [Keep a Changelog](https://keepachangelog.com/id/1.1.0/)
dan [Semantic Versioning](https://semver.org/lang/id/).

## [1.0.0] - 2026-12-04

### Added

- Aplikasi desktop Electron untuk mengelola submodule situs di repo `oneworker`.
- Tambah situs: submodule, route, dan entri `wrangler.toml` dalam satu alur.
- Hapus situs: bersihkan submodule, route, dan folder tanpa menyentuh data lain.
- Pemeriksaan working tree dan rollback saat repo situs tidak punya `index.html`.
- Build installer Windows (NSIS) dan arsip zip lewat `electron-builder`.
- Workflow CI dan rilis otomatis GitHub Actions berdasarkan tag `v*`.
