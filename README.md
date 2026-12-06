# Pengelola Situs

Aplikasi desktop untuk repo `oneworker`: menambah submodule situs, menambahkan
route, dan menghapus situs tanpa menyentuh `.gitmodules` atau `wrangler.toml`
secara manual.

Folder ini sengaja berada di luar repo `oneworker` (sibling `../oneworker`).
Aplikasi tidak ikut ter-commit bersama worker.

## Menjalankan

Butuh Git di `PATH`. Jalankan dari folder ini:

```bash
npm install
npm start
```

Saat pertama dibuka, pilih folder root repo `oneworker` (folder yang berisi
`wrangler.toml`, `src/index.js`, dan `public/sites`). Kalau folder sibling
bernama `oneworker` ada, aplikasi menemukannya sendiri. Folder pilihan disimpan
di settings aplikasi dan dipakai lagi saat aplikasi dibuka berikutnya, jadi
tidak perlu memilih ulang. Kalau folder tersimpan sudah tidak valid, aplikasi
jatuh ke deteksi otomatis tanpa berhenti.

## Identitas git

Tombol **Identitas git** di bilah atas membuka dialog untuk membaca dan mengisi
`user.name` serta `user.email`. Nilainya disimpan sebagai konfigurasi git
global (`git config --global`) untuk mesin ini dan dipakai semua repo.

Identitas wajib diset sebelum commit situs. Kalau belum lengkap, tombol
ditandai peringatan dan operasi tambah/edit/hapus akan membuka dialog ini lebih
dulu karena semuanya selalu membuat commit. Nama dan email di-trim, tidak boleh
kosong, maksimal 255/320 karakter, tidak boleh diawali strip atau berisi
karakter kontrol, dan email harus berbentuk `nama@domain`.

## Pull otomatis sebelum mengubah situs

Sebelum menambah, mengubah, atau menghapus situs, aplikasi menjalankan
`git fetch --quiet origin <branch-aktif>`. Kalau remote punya commit yang belum
ada di lokal, aplikasi langsung menjalankan:

```bash
git pull --rebase --autostash origin <branch-aktif>
```

Setelah pull berhasil, operasi dilanjutkan otomatis tanpa perlu klik tombol
**Pull dulu oy**. Kalau pull atau rebase gagal karena konflik, aplikasi
menampilkan konfirmasi. Jika disetujui, folder oneworker dihapus dan di-clone
ulang dari origin di lokasi yang sama; perubahan lokal yang belum di-push akan
hilang. Kalau pengecekan remote gagal karena offline atau branch belum ada di
origin, operasi tetap berjalan dan kegagalan push dilaporkan seperti biasa.

## Tambah situs

Isi:

| Field | Keterangan |
|---|---|
| Label | Satu label DNS. Label menjadi `<label>.puvistoreable.web.id`. |
| URL repo | URL repo situs yang bisa dibaca mesin ini, mis. `git@github.com:USER/REPO.git` atau URL HTTPS. |

Aplikasi tidak meng-clone isi submodule ke lokal. Yang dibuat hanya folder
kosong, gitlink, dan entri `.gitmodules`; isi situs diambil saat build atau
checkout di mesin lain. Aplikasi menjalankan:

```bash
git ls-remote <url> <ref>
git config -f .gitmodules submodule.public/sites/<label>.path public/sites/<label>
git config -f .gitmodules submodule.public/sites/<label>.url <url>
git config -f .gitmodules submodule.public/sites/<label>.update none
git update-index --add --cacheinfo 160000,<sha>,public/sites/<label>
```

Lalu blok `[[routes]]` yang cocok ditambahkan ke `wrangler.toml`, diikuti commit
`feat: situs <label>` dan push ke origin. Karena isi repo tidak di-checkout,
`index.html` tidak diverifikasi secara lokal; validasi terjadi saat build.
Situs baru akan tampil dengan status `not-checked-out` sampai isinya diambil.

Kalau salah satu langkah sebelum commit gagal, submodule, route, dan stage
dikembalikan. Push yang gagal tidak menghapus commit; pesan errornya memuat
perintah pull dan push manual.

## Edit situs

Pilih **Ubah** pada baris situs. Isi label baru (kosongkan jika tidak ingin
rename) dan URL repo baru. Branch submodule yang sudah ada dipertahankan.

Commit dan push selalu dijalankan otomatis. Push yang gagal tidak membuang
commit; pesan errornya memuat perintah pull dan push manual.

