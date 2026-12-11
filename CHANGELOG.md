# Changelog

Format mengikuti [Keep a Changelog](https://keepachangelog.com/id/1.1.0/)
dan [Semantic Versioning](https://semver.org/lang/id/).

## [1.4.0] - 2026-12-11

### Added

- Generator QR Code untuk subdomain situs maupun URL/teks bebas dari bilah
  atas (`QR Code`) atau tombol `QR` di setiap baris situs.
- Pilihan 6 bentuk bingkai luar QR Code: Hati, Lingkaran, Kotak membulat,
  Segi enam, Berlian, dan Bintang beserta teks atas yang dapat diubah.
- Pengaturan 4 warna independen (latar, bingkai, modul QR, dan teks) lewat
  color picker atau kode hex, serta ekspor ke file PNG (1024x1024) dan SVG.

## [1.3.1] - 2026-12-06

### Added

- Mode HP/tablet memakai emulasi Chrome DevTools Protocol: viewport, device
  pixel ratio, touch, media `hover`/`pointer`, dan user agent perangkat.

### Changed

- Preset perangkat HP dikurangi menjadi 5 perangkat populer: iPhone 15 Pro,
  Samsung Galaxy S24, Google Pixel 8, Xiaomi 14, dan OnePlus 12.

## [1.3.0] - 2026-12-06

### Added

- Preview situs punya pilihan mode **HP**, **Tablet**, dan **Desktop**. Mode HP
  menyediakan 20 preset merek: Apple, Samsung, Xiaomi, Google, Huawei, Oppo,
  Vivo, Realme, OnePlus, Honor, Motorola, Nokia, Sony, Asus, Infinix, Tecno,
  Lenovo, Meizu, ZTE, dan Nothing; setiap preset memakai lebar viewport dan
  user agent perangkat.

## [1.2.2] - 2026-12-06

### Changed

- Tombol **Push/Deploy** otomatis fetch dan menjalankan
  `git pull --rebase --autostash` sebelum membuat commit timestamp.
- Konflik saat pull otomatis memunculkan konfirmasi. Jika disetujui, folder
  oneworker dihapus dan di-clone ulang dari origin di lokasi yang sama.

## [1.2.1] - 2026-12-06

### Changed

- Tombol **Buka** diganti menjadi **Preview**. Situs dibuka di jendela preview
  Electron, bukan browser eksternal.

## [1.2.0] - 2026-12-06

### Changed

- Tombol **Push** tidak lagi membuat file timestamp baru setiap klik. File
  `timestamp.txt` yang sama diperbarui isinya sebelum commit dan push.
- Tambah situs tidak meng-clone isi submodule ke lokal. Aplikasi hanya membuat
  folder kosong, gitlink, dan entri `.gitmodules`; isi situs diambil saat build
  atau checkout.

## [1.1.6] - 2026-12-05

### Changed

- Pemicu deploy dipindahkan dari tombol **Refresh** ke tombol **Push**.
  Refresh kembali hanya menjalankan pull dan update submodule; Push menulis
  file timestamp, commit `chore: trigger deploy <timestamp>`, lalu push.
- Tambah, ubah, dan hapus situs otomatis fetch dan menjalankan
  `git pull --rebase --autostash origin <branch>` bila remote punya commit
  baru, lalu melanjutkan operasi tanpa perlu klik tombol Pull.

## [1.1.5] - 2026-12-05

### Added

- Tombol **Refresh** menulis file bernama timestamp, membuat commit
  `chore: trigger deploy <timestamp>`, lalu push untuk memicu build Cloudflare.
- Judul jendela dan judul dokumen menampilkan versi aplikasi, misalnya
  `Pengelola Situs - ver 1.1.5`.

### Fixed

- Rename situs tidak lagi gagal dengan pesan `index.html` ketika submodule
  belum ter-checkout di perangkat tersebut. Validasi `index.html` hanya
  dijalankan saat URL berubah dan isi submodule tersedia.

## [1.1.4] - 2026-12-05

### Fixed

- Notifikasi pembaruan tidak pernah muncul karena `preload.js` tidak
  mengekspos `onUpdateState`; `init()` gagal sebelum membaca state pembaruan.
  Langganan channel `update:state` kini tersedia dan banner/status pembaruan
  kembali diperbarui.
- Rename situs gagal di Windows dengan `EPERM` saat menulis file `.git`
  submodule. Git for Windows menandai file itu hidden, dan `fs.writeFile`
  dengan `O_CREAT` ditolak; penulisan kini memakai handle `r+` lalu truncate.
  Rollback juga mengembalikan `core.worktree` submodule agar repo tidak
  tertinggal menunjuk folder baru yang tidak ada.

## [1.1.3] - 2026-12-04

### Added

- Tombol **Push** di bilah alat memanggil `SiteManager.pushToOrigin()` untuk
  menjalankan `git push origin <branch-aktif>`. Push tidak membuat commit,
  tidak meng-stage, tidak mengubah working tree, dan tidak pull/fetch/rebase.
  Kalau `origin/<branch>` sudah sama dengan HEAD, push dilewati dan dilaporkan
  tidak ada commit baru. HEAD detached ditolak; push non-fast-forward dan
  error autentikasi dilaporkan sebagai `OperationError` berisi saran
  `git pull --rebase` beserta stderr git.

### Changed

- Edit situs hanya menolak perubahan lokal pada path yang disentuh operasi
  (`wrangler.toml`, `.gitmodules`, dan folder submodule situs yang diedit).
  Perubahan tak terkait di root tidak lagi memblokir edit dan tidak ikut
  ter-commit. Sinkronisasi tetap menolak working tree kotor secara penuh.
- Folder repo yang dipilih disimpan di settings aplikasi dan dipulihkan saat
  aplikasi dibuka lagi, sehingga tidak perlu memilih ulang. Path disimpan
  ternormalisasi (`path.resolve`), penulisan settings dibuat atomik
  (tmp + rename), dan path tersimpan yang tidak valid jatuh ke deteksi
  otomatis tanpa menghentikan aplikasi.

## [1.1.2] - 2026-12-04

### Fixed

- Rilis GitHub kini dibuat satu kali setelah build (`--publish never` lalu
  `gh release create`/`upload`), sehingga tidak lagi muncul release duplikat
  dan semua aset terkumpul dalam satu release.

### Added

- Edit situs: ubah label dan/atau URL repo submodule lewat `editSite`. Branch
  submodule yang ada dipertahankan; rename memindahkan folder, section/path
  `.gitmodules`, `.git/modules`, dan route `wrangler.toml` dalam satu commit
  `chore: ubah situs <label>`. URL saja juga didukung. Commit dan push selalu
  dijalankan otomatis; push gagal tidak membuang commit.
- Notifikasi pembaruan berupa banner: unduhan otomatis, tombol pasang sekarang,
  dan pemasangan otomatis saat aplikasi ditutup lalu dibuka kembali. Installer
  NSIS mengganti instalasi lama tanpa menghapus data pengguna.
- Dialog **Identitas git** untuk membaca dan menyetel `user.name`/`user.email`
  global, dengan validasi nama/email. Operasi commit kini meminta identitas
  diset terlebih dahulu agar tidak gagal di tengah jalan.
- Tombol Refresh kini menarik perubahan dari origin dengan
  `git pull --ff-only origin <branch>` lalu menjalankan
  `git submodule update --init --recursive` sebelum memuat ulang daftar situs.
  Sinkronisasi ditolak saat working tree kotor, ada perubahan ter-stage, atau
  HEAD detached.

### Changed

- Form tambah, edit, dan hapus situs disederhanakan: opsi branch/commit/push
  dihapus dan nilainya di-hardcode. Branch memakai default repo, sedangkan
  commit dan push selalu dijalankan otomatis.
- Kolom branch dan status dihapus dari tabel situs.
- Ikon aplikasi baru berupa pohon domain (satu domain induk dengan tiga
  subdomain) pada latar hijau hutan, dengan satu subdomain aksen oranye.
  Menggantikan ilustrasi lama yang tidak terbaca pada ukuran 16–32 px.

## [1.1.1] - 2026-12-04

### Fixed

- Workflow rilis tidak lagi gagal di Node 22: tes dijalankan lewat discovery
  `node --test` tanpa argumen direktori.
- Tes dipisah ke runner Linux, sedangkan build installer tetap di Windows.

## [1.1.0] - 2026-12-04

### Added

- Pemeriksaan pembaruan otomatis 5 detik setelah aplikasi dibuka, lalu setiap
  6 jam, lewat `electron-updater` dan GitHub Releases.
- Unduhan installer di latar belakang dengan progres di bilah status.
- Tombol `Pasang vX.Y.Z` untuk restart dan memasang pembaruan, plus pemasangan
  otomatis saat aplikasi ditutup.
- Indikator versi aplikasi di bilah status.

## [1.0.0] - 2026-12-04

### Added

- Aplikasi desktop Electron untuk mengelola submodule situs di repo `oneworker`.
- Tambah situs: submodule, route, dan entri `wrangler.toml` dalam satu alur.
- Hapus situs: bersihkan submodule, route, dan folder tanpa menyentuh data lain.
- Pemeriksaan working tree dan rollback saat repo situs tidak punya `index.html`.
- Build installer Windows (NSIS) dan arsip zip lewat `electron-builder`.
- Workflow CI dan rilis otomatis GitHub Actions berdasarkan tag `v*`.