Pemeriksaan working tree kotor untuk edit hanya mencakup path yang disentuh
operasi ini: `.gitmodules`, `wrangler.toml`, dan folder `public/sites/<label>`
yang diedit (termasuk isi submodule-nya yang kotor). Perubahan lokal lain di
repo — misalnya file untracked atau hasil suntingan di root — tidak menghalangi
edit dan tidak ikut ter-commit. Pemeriksaan yang sama dipakai saat menghapus
situs. Sinkronisasi tetap menolak working tree kotor secara penuh.

- URL saja: `.gitmodules` diperbarui, lalu `git submodule sync --recursive` dan
  `git submodule update --init --recursive` dijalankan. Kalau submodule
  ter-checkout, `index.html` diverifikasi sebelum commit
  `chore: ubah situs <label>`.
- Rename label: folder submodule dipindahkan, section dan `path` di
  `.gitmodules` diperbarui, `.git/modules` ikut dipindahkan beserta pointer
  `gitdir` submodule, route di `wrangler.toml` diganti di tempat (urutan dan
  CRLF dipertahankan), lalu sync/update. Rename tidak mewajibkan submodule
  sudah ter-checkout atau punya `index.html`. Commit memakai pesan
  `chore: ubah situs <label-baru>`, lalu di-push.

## Hapus situs

Pilih **Hapus** pada baris situs dan ketik label persis untuk mengonfirmasi.
Aplikasi menjalankan deinit, menghapus gitlink/folder, menghapus section
`.gitmodules`, menghapus **route yang persis cocok** dari `wrangler.toml`, lalu
langsung commit `chore: hapus situs <label>` dan push ke origin secara otomatis.
Push yang gagal tidak membuang commit.

Penghapusan ditolak kalau submodule masih punya perubahan lokal yang belum
disimpan. Aplikasi juga menolak kalau sudah ada perubahan lain yang ter-stage,
supaya commit tidak ikut membawa pekerjaan lain.

## Sinkronkan repo

Tombol **Refresh** di bilah alat menarik perubahan terbaru dari origin, lalu
memuat ulang daftar situs. Aplikasi menjalankan:

```bash
git pull --ff-only origin <branch-aktif>
git submodule update --init --recursive
```

`--ff-only` sengaja dipakai supaya sinkronisasi tidak membuat merge commit.
Sinkronisasi ditolak kalau working tree kotor (termasuk file untracked), ada
perubahan yang sudah di-stage, atau HEAD sedang detached. Kalau branch sudah
paling baru, aplikasi menampilkan bahwa repo sudah terbaru, tetapi submodule
tetap diperbarui.

## Push perubahan dan picu deploy

Tombol **Push** di bilah alat memperbarui `timestamp.txt`, membuat commit,
lalu push ke origin untuk memicu build Cloudflare. Sebelum commit, aplikasi
fetch dan otomatis menjalankan `git pull --rebase --autostash` kalau remote
punya commit baru. Aplikasi menjalankan:

```bash
git fetch origin <branch-aktif>
git pull --rebase --autostash origin <branch-aktif>   # bila remote lebih baru
git add -- timestamp.txt
git commit -m "chore: trigger deploy <timestamp>"
git push origin <branch-aktif>
```

Isi `timestamp.txt` diganti dengan waktu ISO setiap klik Push, misalnya
`2026-12-05T02-46-31-123Z`. File yang sama dipakai terus, tidak membuat file
timestamp baru. Push ditolak kalau HEAD detached, ada perubahan yang sudah
di-stage, atau identitas git belum diset. Kalau push gagal, commit timestamp
tetap tersimpan dan pesan errornya memuat perintah pull/push manual.

## Autentikasi git

Aplikasi tidak punya terminal interaktif. Pakai SSH agent/key yang tidak
meminta passphrase saat runtime, atau HTTPS dengan Git Credential Manager yang
sudah menyimpan kredensial. Prompt terminal dimatikan (`GIT_TERMINAL_PROMPT=0`)
supaya perintah gagal dengan pesan jelas, bukan menggantung.

## Build Windows

```bash
npm run dist       # NSIS installer
npm run dist:zip   # arsip zip, tanpa installer
npm run dist:dir   # folder aplikasi untuk pengecekan cepat
```

Hasil ada di `release/`. `dist` dan `dist:zip` memakai `electron-builder` untuk
target Windows. Build lintas platform paling mudah dari Windows; di Linux,
`dist:dir` sudah cukup untuk memastikan aplikasi terbungkus.

## Rilis

Versi mengikuti Semantic Versioning. Naikkan versi, buat tag, lalu push:

```bash
npm run release:patch   # 1.0.0 -> 1.0.1
npm run release:minor   # 1.0.0 -> 1.1.0
npm run release:major   # 1.0.0 -> 2.0.0
npm run release:push
```

`npm run release:*` menjalankan tes dulu (`preversion`), memperbarui
`package.json`, membuat commit `chore(release): vX.Y.Z`, dan membuat tag
`vX.Y.Z`. `release:push` mengirim commit beserta tag.

Push tag `v*` memicu `.github/workflows/release.yml`: tes dijalankan di
`windows-latest`, tag dicocokkan dengan versi `package.json`, lalu installer
NSIS dibangun dan dipublikasikan sebagai GitHub Release. Aset bernama
`sitemanager-<versi>-setup.exe`.

Installer tidak ditandatangani, jadi Windows SmartScreen bisa menampilkan
peringatan. Untuk meninjau rilis sebelum terbit, ubah `build.publish[0].releaseType`
di `package.json` dari `release` menjadi `draft`.

## Pembaruan otomatis

Aplikasi terpasang memeriksa rilis GitHub 5 detik setelah dibuka, lalu setiap
6 jam. Jika ada versi lebih baru, banner notifikasi muncul, installer diunduh
otomatis di latar belakang, dan statusnya muncul di bilah status:

- `Mengunduh vX.Y.Z…` menampilkan progres unduhan,
- tombol pasang sekarang `Pasang vX.Y.Z` meminta konfirmasi, lalu aplikasi
  restart dan memasangnya,
- menutup aplikasi setelah unduhan selesai juga memasang pembaruan otomatis
  (`autoInstallOnAppQuit`), lalu membuka aplikasi kembali,
- `Cek update gagal` bisa diklik untuk mencoba lagi.

Installer adalah paket NSIS. Saat dipasang, NSIS mengganti atau menghapus
instalasi lama di folder aplikasi; data pengguna (settings di folder
`userData`) tidak dihapus. Tidak ada token yang ditanam di aplikasi—unduhan
memakai aset rilis publik.

Auto-update hanya berjalan di build Windows terpasang (bukan `npm start`).
Aset rilis harus bisa diakses publik: repo publik atau feed pembaruan publik.
Repo private membutuhkan token untuk mengunduh rilis, jadi jangan pakai repo
private tanpa feed publik. Jangan hapus `latest.yml` dan `.blockmap` dari aset
release—`electron-updater` memakai keduanya untuk menemukan dan memverifikasi
installer.

Build 1.1.0 adalah versi pertama dengan mekanisme ini; pengguna 1.0.0 harus
memasang 1.1.0 secara manual sekali, setelah itu pembaruan berikutnya otomatis.

## Tes

```bash
npm test
```

Tes memakai repo git sementara dan memeriksa:

- tambah/hapus dua label yang berdekatan (`kopi` dan `my-kopi`) tidak saling
  menghapus route,
- edit URL saja memperbarui `.gitmodules` dan commit `chore: ubah situs`,
- edit rename memindahkan folder, section/path submodule, route, dan tetap
  menyisakan submodule yang bisa dipakai (`index.html` ada),
- commit dan working tree bersih,
- push gagal tetap menyisakan commit,
- penolakan working tree kotor,
- sync menarik commit baru dari origin dan meninggalkan working tree bersih,
- sync menolak working tree kotor dan HEAD detached,
- push mengirim commit lokal ke bare origin, tidak mengulang push saat sudah
  sama, dan tidak mengubah working tree,
- push menolak HEAD detached dan melaporkan non-fast-forward dengan pesan
  pull/rebase,
- rollback saat repo situs tidak punya `index.html`,
- editor route mempertahankan CRLF dan urutan properti.

## Struktur

```
src/core/routes.js       baca/tambah/hapus blok [[routes]] secara exact
src/core/gitmodules.js   parser output git config .gitmodules
src/core/labels.js       validasi label, branch, URL
src/core/runner.js       spawn git dengan streaming log dan cancel
src/core/manager.js      operasi tambah/edit/hapus/push/listing
src/main/main.js         Electron main process dan IPC
src/preload.js           bridge contextIsolation
src/renderer/            UI (HTML, CSS, JS tanpa bundler)
test/                    node:test
```
