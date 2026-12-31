/* ============================================================================
 * KasToko — Frontend Logic (Vanilla JS, Mobile-First PWA)
 * Fitur: 5 Menu Utama, Mode Demo (localStorage) + Sync Google Apps Script,
 *        Kompresi Foto Canvas, OCR Nota (Tesseract.js), Scan Barcode
 *        (html5-qrcode), Chart.js, Import/Export Excel 5 Sheet (SheetJS),
 *        Hak Akses Owner/Admin (PIN lokal), & PWA Install Prompt.
 * ============================================================================ */

(() => {
  'use strict';

  const STORAGE_KEYS = {
    SETTINGS: 'kastoko_settings_v2',
    DEMO_DB: 'kastoko_demo_db_v2',
    ROLE: 'kastoko_role_v2'
  };

  const DEFAULT_CATEGORIES = {
    Pemasukan: ['Penjualan Tunai', 'Penjualan Transfer', 'Penjualan QRIS', 'Pelunasan Piutang', 'Pendapatan Lain'],
    Pengeluaran: ['Belanja Stok Barang', 'Listrik & Air', 'Gaji Karyawan', 'Plastik & Kemasan', 'Pembayaran Hutang', 'Operasional Toko']
  };

  const MONTH_NAMES = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  // Runtime state
  const state = {
    settings: {
      storeName: 'Toko Berkah Jaya',
      webAppUrl: '',
      apiToken: '',
      ownerPin: '1234'
    },
    role: 'owner', // 'owner' | 'admin'
    activeTab: 'home',
    txSub: 'Pemasukan',
    gdSub: 'stok',
    htSub: 'Piutang',
    breakdownMode: 'dompet',
    lowOnly: false,
    txDompet: 'Cash',
    txMetode: 'Cash',
    htFormJenis: 'Piutang',
    settleDompet: 'Cash',
    txPhoto: null,  // { base64, mime, name, sizeLabel }
    brgPhoto: null, // { base64, mime, name, sizeLabel }
    opnameDraft: {}, // { [barang_id]: number }
    pendingPinAction: null,
    deferredInstallPrompt: null,
    qrScanner: null,
    qrTarget: null, // 'barang' | 'search'
    charts: { flow: null, breakdown: null },
    db: {
      dompet: [],
      transaksi: [],
      gudang: [],
      mutasi: [],
      hutang: [],
      template: null,
      closingLogs: []
    }
  };

  // ==========================================================================
  // HELPERS
  // ==========================================================================
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isOnlineMode() {
    return Boolean(state.settings.webAppUrl && state.settings.webAppUrl.trim().startsWith('http'));
  }

  function isOwner() {
    return state.role === 'owner';
  }

  function todayStr(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function nowTimeStr() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function currentMonthStr() {
    return todayStr().slice(0, 7);
  }

  function formatRupiah(num) {
    const n = Number(num) || 0;
    const sign = n < 0 ? '-' : '';
    return `${sign}Rp ${Math.abs(Math.round(n)).toLocaleString('id-ID')}`;
  }

  function formatNumberInput(val) {
    const digits = String(val || '').replace(/[^\d]/g, '');
    if (!digits) return '';
    return Number(digits).toLocaleString('id-ID');
  }

  function parseNumber(val) {
    if (typeof val === 'number') return isNaN(val) ? 0 : val;
    const digits = String(val || '').replace(/[^\d-]/g, '');
    const n = Number(digits);
    return isNaN(n) ? 0 : n;
  }

  function formatDateId(iso) {
    if (!iso) return '-';
    const parts = String(iso).split('-');
    if (parts.length !== 3) return iso;
    const mIdx = Number(parts[1]) - 1;
    return `${Number(parts[2])} ${(MONTH_NAMES[mIdx] || '').slice(0, 3)} ${parts[0]}`;
  }

  function formatLongDateToday() {
    const d = new Date();
    const days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
    return `${days[d.getDay()]}, ${d.getDate()} ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
  }

  function haptic(ms = 12) {
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (_) {}
  }

  function renderSkeletonRows(count = 4) {
    return Array.from({ length: count }).map(() => `
      <div class="skeleton-row" aria-hidden="true">
        <div class="skeleton skeleton-circle"></div>
        <div class="skeleton-col">
          <div class="skeleton skeleton-line"></div>
          <div class="skeleton skeleton-line short"></div>
        </div>
        <div class="skeleton skeleton-amt"></div>
      </div>
    `).join('');
  }

  function setSyncIndicator(active) {
    const conn = $('#connectionBadge');
    const refBtn = $('#btnRefreshData');
    if (conn) conn.classList.toggle('syncing', active);
    if (refBtn) {
      refBtn.disabled = active;
      refBtn.textContent = active ? 'Memuat...' : 'Sinkron';
    }
  }

  function confirmDialog(title, message, okLabel = 'Ya, Lanjutkan', isDanger = false) {
    return new Promise((resolve) => {
      $('#confirmTitle').textContent = title;
      $('#confirmMessage').textContent = message;
      const okBtn = $('#btnConfirmOk');
      okBtn.textContent = okLabel;
      okBtn.className = isDanger ? 'btn btn-danger-outline' : 'btn btn-primary';
      openModal('modalConfirm');

      const cleanup = (result) => {
        okBtn.removeEventListener('click', onOk);
        $('#btnConfirmCancel').removeEventListener('click', onCancel);
        $('#btnConfirmCancelX').removeEventListener('click', onCancel);
        closeModal('modalConfirm');
        resolve(result);
      };
      const onOk = () => { haptic(16); cleanup(true); };
      const onCancel = () => cleanup(false);

      okBtn.addEventListener('click', onOk);
      $('#btnConfirmCancel').addEventListener('click', onCancel);
      $('#btnConfirmCancelX').addEventListener('click', onCancel);
    });
  }

  function genId(prefix) {
    const stamp = new Date().toISOString().replace(/\D/g, '').slice(2, 14);
    const rnd = Math.floor(100 + Math.random() * 900);
    return `${prefix}-${stamp}-${rnd}`;
  }

  function showToast(msg, type = 'info') {
    const wrap = $('#toastWrap');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 2800);
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = true;
    const anyOpen = $$('.modal-backdrop').some((m) => !m.hidden);
    if (!anyOpen) document.body.style.overflow = '';
  }

  function bindCurrencyFormat(inputEl) {
    if (!inputEl) return;
    inputEl.addEventListener('input', () => {
      const formatted = formatNumberInput(inputEl.value);
      inputEl.value = formatted;
    });
  }

  function getActiveCategories(tipe) {
    const tpl = state.db.template;
    if (tpl) {
      const arr = tipe === 'Pemasukan' ? tpl.kategori_pemasukan : tpl.kategori_pengeluaran;
      if (Array.isArray(arr) && arr.length) return arr;
    }
    return DEFAULT_CATEGORIES[tipe] || DEFAULT_CATEGORIES.Pemasukan;
  }

  function computeWalletBalances() {
    const base = { Cash: 0, Bank: 0, QRIS: 0 };
    state.db.dompet.forEach((d) => {
      const key = d.kode || 'Cash';
      if (base[key] !== undefined) base[key] = Number(d.saldo_awal) || 0;
    });
    state.db.transaksi.forEach((t) => {
      const key = base[t.dompet] !== undefined ? t.dompet : 'Cash';
      const nom = Number(t.nominal) || 0;
      base[key] += (t.tipe === 'Pemasukan' ? nom : -nom);
    });
    return {
      Cash: base.Cash,
      Bank: base.Bank,
      QRIS: base.QRIS,
      Total: base.Cash + base.Bank + base.QRIS
    };
  }

  function effectiveHutangStatus(h) {
    if (h.status === 'Lunas') return 'Lunas';
    if (h.jatuh_tempo && h.jatuh_tempo < todayStr()) return 'Jatuh Tempo';
    return h.status || 'Belum Lunas';
  }

  // ==========================================================================
  // SEED DEMO DATA (REALISTIC INDONESIAN RETAIL STORE)
  // ==========================================================================
  function createDemoData() {
    const d0 = todayStr(0);
    const d1 = todayStr(-1);
    const d2 = todayStr(-2);
    const d3 = todayStr(-3);
    const d5 = todayStr(-5);
    const d8 = todayStr(-8);
    const dueOver = todayStr(-4);
    const dueSoon = todayStr(5);
    const dueLater = todayStr(12);

    return {
      dompet: [
        { id: 'DMP-CASH', kode: 'Cash', nama: 'Laci Cash', saldo_awal: 1850000, catatan: 'Uang tunai kasir' },
        { id: 'DMP-BANK', kode: 'Bank', nama: 'Rekening Bank', saldo_awal: 14500000, catatan: 'BCA Bisnis Toko' },
        { id: 'DMP-QRIS', kode: 'QRIS', nama: 'QRIS / E-Wallet', saldo_awal: 3250000, catatan: 'QRIS Statis & DANA' }
      ],
      transaksi: [
        { id: 'TRX-D01', tanggal: d0, waktu: '14:20', tipe: 'Pemasukan', dompet: 'QRIS', metode: 'Bukti TF', kategori: 'Penjualan QRIS', nominal: 485000, keterangan: 'Transaksi QRIS sesi siang', foto_url: '' },
        { id: 'TRX-D02', tanggal: d0, waktu: '11:45', tipe: 'Pemasukan', dompet: 'Cash', metode: 'Cash', kategori: 'Penjualan Tunai', nominal: 920000, keterangan: 'Penjualan tunai pagi', foto_url: '' },
        { id: 'TRX-D03', tanggal: d0, waktu: '09:10', tipe: 'Pengeluaran', dompet: 'Cash', metode: 'Nota Harian', kategori: 'Plastik & Kemasan', nominal: 135000, keterangan: 'Beli kresek HD & lakban bening', foto_url: '' },
        { id: 'TRX-D04', tanggal: d1, waktu: '17:30', tipe: 'Pemasukan', dompet: 'Bank', metode: 'Bukti TF', kategori: 'Penjualan Transfer', nominal: 2150000, keterangan: 'Pesanan grosir warung Bu Sari', foto_url: '' },
        { id: 'TRX-D05', tanggal: d1, waktu: '15:00', tipe: 'Pengeluaran', dompet: 'Bank', metode: 'Bukti TF', kategori: 'Belanja Stok Barang', nominal: 1650000, keterangan: 'Restock minyak goreng & beras', foto_url: '' },
        { id: 'TRX-D06', tanggal: d2, waktu: '18:10', tipe: 'Pemasukan', dompet: 'Cash', metode: 'Cash', kategori: 'Penjualan Tunai', nominal: 1340000, keterangan: 'Rekap kasir harian', foto_url: '' },
        { id: 'TRX-D07', tanggal: d2, waktu: '10:05', tipe: 'Pengeluaran', dompet: 'QRIS', metode: 'Nota Harian', kategori: 'Listrik & Air', nominal: 310000, keterangan: 'Token listrik toko', foto_url: '' },
        { id: 'TRX-D08', tanggal: d3, waktu: '16:40', tipe: 'Pemasukan', dompet: 'QRIS', metode: 'Bukti TF', kategori: 'Penjualan QRIS', nominal: 780000, keterangan: 'Akumulasi pembayaran QRIS', foto_url: '' },
        { id: 'TRX-D09', tanggal: d5, waktu: '13:15', tipe: 'Pengeluaran', dompet: 'Cash', metode: 'Nota Harian', kategori: 'Operasional Toko', nominal: 225000, keterangan: 'Bensin antar pesanan & konsumsi', foto_url: '' },
        { id: 'TRX-D10', tanggal: d8, waktu: '12:00', tipe: 'Pemasukan', dompet: 'Bank', metode: 'Bukti TF', kategori: 'Penjualan Transfer', nominal: 3420000, keterangan: 'Order katering kantor kecamatan', foto_url: '' }
      ],
      gudang: [
        { id: 'BRG-01', sku: '8991001100012', nama: 'Beras Premium Pandan 5kg', kategori: 'Sembako', satuan: 'sak', stok: 18, stok_min: 6, lokasi_rak: 'A-01', harga_beli: 68000, harga_jual: 76000, foto_url: '' },
        { id: 'BRG-02', sku: '8992761134021', nama: 'Minyak Goreng Pouch 2L', kategori: 'Sembako', satuan: 'pcs', stok: 5, stok_min: 10, lokasi_rak: 'A-02', harga_beli: 33000, harga_jual: 37500, foto_url: '' },
        { id: 'BRG-03', sku: '8996001301015', nama: 'Gula Pasir Kristal 1kg', kategori: 'Sembako', satuan: 'kg', stok: 24, stok_min: 8, lokasi_rak: 'A-03', harga_beli: 15500, harga_jual: 18000, foto_url: '' },
        { id: 'BRG-04', sku: '8998866200453', nama: 'Mie Instan Goreng (Dus)', kategori: 'Makanan Ringan', satuan: 'dus', stok: 4, stok_min: 5, lokasi_rak: 'B-01', harga_beli: 112000, harga_jual: 122000, foto_url: '' },
        { id: 'BRG-05', sku: '8991906101218', nama: 'Kopi Sachet Renteng 10x25g', kategori: 'Minuman', satuan: 'renteng', stok: 32, stok_min: 10, lokasi_rak: 'B-04', harga_beli: 14000, harga_jual: 17000, foto_url: '' },
        { id: 'BRG-06', sku: '8992696401122', nama: 'Air Mineral Botol 600ml (Dus)', kategori: 'Minuman', satuan: 'dus', stok: 0, stok_min: 5, lokasi_rak: 'C-01', harga_beli: 42000, harga_jual: 50000, foto_url: '' },
        { id: 'BRG-07', sku: '8997005200881', nama: 'Sabun Cuci Piring Refill 650ml', kategori: 'Kebutuhan Rumah', satuan: 'pcs', stok: 14, stok_min: 6, lokasi_rak: 'D-02', harga_beli: 11500, harga_jual: 14500, foto_url: '' },
        { id: 'BRG-08', sku: '8993175500319', nama: 'Tepung Terigu Serbaguna 1kg', kategori: 'Sembako', satuan: 'pcs', stok: 6, stok_min: 6, lokasi_rak: 'A-04', harga_beli: 10500, harga_jual: 13000, foto_url: '' }
      ],
      mutasi: [
        { id: 'MTS-01', tanggal: d0, waktu: '08:30', barang_id: 'BRG-02', sku: '8992761134021', nama_barang: 'Minyak Goreng Pouch 2L', jenis: 'Keluar', qty: 6, stok_sebelum: 11, stok_sesudah: 5, keterangan: 'Pindah ke rak etalase depan' },
        { id: 'MTS-02', tanggal: d1, waktu: '14:15', barang_id: 'BRG-01', sku: '8991001100012', nama_barang: 'Beras Premium Pandan 5kg', jenis: 'Masuk', qty: 10, stok_sebelum: 8, stok_sesudah: 18, keterangan: 'Kiriman supplier Agen Makmur' },
        { id: 'MTS-03', tanggal: d2, waktu: '16:00', barang_id: 'BRG-06', sku: '8992696401122', nama_barang: 'Air Mineral Botol 600ml (Dus)', jenis: 'Keluar', qty: 5, stok_sebelum: 5, stok_sesudah: 0, keterangan: 'Pesanan rapat RT 04' },
        { id: 'MTS-04', tanggal: d5, waktu: '19:00', barang_id: 'BRG-03', sku: '8996001301015', nama_barang: 'Gula Pasir Kristal 1kg', jenis: 'Opname', qty: -1, stok_sebelum: 25, stok_sesudah: 24, keterangan: '1 kemasan sobek saat cek fisik' }
      ],
      hutang: [
        { id: 'HTG-01', jenis: 'Piutang', pihak: 'Ibu Rina (Warung Sebelah)', nominal: 385000, keterangan: 'Kasbon 3 dus mie & gula 2kg', tanggal_transaksi: d5, jatuh_tempo: dueOver, status: 'Belum Lunas', tanggal_lunas: '', dompet_lunas: '', transaksi_id: '' },
        { id: 'HTG-02', jenis: 'Piutang', pihak: 'Pak Hendra (Kantin Sekolah)', nominal: 640000, keterangan: 'Pengambilan snack mingguan', tanggal_transaksi: d2, jatuh_tempo: dueSoon, status: 'Belum Lunas', tanggal_lunas: '', dompet_lunas: '', transaksi_id: '' },
        { id: 'HTG-03', jenis: 'Piutang', pihak: 'Mas Dimas', nominal: 150000, keterangan: 'Beras 2 sak', tanggal_transaksi: d8, jatuh_tempo: d3, status: 'Lunas', tanggal_lunas: d3, dompet_lunas: 'QRIS', transaksi_id: '' },
        { id: 'HTG-04', jenis: 'Hutang', pihak: 'PT Sumber Pangan Jaya', nominal: 2450000, keterangan: 'Faktur PO minyak & tepung tempo 14 hari', tanggal_transaksi: d3, jatuh_tempo: dueLater, status: 'Belum Lunas', tanggal_lunas: '', dompet_lunas: '', transaksi_id: '' },
        { id: 'HTG-05', jenis: 'Hutang', pihak: 'Distributor Air Sehat', nominal: 420000, keterangan: 'Tagihan 10 dus air mineral', tanggal_transaksi: d8, jatuh_tempo: dueOver, status: 'Jatuh Tempo', tanggal_lunas: '', dompet_lunas: '', transaksi_id: '' }
      ],
      template: null,
      closingLogs: [
        { id: 'CLS-01', tanggal: d1, waktu: '21:10', saldo_sistem: 1065000, uang_fisik: 1065000, selisih: 0, catatan: 'Sesuai sistem, laci dikunci', oleh: 'Admin' }
      ]
    };
  }

  // ==========================================================================
  // STORAGE & BACKEND API
  // ==========================================================================
  function loadLocalState() {
    try {
      const savedSet = JSON.parse(localStorage.getItem(STORAGE_KEYS.SETTINGS) || 'null');
      if (savedSet) state.settings = { ...state.settings, ...savedSet };
    } catch (_) {}

    try {
      const savedRole = localStorage.getItem(STORAGE_KEYS.ROLE);
      if (savedRole === 'admin' || savedRole === 'owner') state.role = savedRole;
    } catch (_) {}

    try {
      const savedDb = JSON.parse(localStorage.getItem(STORAGE_KEYS.DEMO_DB) || 'null');
      if (savedDb && Array.isArray(savedDb.transaksi) && Array.isArray(savedDb.gudang)) {
        state.db = { ...createDemoData(), ...savedDb };
      } else {
        state.db = createDemoData();
        saveDemoDb();
      }
    } catch (_) {
      state.db = createDemoData();
      saveDemoDb();
    }
  }

  function saveSettingsLocal() {
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(state.settings));
  }

  function saveDemoDb() {
    if (!isOnlineMode()) {
      try {
        localStorage.setItem(STORAGE_KEYS.DEMO_DB, JSON.stringify(state.db));
      } catch (err) {
        showToast('Penyimpanan lokal penuh. Hapus beberapa lampiran foto demo.', 'error');
      }
    }
  }

  async function apiGet(action, extraParams = {}) {
    const url = new URL(state.settings.webAppUrl.trim());
    url.searchParams.set('action', action);
    url.searchParams.set('_ts', String(Date.now())); // cache-buster tanpa header CORS ekstra
    if (state.settings.apiToken) url.searchParams.set('token', state.settings.apiToken);
    Object.entries(extraParams).forEach(([k, v]) => url.searchParams.set(k, v));

    const res = await fetch(url.toString(), { method: 'GET', redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || 'Respons server gagal');
    return json.data !== undefined ? json.data : json;
  }

  async function apiPost(action, data = {}) {
    const res = await fetch(state.settings.webAppUrl.trim(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // CORS simple request
      body: JSON.stringify({
        action,
        token: state.settings.apiToken || '',
        data
      })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || 'Respons server gagal');
    return json.data !== undefined ? json.data : json;
  }

  async function syncFromBackend(silent = false) {
    if (!isOnlineMode()) {
      renderAll();
      if (!silent) showToast('Mode Demo aktif — data tersimpan lokal.', 'info');
      return;
    }
    setSyncIndicator(true);
    const homeList = $('#homeRecentList');
    const fullList = $('#txFullList');
    if (homeList && !state.db.transaksi.length) homeList.innerHTML = renderSkeletonRows(4);
    if (fullList && !state.db.transaksi.length) fullList.innerHTML = renderSkeletonRows(5);

    try {
      const data = await apiGet('getAll');
      state.db.transaksi = Array.isArray(data.transaksi) ? data.transaksi : [];
      state.db.dompet = Array.isArray(data.dompet) && data.dompet.length ? data.dompet : createDemoData().dompet;
      state.db.gudang = Array.isArray(data.gudang) ? data.gudang : [];
      state.db.mutasi = Array.isArray(data.mutasi) ? data.mutasi : [];
      state.db.hutang = Array.isArray(data.hutang) ? data.hutang : [];
      state.db.template = data.template || null;
      if (data.pengaturan) {
        if (data.pengaturan.store_name) state.settings.storeName = data.pengaturan.store_name;
        if (data.pengaturan.closing_logs) {
          try { state.db.closingLogs = JSON.parse(data.pengaturan.closing_logs); } catch (_) {}
        }
      }
      renderAll();
      if (!silent) showToast('Data tersinkron dari Google Sheets.', 'success');
    } catch (err) {
      showToast(`Gagal sinkronisasi: ${err.message}`, 'error');
      renderAll();
    } finally {
      setSyncIndicator(false);
    }
  }

  // ==========================================================================
  // IMAGE COMPRESSION (CANVAS -> BASE64)
  // ==========================================================================
  function compressImage(file, maxSide = 1024, quality = 0.72) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith('image/')) {
        reject(new Error('File bukan gambar valid.'));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Gagal membaca file foto.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Gagal memuat gambar.'));
        img.onload = () => {
          let { width, height } = img;
          if (width > maxSide || height > maxSide) {
            if (width >= height) {
              height = Math.round((height * maxSide) / width);
              width = maxSide;
            } else {
              width = Math.round((width * maxSide) / height);
              height = maxSide;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          const mime = 'image/jpeg';
          const dataUrl = canvas.toDataURL(mime, quality);
          const kb = Math.round((dataUrl.length * 0.75) / 1024);
          resolve({
            base64: dataUrl,
            mime,
            name: file.name || `foto_${Date.now()}.jpg`,
            sizeLabel: `${width}×${height}px • ~${kb} KB`
          });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // ==========================================================================
  // OCR NOTA (Tesseract.js)
  // ==========================================================================
  function extractNominalFromOcrText(text) {
    const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const parseCandidates = (str) => {
      const matches = str.match(/(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{4,9})/gi) || [];
      return matches
        .map((m) => Number(m.replace(/[^\d]/g, '')))
        .filter((n) => n >= 1000 && n <= 500000000);
    };

    const priorityRegex = /(grand\s*total|total\s*bayar|total\s*harga|jumlah|total|tagihan|bayar|tunai|subtotal)/i;
    const priorityNums = [];
    lines.forEach((line) => {
      if (priorityRegex.test(line)) {
        priorityNums.push(...parseCandidates(line));
      }
    });
    if (priorityNums.length) return Math.max(...priorityNums);

    const allNums = parseCandidates(text);
    return allNums.length ? Math.max(...allNums) : 0;
  }

  async function runOcrOnTxPhoto() {
    if (!state.txPhoto || !state.txPhoto.base64) {
      showToast('Pilih atau ambil foto nota terlebih dahulu.', 'error');
      return;
    }
    if (!window.Tesseract) {
      showToast('Library OCR (Tesseract.js) belum termuat. Periksa koneksi internet.', 'error');
      return;
    }

    const statusBox = $('#txOcrStatus');
    const fill = $('#txOcrFill');
    const textEl = $('#txOcrText');
    const btn = $('#btnScanOcr');

    statusBox.hidden = false;
    fill.style.width = '5%';
    textEl.textContent = 'Menyiapkan pemindaian OCR...';
    btn.disabled = true;

    try {
      const result = await window.Tesseract.recognize(state.txPhoto.base64, 'ind+eng', {
        logger: (m) => {
          if (m.status === 'recognizing text') {
            const pct = Math.max(10, Math.round((m.progress || 0) * 100));
            fill.style.width = `${pct}%`;
            textEl.textContent = `Membaca teks nota... ${pct}%`;
          } else {
            textEl.textContent = 'Memuat model OCR...';
          }
        }
      });

      const nominal = extractNominalFromOcrText(result.data && result.data.text);
      fill.style.width = '100%';
      if (nominal > 0) {
        $('#txNominal').value = formatNumberInput(nominal);
        textEl.textContent = `Terdeteksi nominal ${formatRupiah(nominal)}. Silakan periksa sebelum simpan.`;
        showToast(`OCR mendeteksi ${formatRupiah(nominal)}`, 'success');
      } else {
        textEl.textContent = 'Nominal tidak terbaca jelas. Silakan isi manual.';
        showToast('Tidak menemukan angka total di nota. Isi manual ya.', 'info');
      }
    } catch (err) {
      textEl.textContent = `OCR gagal: ${err.message || 'coba lagi nanti'}`;
      showToast('Gagal memindai nota OCR.', 'error');
    } finally {
      btn.disabled = false;
    }
  }

  // ==========================================================================
  // BARCODE SCANNER (html5-qrcode)
  // ==========================================================================
  async function openBarcodeScanner(target) {
    state.qrTarget = target;
    openModal('modalScanner');
    const status = $('#scannerStatus');
    status.textContent = 'Menyalakan kamera...';

    if (!window.Html5Qrcode) {
      status.textContent = 'Library html5-qrcode belum termuat. Ketik SKU manual atau cek koneksi internet.';
      return;
    }

    try {
      if (state.qrScanner) {
        await stopBarcodeScanner();
      }
      state.qrScanner = new window.Html5Qrcode('qrReaderBox');
      await state.qrScanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 230, height: 150 } },
        (decodedText) => {
          const code = String(decodedText || '').trim();
          stopBarcodeScanner();
          closeModal('modalScanner');
          if (state.qrTarget === 'barang') {
            $('#brgSku').value = code;
            showToast(`SKU terbaca: ${code}`, 'success');
          } else {
            $('#gdSearchInput').value = code;
            renderGudang();
            showToast(`Mencari barcode: ${code}`, 'success');
          }
        },
        () => {}
      );
      status.textContent = 'Arahkan kamera ke barcode atau QR barang.';
    } catch (err) {
      status.textContent = `Kamera tidak dapat diakses (${err.message || 'izin ditolak'}). Pastikan HTTPS / localhost & izinkan kamera.`;
    }
  }

  async function stopBarcodeScanner() {
    if (!state.qrScanner) return;
    try {
      if (state.qrScanner.isScanning) {
        await state.qrScanner.stop();
      }
      await state.qrScanner.clear();
    } catch (_) {}
    state.qrScanner = null;
  }

  // ==========================================================================
  // NAVIGATION & ROLE
  // ==========================================================================
  function switchTab(tabName) {
    state.activeTab = tabName;
    $$('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
    $$('[data-tab]').forEach((btn) => {
      const isActive = btn.dataset.tab === tabName;
      btn.classList.toggle('active', isActive);
      if (isActive) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    window.scrollTo({ top: 0, behavior: 'auto' });

    if (tabName === 'rekap') {
      // Beri 1 frame agar canvas memiliki ukuran valid sebelum Chart.js render
      requestAnimationFrame(() => renderRekap());
    }
    if (tabName === 'gudang') renderGudang();
    if (tabName === 'hutang') renderHutang();
    if (tabName === 'transaksi') renderTransaksi();
    if (tabName === 'home') renderHome();
  }

  function setTxSub(sub) {
    state.txSub = sub;
    $$('[data-tx-sub]').forEach((b) => {
      const active = b.dataset.txSub === sub;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    const isHistory = sub === 'Riwayat';
    $('#txFormWrap').hidden = isHistory;
    $('#txHistoryWrap').hidden = !isHistory;

    if (!isHistory) {
      const banner = $('#txTypeBanner');
      banner.className = `form-type-banner ${sub === 'Pemasukan' ? 'income' : 'expense'}`;
      $('#txTypeBannerTitle').textContent = sub === 'Pemasukan' ? 'Catat Pemasukan Kas' : 'Catat Pengeluaran Kas';
      populateTxCategoryOptions(sub);
    } else {
      renderTxHistory();
    }
  }

  function setGdSub(sub) {
    state.gdSub = sub;
    $$('[data-gd-sub]').forEach((b) => {
      const active = b.dataset.gdSub === sub;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    $('#gdStokWrap').hidden = sub !== 'stok';
    $('#gdMutasiWrap').hidden = sub !== 'mutasi';
    $('#gdOpnameWrap').hidden = sub !== 'opname';
    renderGudang();
  }

  function setHtSub(sub) {
    state.htSub = sub;
    $$('[data-ht-sub]').forEach((b) => {
      const active = b.dataset.htSub === sub;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    renderHutang();
  }

  function setRole(role) {
    state.role = role;
    localStorage.setItem(STORAGE_KEYS.ROLE, role);
    renderRoleIndicators();
    renderAll();
  }

  function requestOwnerPin(callback) {
    if (isOwner()) {
      callback();
      return;
    }
    state.pendingPinAction = callback;
    $('#pinInput').value = '';
    $('#pinError').hidden = true;
    openModal('modalPin');
    setTimeout(() => $('#pinInput').focus(), 100);
  }

  // ==========================================================================
  // RENDERING
  // ==========================================================================
  function renderHeader() {
    $('#storeNameLabel').textContent = state.settings.storeName || 'KasToko';
    const hour = new Date().getHours();
    const greet = hour < 11 ? 'Selamat pagi,' : (hour < 15 ? 'Selamat siang,' : (hour < 19 ? 'Selamat sore,' : 'Selamat malam,'));
    const greetEl = $('#greetingSmallLabel');
    if (greetEl) greetEl.textContent = greet;
    const online = isOnlineMode();
    const badge = $('#connectionBadge');
    badge.className = `icon-circle conn-circle ${online ? 'online' : 'demo'}`;
    badge.title = online ? 'Terhubung ke Google Apps Script' : 'Mode Demo (localStorage)';
    $('#connectionText').textContent = online ? 'Terhubung' : 'Mode Demo';
    $('#settingsConnIndicator').innerHTML = online
      ? 'Status: <strong style="color:#1B6B4E;">Terhubung ke Google Apps Script</strong>'
      : 'Status: <strong style="color:#8F621A;">Mode Demo (localStorage)</strong>';
  }

  function renderRoleIndicators() {
    const owner = isOwner();
    const badge = $('#roleBadgeBtn');
    badge.className = `icon-circle role-dot-btn ${owner ? 'owner' : 'admin'}`;
    badge.title = owner ? 'Mode Owner (klik untuk ke Admin)' : 'Mode Admin (klik untuk buka Owner)';
    $('#roleBadgeText').textContent = owner ? 'Owner' : 'Admin';
    const pill = $('#homeRolePill');
    if (pill) pill.textContent = owner ? 'Owner' : 'Admin';
    $('#greetingTitle').textContent = owner ? 'Total Saldo Bersih' : 'Saldo Kas Toko';
    $$('.owner-only').forEach((el) => { el.hidden = !owner; });
    $('#changePinWrap').hidden = !owner;
  }

  function renderAll() {
    renderHeader();
    renderRoleIndicators();
    renderHome();
    renderTransaksi();
    renderGudang();
    renderHutang();
    if (state.activeTab === 'rekap') renderRekap();
  }

  function renderHome() {
    $('#todayDateLabel').textContent = formatLongDateToday();

    const balances = computeWalletBalances();
    const wallets = [
      {
        cls: 'hero',
        name: 'Total Saldo Bersih',
        amount: balances.Total,
        meta: 'Akumulasi semua dompet',
        badge: 'Rp'
      },
      {
        cls: '',
        name: 'Laci Cash',
        amount: balances.Cash,
        meta: 'Uang tunai kasir',
        icon: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>'
      },
      {
        cls: 'bank',
        name: 'Rekening Bank',
        amount: balances.Bank,
        meta: 'Saldo transfer toko',
        icon: '<path d="M3 10h18M5 10v8M9 10v8M15 10v8M19 10v8M2 20h20M12 3l10 5H2l10-5z"/>'
      },
      {
        cls: 'qris',
        name: 'QRIS / E-Wallet',
        amount: balances.QRIS,
        meta: 'QRIS, DANA, OVO, GoPay',
        icon: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM19 14h2v2h-2zM14 19h2v2h-2zM19 19h2v2h-2z"/>'
      }
    ];

    $('#walletCardsRow').innerHTML = wallets.map((w) => `
      <div class="wallet-card ${w.cls}">
        <div class="wallet-top">
          <span class="wallet-name">${esc(w.name)}</span>
          <span class="wallet-icon" aria-hidden="true">
            ${w.badge ? w.badge : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${w.icon}</svg>`}
          </span>
        </div>
        <div class="wallet-amount tabular">${formatRupiah(w.amount)}</div>
        <div class="wallet-meta">${esc(w.meta)}</div>
      </div>
    `).join('');

    const curMonth = currentMonthStr();
    const curToday = todayStr();
    const txScope = isOwner()
      ? state.db.transaksi.filter((t) => String(t.tanggal).startsWith(curMonth))
      : state.db.transaksi.filter((t) => t.tanggal === curToday);

    const pemasukan = txScope.filter((t) => t.tipe === 'Pemasukan').reduce((s, t) => s + Number(t.nominal || 0), 0);
    const pengeluaran = txScope.filter((t) => t.tipe === 'Pengeluaran').reduce((s, t) => s + Number(t.nominal || 0), 0);
    const profit = pemasukan - pengeluaran;

    const heroTotalEl = $('#heroTotalSaldo');
    if (heroTotalEl) heroTotalEl.textContent = formatRupiah(balances.Total);

    // Circular ring progress (surplus ratio of income)
    const ratio = pemasukan > 0 ? Math.max(0, Math.min(100, Math.round(((pemasukan - pengeluaran) / pemasukan) * 100))) : 0;
    const ringEl = $('#heroRingCircle');
    if (ringEl) {
      const circ = 182.21;
      ringEl.style.strokeDashoffset = String(circ - (circ * ratio) / 100);
    }
    const ringPct = $('#heroRingPct');
    if (ringPct) ringPct.textContent = `${ratio}%`;

    $('#homeIncomeLabel').textContent = isOwner() ? 'Masuk' : 'Masuk hari ini';
    $('#homeExpenseLabel').textContent = isOwner() ? 'Keluar' : 'Keluar hari ini';
    $('#homeIncomeVal').textContent = formatRupiah(pemasukan);
    $('#homeExpenseVal').textContent = formatRupiah(pengeluaran);
    $('#homeProfitVal').textContent = formatRupiah(profit);

    const lowCount = state.db.gudang.filter((b) => Number(b.stok) <= Number(b.stok_min)).length;
    $('#homeLowStockVal').textContent = `${lowCount} SKU`;
    $('#homeStockAlertCard').hidden = lowCount === 0;

    // Maksimal 5 riwayat transaksi terakhir
    const sorted = [...state.db.transaksi].sort((a, b) =>
      `${b.tanggal} ${b.waktu || ''}`.localeCompare(`${a.tanggal} ${a.waktu || ''}`)
    ).slice(0, 5);
    $('#homeRecentList').innerHTML = renderTxListHtml(sorted, false);
  }

  function renderWeekStrip() {
    const row = $('#weekDaysRow');
    if (!row) return;
    const now = new Date();
    const dayLabels = ['M', 'S', 'S', 'R', 'K', 'J', 'S'];
    const start = new Date(now);
    start.setDate(now.getDate() - 3);
    const todayIso = todayStr();
    const txDays = new Set(state.db.transaksi.map((t) => t.tanggal));

    $('#weekMonthLabel').textContent = `${MONTH_NAMES[now.getMonth()]} ${now.getFullYear()}`;
    const todayCount = state.db.transaksi.filter((t) => t.tanggal === todayIso).length;
    $('#weekDaySummary').textContent = todayCount > 0 ? `${todayCount} trx hari ini` : 'Hari ini';

    let html = '';
    for (let i = 0; i < 7; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const isToday = iso === todayIso;
      const hasTx = txDays.has(iso);
      html += `
        <div class="day-pill ${isToday ? 'today' : ''} ${hasTx ? 'has-tx' : ''}">
          <span>${dayLabels[d.getDay()]}</span>
          <strong>${String(d.getDate()).padStart(2, '0')}</strong>
          <span class="day-dot" aria-hidden="true"></span>
        </div>
      `;
    }
    row.innerHTML = html;
  }

  function renderTxListHtml(items, showActions = true) {
    if (!items.length) {
      return '<div class="empty-state"><strong>Belum ada transaksi</strong>Catat pemasukan atau pengeluaran pertama Anda.</div>';
    }
    const canDelete = isOwner();
    return items.map((t) => {
      const isIn = t.tipe === 'Pemasukan';
      const iconSvg = isIn
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg>';
      const hasPhoto = Boolean(t.foto_url);
      return `
        <div class="tx-item">
          <div class="tx-badge-icon ${isIn ? 'income' : 'expense'}">${iconSvg}</div>
          <div class="tx-main">
            <div class="tx-title">${esc(t.keterangan || t.kategori)}</div>
            <div class="tx-meta">
              <span>${formatDateId(t.tanggal).replace(/ \d{4}$/, '')}${t.waktu ? `, ${esc(t.waktu)}` : ''}</span>
              <span class="tx-tag-inline">· ${esc(t.dompet || 'Cash')}</span>
              ${t.metode && t.metode !== t.dompet ? `<span>· ${esc(showActions ? t.metode : t.metode.replace('Bukti TF', 'TF').replace('Nota Harian', 'Nota'))}</span>` : ''}
              ${hasPhoto ? `<button type="button" class="tiny-btn" data-view-photo="${esc(t.foto_url)}" data-photo-title="${esc(t.kategori)}">Foto</button>` : ''}
            </div>
          </div>
          <div class="tx-right">
            <div class="tx-amount tabular ${isIn ? 'income' : 'expense'}">${isIn ? '+' : '−'}${formatRupiah(t.nominal)}</div>
            ${showActions ? `
              <div class="tx-actions">
                <button type="button" class="tiny-btn" data-edit-tx="${esc(t.id)}">Edit</button>
                ${canDelete ? `<button type="button" class="tiny-btn danger" data-del-tx="${esc(t.id)}">Hapus</button>` : ''}
              </div>
            ` : ''}
          </div>
        </div>
      `;
    }).join('');
  }

  function populateTxCategoryOptions(tipe) {
    const cats = getActiveCategories(tipe);
    const select = $('#txKategori');
    const prev = select.value;
    select.innerHTML = cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    if (cats.includes(prev)) select.value = prev;
    $('#txTemplateChip').textContent = state.db.template
      ? `Template: ${state.db.template.nama_template}`
      : 'Kategori Default';
  }

  function updateTxDateTimeSummary() {
    const summaryEl = $('#txDateTimeSummary');
    if (!summaryEl) return;
    const tgl = $('#txTanggal').value || todayStr();
    const wkt = $('#txWaktu').value || nowTimeStr();
    summaryEl.textContent = `${tgl === todayStr() ? 'Hari ini' : formatDateId(tgl)}, ${wkt}`;
  }

  function syncMetodeForDompet(dompet) {
    const suggested = dompet === 'Cash' ? 'Cash' : 'Bukti TF';
    state.txMetode = suggested;
    $$('#txMetodePills [data-metode]').forEach((x) => {
      x.classList.toggle('active', x.dataset.metode === suggested);
    });
  }

  function renderTransaksi() {
    if (!$('#txTanggal').value) $('#txTanggal').value = todayStr();
    if (!$('#txWaktu').value) $('#txWaktu').value = nowTimeStr();
    updateTxDateTimeSummary();
    if (!$('#txFilterMonth').value) $('#txFilterMonth').value = currentMonthStr();
    if (state.txSub !== 'Riwayat') {
      populateTxCategoryOptions(state.txSub);
    } else {
      renderTxHistory();
    }
  }

  function renderTxHistory() {
    const q = ($('#txSearchInput').value || '').trim().toLowerCase();
    const month = $('#txFilterMonth').value || '';
    const tipe = $('#txFilterTipe').value || 'ALL';
    const dompet = $('#txFilterDompet').value || 'ALL';

    const filtered = state.db.transaksi.filter((t) => {
      if (month && !String(t.tanggal).startsWith(month)) return false;
      if (tipe !== 'ALL' && t.tipe !== tipe) return false;
      if (dompet !== 'ALL' && t.dompet !== dompet) return false;
      if (q) {
        const hay = `${t.keterangan} ${t.kategori} ${t.dompet} ${t.metode} ${t.tanggal}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => `${b.tanggal} ${b.waktu || ''}`.localeCompare(`${a.tanggal} ${a.waktu || ''}`));

    const sumIn = filtered.filter((t) => t.tipe === 'Pemasukan').reduce((s, t) => s + Number(t.nominal || 0), 0);
    const sumOut = filtered.filter((t) => t.tipe === 'Pengeluaran').reduce((s, t) => s + Number(t.nominal || 0), 0);

    $('#txHistorySummary').innerHTML = `
      <span style="color:var(--income);">Masuk: ${formatRupiah(sumIn)}</span>
      <span style="color:var(--expense);">Keluar: ${formatRupiah(sumOut)}</span>
      <span>${filtered.length} trx</span>
    `;
    $('#txFullList').innerHTML = renderTxListHtml(filtered, true);
  }

  function renderGudang() {
    // KPI Ringkasan
    const items = state.db.gudang;
    const totalSku = items.length;
    const totalNilai = items.reduce((s, b) => s + (Number(b.stok) * Number(b.harga_beli || 0)), 0);
    const totalUnit = items.reduce((s, b) => s + Number(b.stok || 0), 0);
    const lowCount = items.filter((b) => Number(b.stok) <= Number(b.stok_min)).length;

    $('#gdTotalSku').textContent = `${totalSku}`;
    if (isOwner()) {
      $('#gdNilaiLabel').textContent = 'Nilai Stok';
      $('#gdTotalNilai').textContent = formatRupiah(totalNilai);
    } else {
      $('#gdNilaiLabel').textContent = 'Total Unit';
      $('#gdTotalNilai').textContent = `${totalUnit.toLocaleString('id-ID')} unit`;
    }
    $('#gdLowCount').textContent = `${lowCount}`;

    // Populate filter kategori
    const cats = [...new Set(items.map((b) => b.kategori).filter(Boolean))].sort();
    const catSelect = $('#gdFilterKategori');
    const prevCat = catSelect.value || 'ALL';
    catSelect.innerHTML = `<option value="ALL">Semua Kategori</option>` +
      cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    catSelect.value = cats.includes(prevCat) ? prevCat : 'ALL';

    $('#btnToggleLowOnly').classList.toggle('active', state.lowOnly);
    $('#btnToggleLowOnly').textContent = state.lowOnly ? 'Menipis Saja ✓' : 'Menipis Saja';

    if (state.gdSub === 'stok') renderGudangStok();
    else if (state.gdSub === 'mutasi') renderGudangMutasi();
    else if (state.gdSub === 'opname') renderGudangOpname();
  }

  function renderGudangStok() {
    const q = ($('#gdSearchInput').value || '').trim().toLowerCase();
    const cat = $('#gdFilterKategori').value || 'ALL';

    const filtered = state.db.gudang.filter((b) => {
      if (cat !== 'ALL' && b.kategori !== cat) return false;
      if (state.lowOnly && Number(b.stok) > Number(b.stok_min)) return false;
      if (q) {
        const hay = `${b.nama} ${b.sku} ${b.kategori} ${b.lokasi_rak}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => Number(a.stok) - Number(b.stok));

    const container = $('#gdItemList');
    if (!filtered.length) {
      container.innerHTML = '<div class="card empty-state"><strong>Barang tidak ditemukan</strong>Ubah filter pencarian atau tambahkan barang baru.</div>';
      return;
    }

    container.innerHTML = filtered.map((b) => {
      const stok = Number(b.stok) || 0;
      const min = Number(b.stok_min) || 0;
      const isEmpty = stok <= 0;
      const isLow = stok > 0 && stok <= min;
      const statusChip = isEmpty
        ? '<span class="chip chip-expense">Stok Habis</span>'
        : (isLow ? '<span class="chip chip-amber">Stok Menipis</span>' : '<span class="chip chip-income">Aman</span>');
      const thumb = b.foto_url
        ? `<img src="${esc(b.foto_url)}" alt="${esc(b.nama)}">`
        : esc((b.nama || 'B').slice(0, 2).toUpperCase());

      return `
        <article class="item-card ${isEmpty ? 'empty' : (isLow ? 'low' : '')}">
          <div class="item-thumb" ${b.foto_url ? `data-view-photo="${esc(b.foto_url)}" data-photo-title="${esc(b.nama)}"` : ''}>
            ${thumb}
          </div>
          <div class="item-body">
            <div class="item-top">
              <div class="item-name">${esc(b.nama)}</div>
              <div class="item-sub">Rak ${esc(b.lokasi_rak || '-')} · ${esc(b.sku || '-')}</div>
            </div>
            <div class="item-tags">
              <span class="chip chip-emerald">${stok} ${esc(b.satuan || 'pcs')}</span>
              ${statusChip}
            </div>
            <div class="item-prices">
              <div class="item-price-col">
                <strong class="tabular">${formatRupiah(b.harga_jual)}</strong>
                <span style="color:var(--text-muted);font-size:0.65rem;">
                  ${isOwner() ? `Beli ${formatRupiah(b.harga_beli)}` : `Min ${min} ${esc(b.satuan || 'pcs')}`}
                </span>
              </div>
              <button type="button" class="tiny-btn" data-edit-brg="${esc(b.id)}">Edit</button>
            </div>
          </div>
        </article>
      `;
    }).join('');
  }

  function renderGudangMutasi() {
    const jenisFilter = $('#mutasiFilterJenis').value || 'ALL';
    const items = state.db.mutasi
      .filter((m) => jenisFilter === 'ALL' || m.jenis === jenisFilter)
      .sort((a, b) => `${b.tanggal} ${b.waktu || ''}`.localeCompare(`${a.tanggal} ${a.waktu || ''}`));

    const container = $('#gdMutasiList');
    if (!items.length) {
      container.innerHTML = '<div class="empty-state"><strong>Belum ada riwayat mutasi</strong>Catat barang masuk atau keluar dari tombol di atas.</div>';
      return;
    }

    container.innerHTML = items.map((m) => {
      const cls = m.jenis === 'Masuk' ? 'income' : (m.jenis === 'Keluar' ? 'expense' : 'opname');
      const qtyNum = Number(m.qty) || 0;
      const qtyLabel = m.jenis === 'Masuk'
        ? `+${Math.abs(qtyNum)}`
        : (m.jenis === 'Keluar' ? `−${Math.abs(qtyNum)}` : `${qtyNum > 0 ? '+' : ''}${qtyNum}`);
      return `
        <div class="tx-item">
          <div class="tx-badge-icon ${cls}">
            <span style="font-size:0.74rem;font-weight:800;">${m.jenis === 'Masuk' ? 'IN' : (m.jenis === 'Keluar' ? 'OUT' : 'OPN')}</span>
          </div>
          <div class="tx-main">
            <div class="tx-title">${esc(m.nama_barang)}</div>
            <div class="tx-meta">
              <span>${formatDateId(m.tanggal)} ${esc(m.waktu || '')}</span>
              <span class="chip">${m.stok_sebelum} → ${m.stok_sesudah}</span>
            </div>
            <div class="tx-meta">${esc(m.keterangan || '-')}</div>
          </div>
          <div class="tx-right">
            <div class="tx-amount tabular ${cls === 'opname' ? '' : cls}">${qtyLabel}</div>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderGudangOpname() {
    const q = ($('#opnameSearchInput').value || '').trim().toLowerCase();
    const list = state.db.gudang.filter((b) => {
      if (!q) return true;
      return `${b.nama} ${b.sku} ${b.lokasi_rak}`.toLowerCase().includes(q);
    });

    let diffCount = 0;
    const rowsHtml = list.map((b) => {
      const sys = Number(b.stok) || 0;
      const draftVal = state.opnameDraft[b.id] !== undefined ? Number(state.opnameDraft[b.id]) : sys;
      const diff = draftVal - sys;
      if (diff !== 0) diffCount++;
      const diffCls = diff > 0 ? 'plus' : (diff < 0 ? 'minus' : 'zero');
      const diffTxt = diff === 0 ? '±0' : (diff > 0 ? `+${diff}` : `${diff}`);

      return `
        <div class="opname-row ${diff !== 0 ? 'changed' : ''}" data-opname-row="${esc(b.id)}">
          <div class="opname-info">
            <strong>${esc(b.nama)}</strong>
            <span>Rak ${esc(b.lokasi_rak || '-')} • Sistem: <b>${sys}</b> ${esc(b.satuan || 'pcs')}</span>
          </div>
          <div class="opname-ctrl">
            <input type="number" min="0" inputmode="numeric" class="opname-input" data-opname-id="${esc(b.id)}" value="${draftVal}" aria-label="Stok fisik ${esc(b.nama)}">
            <span class="opname-diff tabular ${diffCls}" id="opDiff-${esc(b.id)}">${diffTxt}</span>
          </div>
        </div>
      `;
    }).join('');

    $('#opnameList').innerHTML = rowsHtml || '<div class="empty-state">Tidak ada barang untuk di-opname.</div>';
    $('#opnameDiffBadge').textContent = `${diffCount} selisih`;
  }

  function renderHutang() {
    const isPiutang = state.htSub === 'Piutang';
    const filterStatus = $('#htFilterStatus').value || 'ALL';

    $('#htListTitle').textContent = isPiutang ? 'Daftar Piutang Pelanggan (Kasbon)' : 'Daftar Hutang Supplier';
    $('#htTotalLabel').textContent = isPiutang ? 'Piutang Belum Lunas' : 'Hutang Belum Lunas';

    const byJenis = state.db.hutang.filter((h) => h.jenis === state.htSub);
    const unpaidItems = byJenis.filter((h) => effectiveHutangStatus(h) !== 'Lunas');
    const overdueItems = byJenis.filter((h) => effectiveHutangStatus(h) === 'Jatuh Tempo');
    const totalUnpaid = unpaidItems.reduce((s, h) => s + Number(h.nominal || 0), 0);

    $('#htTotalUnpaid').textContent = formatRupiah(totalUnpaid);
    $('#htOverdueCount').textContent = `${overdueItems.length} catatan`;

    const shown = byJenis.filter((h) => {
      const st = effectiveHutangStatus(h);
      if (filterStatus === 'UNPAID') return st !== 'Lunas';
      if (filterStatus === 'ALL') return true;
      return st === filterStatus;
    }).sort((a, b) => {
      const aPaid = effectiveHutangStatus(a) === 'Lunas' ? 1 : 0;
      const bPaid = effectiveHutangStatus(b) === 'Lunas' ? 1 : 0;
      if (aPaid !== bPaid) return aPaid - bPaid;
      return String(a.jatuh_tempo || '').localeCompare(String(b.jatuh_tempo || ''));
    });

    const container = $('#htList');
    if (!shown.length) {
      container.innerHTML = `<div class="empty-state"><strong>Belum ada catatan ${isPiutang ? 'piutang' : 'hutang'}</strong>Tekan tombol <b>+ Catat</b> di kanan atas untuk menambahkan.</div>`;
      return;
    }

    container.innerHTML = shown.map((h) => {
      const st = effectiveHutangStatus(h);
      const isPaid = st === 'Lunas';
      const isOverdue = st === 'Jatuh Tempo';
      const badgeCls = isPaid ? 'chip-income' : (isOverdue ? 'chip-expense' : 'chip-amber');

      return `
        <div class="hutang-card ${isOverdue ? 'overdue' : (isPaid ? 'paid' : '')}">
          <div class="hutang-top">
            <div class="hutang-info">
              <div class="hutang-name">${esc(h.pihak)}</div>
              <div class="hutang-desc">${esc(h.keterangan || '-')}</div>
            </div>
            <div class="hutang-amount tabular">${formatRupiah(h.nominal)}</div>
          </div>
          <div class="hutang-bottom">
            <div class="hutang-due">
              <span class="chip ${badgeCls}">${esc(st)}</span>
              <span>JT: ${formatDateId(h.jatuh_tempo)}</span>
              ${isPaid && h.dompet_lunas ? `<span>• via ${esc(h.dompet_lunas)}</span>` : ''}
            </div>
            <div class="hutang-btns">
              <button type="button" class="tiny-btn" data-edit-ht="${esc(h.id)}">Edit</button>
              ${!isPaid ? `<button type="button" class="btn btn-primary btn-sm" data-settle-ht="${esc(h.id)}">Bayar / Lunasi</button>` : ''}
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  function populateRekapFilters() {
    const bulanSel = $('#rekapBulan');
    const tahunSel = $('#rekapTahun');
    if (!bulanSel.options.length) {
      bulanSel.innerHTML = MONTH_NAMES.map((m, i) => `<option value="${String(i + 1).padStart(2, '0')}">${m}</option>`).join('');
    }
    const curYear = new Date().getFullYear();
    if (!tahunSel.options.length) {
      const years = [curYear - 1, curYear, curYear + 1];
      tahunSel.innerHTML = years.map((y) => `<option value="${y}">${y}</option>`).join('');
    }
    if (!bulanSel.dataset.init) {
      bulanSel.value = String(new Date().getMonth() + 1).padStart(2, '0');
      tahunSel.value = String(curYear);
      bulanSel.dataset.init = '1';
    }
  }

  function renderRekap() {
    populateRekapFilters();
    const owner = isOwner();
    const ym = `${$('#rekapTahun').value}-${$('#rekapBulan').value}`;
    const today = todayStr();

    $('#adminRekapNotice').hidden = owner;
    $('#rekapBulan').disabled = !owner;
    $('#rekapTahun').disabled = !owner;
    $('#rekapModeHint').textContent = owner
      ? 'Laporan arus kas bulanan & export Excel 5 sheet'
      : 'Mode Admin: menampilkan ringkasan hari ini saja';
    $('#btnExportLabel').textContent = owner
      ? 'Export Rekap Bulanan (.xlsx)'
      : '🔒 Export Bulanan (Khusus Owner)';

    const filtered = owner
      ? state.db.transaksi.filter((t) => String(t.tanggal).startsWith(ym))
      : state.db.transaksi.filter((t) => t.tanggal === today);

    const totalIn = filtered.filter((t) => t.tipe === 'Pemasukan').reduce((s, t) => s + Number(t.nominal || 0), 0);
    const totalOut = filtered.filter((t) => t.tipe === 'Pengeluaran').reduce((s, t) => s + Number(t.nominal || 0), 0);

    $('#rekapInLabel').textContent = owner ? 'Total Pemasukan' : 'Pemasukan Hari Ini';
    $('#rekapOutLabel').textContent = owner ? 'Total Pengeluaran' : 'Pengeluaran Hari Ini';
    $('#rekapInVal').textContent = formatRupiah(totalIn);
    $('#rekapOutVal').textContent = formatRupiah(totalOut);
    $('#rekapProfitVal').textContent = formatRupiah(totalIn - totalOut);
    $('#rekapCountVal').textContent = `${filtered.length} trx`;

    $('#chartFlowTitle').textContent = owner
      ? `Arus Kas — ${MONTH_NAMES[Number($('#rekapBulan').value) - 1]} ${$('#rekapTahun').value}`
      : `Arus Kas Hari Ini (${formatDateId(today)})`;

    renderCharts(filtered, owner);
  }

  function renderCharts(transactions, owner) {
    if (!window.Chart) return;

    // Chart 1: Arus Kas per Tanggal
    const byDate = {};
    transactions.forEach((t) => {
      const k = t.tanggal || todayStr();
      if (!byDate[k]) byDate[k] = { in: 0, out: 0 };
      if (t.tipe === 'Pemasukan') byDate[k].in += Number(t.nominal || 0);
      else byDate[k].out += Number(t.nominal || 0);
    });
    const dates = Object.keys(byDate).sort();
    const labels = dates.length ? dates.map((d) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`) : ['Belum Ada'];
    const dataIn = dates.length ? dates.map((d) => byDate[d].in) : [0];
    const dataOut = dates.length ? dates.map((d) => byDate[d].out) : [0];

    if (state.charts.flow) state.charts.flow.destroy();
    const flowCtx = $('#chartCashflow').getContext('2d');
    state.charts.flow = new window.Chart(flowCtx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'Pemasukan',
            data: dataIn,
            backgroundColor: dataIn.map((v) => v === Math.max(...dataIn) && v > 0 ? '#183D32' : '#52796B'),
            borderRadius: 99,
            borderSkipped: false,
            maxBarThickness: 22
          },
          {
            label: 'Pengeluaran',
            data: dataOut,
            backgroundColor: '#D6DDD9',
            borderRadius: 99,
            borderSkipped: false,
            maxBarThickness: 22
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'top', labels: { boxWidth: 10, font: { size: 11 } } },
          tooltip: {
            callbacks: {
              label: (ctx) => `${ctx.dataset.label}: ${formatRupiah(ctx.raw)}`
            }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            ticks: {
              font: { size: 10 },
              callback: (v) => (v >= 1000000 ? `${(v / 1000000).toFixed(1)}jt` : (v >= 1000 ? `${Math.round(v / 1000)}rb` : v))
            }
          },
          x: { ticks: { font: { size: 10 } } }
        }
      }
    });

    // Chart 2: Breakdown per Dompet / Metode
    const mode = state.breakdownMode;
    const groups = mode === 'dompet'
      ? { Cash: 0, Bank: 0, QRIS: 0 }
      : { Cash: 0, 'Bukti TF': 0, 'Nota Harian': 0 };

    transactions.forEach((t) => {
      const k = mode === 'dompet' ? (t.dompet || 'Cash') : (t.metode || 'Cash');
      groups[k] = (groups[k] || 0) + Number(t.nominal || 0);
    });

    const gKeys = Object.keys(groups);
    const gVals = gKeys.map((k) => groups[k]);
    const colors = ['#183D32', '#52796B', '#9FB2AA', '#DCE4DF'];

    if (state.charts.breakdown) state.charts.breakdown.destroy();
    const bdCtx = $('#chartBreakdown').getContext('2d');
    state.charts.breakdown = new window.Chart(bdCtx, {
      type: 'doughnut',
      data: {
        labels: gKeys,
        datasets: [{
          data: gVals.some((v) => v > 0) ? gVals : [1],
          backgroundColor: gVals.some((v) => v > 0) ? colors.slice(0, gKeys.length) : ['#e6ecea'],
          borderWidth: 2,
          borderColor: '#ffffff'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        cutout: '65%',
        layout: { padding: 4 },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => gVals.some((v) => v > 0) ? `${ctx.label}: ${formatRupiah(ctx.raw)}` : 'Belum ada data'
            }
          }
        }
      }
    });

    const sumAll = gVals.reduce((s, v) => s + v, 0);
    $('#breakdownLegend').innerHTML = gKeys.map((k, i) => {
      const pct = sumAll > 0 ? Math.round((groups[k] / sumAll) * 100) : 0;
      return `
        <div class="legend-row">
          <div class="legend-left">
            <span class="legend-dot" style="background:${colors[i % colors.length]};"></span>
            <span>${esc(k)}</span>
          </div>
          <strong class="tabular">${formatRupiah(groups[k])} (${pct}%)</strong>
        </div>
      `;
    }).join('');
  }

  // ==========================================================================
  // CRUD ACTIONS (DEMO + ONLINE)
  // ==========================================================================
  async function handleSubmitTransaksi(e) {
    e.preventDefault();
    const nominal = parseNumber($('#txNominal').value);
    if (nominal <= 0) {
      showToast('Masukkan nominal transaksi lebih dari Rp 0.', 'error');
      $('#txNominal').focus();
      return;
    }

    const payload = {
      id: genId('TRX'),
      tanggal: $('#txTanggal').value || todayStr(),
      waktu: $('#txWaktu').value || nowTimeStr(),
      tipe: state.txSub === 'Pengeluaran' ? 'Pengeluaran' : 'Pemasukan',
      dompet: state.txDompet,
      metode: state.txMetode,
      kategori: $('#txKategori').value,
      nominal,
      keterangan: $('#txKeterangan').value.trim(),
      foto_url: '',
      ref_id: ''
    };

    if (state.txPhoto) {
      if (isOnlineMode()) {
        payload.foto_base64 = state.txPhoto.base64;
        payload.foto_mime = state.txPhoto.mime;
        payload.foto_name = state.txPhoto.name;
      } else {
        payload.foto_url = state.txPhoto.base64;
      }
    }

    const btn = $('#btnSubmitTx');
    const lbl = btn.querySelector('.btn-label') || btn;
    btn.classList.add('is-loading');
    btn.disabled = true;
    lbl.textContent = 'Menyimpan...';
    haptic(14);

    // Optimistic UI: langsung tampilkan transaksi di layar & rollback bila server menolak
    const tempId = payload.id;
    const optimisticCopy = { ...payload, foto_url: state.txPhoto ? state.txPhoto.base64 : '' };
    state.db.transaksi.unshift(optimisticCopy);
    renderAll();

    try {
      if (isOnlineMode()) {
        const saved = await apiPost('addTransaksi', payload);
        const idx = state.db.transaksi.findIndex((x) => x.id === tempId);
        if (idx !== -1) state.db.transaksi[idx] = saved;
        renderAll();
      } else {
        saveDemoDb();
      }
      $('#txNominal').value = '';
      $('#txKeterangan').value = '';
      clearTxPhoto();
      updateTxDateTimeSummary();
      haptic(20);
      showToast(`${payload.tipe} ${formatRupiah(payload.nominal)} tersimpan!`, 'success');
    } catch (err) {
      // Rollback optimistic update on failure
      state.db.transaksi = state.db.transaksi.filter((x) => x.id !== tempId);
      renderAll();
      showToast(`Gagal menyimpan: ${err.message}`, 'error');
    } finally {
      btn.classList.remove('is-loading');
      btn.disabled = false;
      lbl.textContent = 'Simpan Transaksi';
    }
  }

  function clearTxPhoto() {
    state.txPhoto = null;
    $('#txPhotoPreviewWrap').hidden = true;
    $('#btnScanOcr').hidden = true;
    $('#txOcrStatus').hidden = true;
    $('#txPhotoCamera').value = '';
    $('#txPhotoGallery').value = '';
  }

  function openEditTxModal(id) {
    const t = state.db.transaksi.find((x) => x.id === id);
    if (!t) return;
    $('#etxId').value = t.id;
    $('#etxTanggal').value = t.tanggal || todayStr();
    $('#etxTipe').value = t.tipe;
    $('#etxDompet').value = t.dompet || 'Cash';
    $('#etxMetode').value = t.metode || 'Cash';
    $('#etxKategori').value = t.kategori || '';
    $('#etxNominal').value = formatNumberInput(t.nominal);
    $('#etxKeterangan').value = t.keterangan || '';
    openModal('modalEditTx');
  }

  async function handleSaveEditTx(e) {
    e.preventDefault();
    const id = $('#etxId').value;
    const updated = {
      id,
      tanggal: $('#etxTanggal').value,
      tipe: $('#etxTipe').value,
      dompet: $('#etxDompet').value,
      metode: $('#etxMetode').value,
      kategori: $('#etxKategori').value.trim(),
      nominal: parseNumber($('#etxNominal').value),
      keterangan: $('#etxKeterangan').value.trim()
    };
    if (updated.nominal <= 0) {
      showToast('Nominal harus lebih dari 0.', 'error');
      return;
    }

    try {
      if (isOnlineMode()) {
        const res = await apiPost('updateTransaksi', updated);
        const idx = state.db.transaksi.findIndex((x) => x.id === id);
        if (idx !== -1) state.db.transaksi[idx] = res;
      } else {
        const idx = state.db.transaksi.findIndex((x) => x.id === id);
        if (idx !== -1) state.db.transaksi[idx] = { ...state.db.transaksi[idx], ...updated };
        saveDemoDb();
      }
      closeModal('modalEditTx');
      renderAll();
      showToast('Transaksi berhasil diperbarui.', 'success');
    } catch (err) {
      showToast(`Gagal update: ${err.message}`, 'error');
    }
  }

  async function handleDeleteTx(id) {
    if (!isOwner()) {
      showToast('Hanya Owner yang dapat menghapus transaksi.', 'error');
      return;
    }
    const ok = await confirmDialog('Hapus Transaksi?', 'Transaksi ini akan dihapus permanen dan saldo dompet akan disesuaikan.', 'Hapus', true);
    if (!ok) return;
    const prevList = [...state.db.transaksi];
    state.db.transaksi = state.db.transaksi.filter((x) => x.id !== id);
    renderAll();
    try {
      if (isOnlineMode()) {
        await apiPost('deleteTransaksi', { id });
      }
      saveDemoDb();
      showToast('Transaksi dihapus.', 'info');
    } catch (err) {
      state.db.transaksi = prevList;
      renderAll();
      showToast(`Gagal menghapus: ${err.message}`, 'error');
    }
  }

  // ---------- CLOSING HARIAN ----------
  function openClosingModal() {
    const balances = computeWalletBalances();
    $('#closingSystemVal').textContent = formatRupiah(balances.Cash);
    $('#closingSystemVal').dataset.val = String(balances.Cash);
    $('#closingPhysicalInput').value = formatNumberInput(balances.Cash);
    $('#closingNotes').value = '';
    updateClosingDiff();
    renderClosingHistory();
    openModal('modalClosing');
  }

  function updateClosingDiff() {
    const sys = Number($('#closingSystemVal').dataset.val || 0);
    const phys = parseNumber($('#closingPhysicalInput').value);
    const diff = phys - sys;
    const box = $('#closingDiffBox');
    $('#closingDiffVal').textContent = `${diff > 0 ? '+' : ''}${formatRupiah(diff)}`;
    box.className = `closing-diff-box ${diff === 0 ? 'ok' : (diff < 0 ? 'minus' : 'plus')}`;
  }

  function renderClosingHistory() {
    const logs = state.db.closingLogs || [];
    if (!logs.length) {
      $('#closingHistoryBox').innerHTML = '';
      return;
    }
    $('#closingHistoryBox').innerHTML = `
      <strong style="color:var(--text-2);">Riwayat Closing Terakhir</strong>
      ${logs.slice(0, 4).map((l) => `
        <div class="closing-log-item">
          <div>
            <b>${formatDateId(l.tanggal)} ${esc(l.waktu || '')}</b>
            <div style="color:var(--text-muted);">${esc(l.catatan || 'Tanpa catatan')}</div>
          </div>
          <div style="text-align:right;" class="tabular">
            <div>Fisik: ${formatRupiah(l.uang_fisik)}</div>
            <strong style="color:${l.selisih === 0 ? 'var(--income)' : (l.selisih < 0 ? 'var(--expense)' : 'var(--amber)')};">
              Selisih: ${l.selisih > 0 ? '+' : ''}${formatRupiah(l.selisih)}
            </strong>
          </div>
        </div>
      `).join('')}
    `;
  }

  async function handleSaveClosing(e) {
    e.preventDefault();
    const sys = Number($('#closingSystemVal').dataset.val || 0);
    const phys = parseNumber($('#closingPhysicalInput').value);
    const entry = {
      id: genId('CLS'),
      tanggal: todayStr(),
      waktu: nowTimeStr(),
      saldo_sistem: sys,
      uang_fisik: phys,
      selisih: phys - sys,
      catatan: $('#closingNotes').value.trim(),
      oleh: isOwner() ? 'Owner' : 'Admin'
    };

    try {
      if (isOnlineMode()) {
        const saved = await apiPost('saveClosing', entry);
        state.db.closingLogs.unshift(saved);
      } else {
        state.db.closingLogs.unshift(entry);
        saveDemoDb();
      }
      renderClosingHistory();
      showToast('Log closing harian tersimpan!', 'success');
      closeModal('modalClosing');
    } catch (err) {
      showToast(`Gagal simpan closing: ${err.message}`, 'error');
    }
  }

  // ---------- GUDANG BARANG ----------
  function openBarangModal(id = '') {
    state.brgPhoto = null;
    $('#brgPhotoPreviewWrap').hidden = true;
    $('#brgPhotoCamera').value = '';
    $('#brgPhotoGallery').value = '';

    if (id) {
      const b = state.db.gudang.find((x) => x.id === id);
      if (!b) return;
      $('#barangModalTitle').textContent = 'Edit Barang Gudang';
      $('#brgId').value = b.id;
      $('#brgSku').value = b.sku || '';
      $('#brgNama').value = b.nama || '';
      $('#brgKategori').value = b.kategori || '';
      $('#brgSatuan').value = b.satuan || 'pcs';
      $('#brgStok').value = b.stok;
      $('#brgStokMin').value = b.stok_min;
      $('#brgRak').value = b.lokasi_rak || '';
      $('#brgHargaBeli').value = formatNumberInput(b.harga_beli);
      $('#brgHargaJual').value = formatNumberInput(b.harga_jual);
      $('#btnDeleteBarang').hidden = !isOwner();
      if (b.foto_url) {
        $('#brgPhotoPreview').src = b.foto_url;
        $('#brgPhotoInfo').textContent = 'Foto tersimpan';
        $('#brgPhotoPreviewWrap').hidden = false;
      }
    } else {
      $('#barangModalTitle').textContent = 'Tambah Barang Gudang';
      $('#barangForm').reset();
      $('#brgId').value = '';
      $('#brgSatuan').value = 'pcs';
      $('#brgStok').value = '0';
      $('#brgStokMin').value = '5';
      $('#btnDeleteBarang').hidden = true;
    }
    openModal('modalBarang');
  }

  async function handleSaveBarang(e) {
    e.preventDefault();
    const id = $('#brgId').value.trim();
    const nama = $('#brgNama').value.trim();
    if (!nama) {
      showToast('Nama barang wajib diisi.', 'error');
      return;
    }

    const payload = {
      id: id || genId('BRG'),
      sku: $('#brgSku').value.trim() || `SKU-${Math.floor(100000 + Math.random() * 900000)}`,
      nama,
      kategori: $('#brgKategori').value.trim() || 'Umum',
      satuan: $('#brgSatuan').value.trim() || 'pcs',
      stok: Number($('#brgStok').value) || 0,
      stok_min: Number($('#brgStokMin').value) || 0,
      lokasi_rak: $('#brgRak').value.trim() || '-',
      harga_beli: parseNumber($('#brgHargaBeli').value),
      harga_jual: parseNumber($('#brgHargaJual').value),
      foto_url: ''
    };

    if (id) {
      const existing = state.db.gudang.find((x) => x.id === id);
      if (existing) payload.foto_url = existing.foto_url || '';
    }
    if (state.brgPhoto) {
      if (isOnlineMode()) {
        payload.foto_base64 = state.brgPhoto.base64;
        payload.foto_mime = state.brgPhoto.mime;
        payload.foto_name = state.brgPhoto.name;
      } else {
        payload.foto_url = state.brgPhoto.base64;
      }
    }

    try {
      if (isOnlineMode()) {
        const res = await apiPost(id ? 'updateBarang' : 'addBarang', payload);
        if (id) {
          const idx = state.db.gudang.findIndex((x) => x.id === id);
          if (idx !== -1) state.db.gudang[idx] = res;
        } else {
          state.db.gudang.unshift(res);
          await syncFromBackend(true);
        }
      } else {
        if (id) {
          const idx = state.db.gudang.findIndex((x) => x.id === id);
          if (idx !== -1) state.db.gudang[idx] = payload;
        } else {
          state.db.gudang.unshift(payload);
          if (payload.stok > 0) {
            state.db.mutasi.unshift({
              id: genId('MTS'),
              tanggal: todayStr(),
              waktu: nowTimeStr(),
              barang_id: payload.id,
              sku: payload.sku,
              nama_barang: payload.nama,
              jenis: 'Masuk',
              qty: payload.stok,
              stok_sebelum: 0,
              stok_sesudah: payload.stok,
              keterangan: 'Stok awal barang baru'
            });
          }
        }
        saveDemoDb();
      }
      closeModal('modalBarang');
      renderAll();
      showToast(id ? 'Barang diperbarui.' : 'Barang ditambahkan ke gudang!', 'success');
    } catch (err) {
      showToast(`Gagal menyimpan barang: ${err.message}`, 'error');
    }
  }

  async function handleDeleteBarang() {
    const id = $('#brgId').value;
    if (!id || !isOwner()) return;
    const ok = await confirmDialog('Hapus Barang?', 'Barang ini akan dihapus dari daftar stok gudang.', 'Hapus', true);
    if (!ok) return;
    try {
      if (isOnlineMode()) await apiPost('deleteBarang', { id });
      state.db.gudang = state.db.gudang.filter((x) => x.id !== id);
      saveDemoDb();
      closeModal('modalBarang');
      renderAll();
      showToast('Barang dihapus.', 'info');
    } catch (err) {
      showToast(`Gagal menghapus: ${err.message}`, 'error');
    }
  }

  // ---------- MUTASI GUDANG ----------
  function openMutasiModal(jenis) {
    if (!state.db.gudang.length) {
      showToast('Tambahkan barang di tab Stok Barang terlebih dahulu.', 'info');
      return;
    }
    $('#mutasiJenis').value = jenis;
    $('#mutasiTitle').textContent = jenis === 'Masuk' ? 'Barang Masuk (Supplier)' : 'Barang Keluar (Etalase)';
    $('#mutasiBarangSelect').innerHTML = state.db.gudang.map((b) =>
      `<option value="${esc(b.id)}">${esc(b.nama)} (stok: ${b.stok} ${esc(b.satuan)})</option>`
    ).join('');
    $('#mutasiQty').value = '1';
    $('#mutasiKet').value = '';
    updateMutasiPreview();
    openModal('modalMutasi');
  }

  function updateMutasiPreview() {
    const b = state.db.gudang.find((x) => x.id === $('#mutasiBarangSelect').value);
    if (!b) return;
    const jenis = $('#mutasiJenis').value;
    const qty = Math.max(0, Number($('#mutasiQty').value) || 0);
    const cur = Number(b.stok) || 0;
    const after = jenis === 'Masuk' ? cur + qty : Math.max(0, cur - qty);
    const unit = b.satuan || 'pcs';
    $('#mutasiCurrentStok').textContent = `${cur} ${unit}`;
    $('#mutasiAfterStok').textContent = `${after} ${unit}`;
    $('#mutasiAfterBox').className = `closing-diff-box ${jenis === 'Masuk' ? 'ok' : (after <= Number(b.stok_min) ? 'minus' : 'neutral')}`;
  }

  async function handleSaveMutasi(e) {
    e.preventDefault();
    const barangId = $('#mutasiBarangSelect').value;
    const jenis = $('#mutasiJenis').value;
    const qty = Math.abs(Number($('#mutasiQty').value) || 0);
    if (qty <= 0) {
      showToast('Jumlah mutasi minimal 1.', 'error');
      return;
    }
    const ket = $('#mutasiKet').value.trim() || (jenis === 'Masuk' ? 'Barang masuk supplier' : 'Barang keluar etalase');

    try {
      if (isOnlineMode()) {
        const res = await apiPost('addMutasi', {
          barang_id: barangId,
          jenis,
          qty,
          tanggal: todayStr(),
          waktu: nowTimeStr(),
          keterangan: ket
        });
        const idx = state.db.gudang.findIndex((x) => x.id === barangId);
        if (idx !== -1) state.db.gudang[idx] = res.barang;
        state.db.mutasi.unshift(res.mutasi);
      } else {
        const b = state.db.gudang.find((x) => x.id === barangId);
        if (!b) return;
        const before = Number(b.stok) || 0;
        const after = jenis === 'Masuk' ? before + qty : Math.max(0, before - qty);
        b.stok = after;
        state.db.mutasi.unshift({
          id: genId('MTS'),
          tanggal: todayStr(),
          waktu: nowTimeStr(),
          barang_id: b.id,
          sku: b.sku,
          nama_barang: b.nama,
          jenis,
          qty,
          stok_sebelum: before,
          stok_sesudah: after,
          keterangan: ket
        });
        saveDemoDb();
      }
      closeModal('modalMutasi');
      renderAll();
      showToast(`Mutasi ${jenis} berhasil dicatat!`, 'success');
    } catch (err) {
      showToast(`Gagal mutasi: ${err.message}`, 'error');
    }
  }

  // ---------- STOK OPNAME ----------
  async function handleSaveOpname() {
    const items = [];
    state.db.gudang.forEach((b) => {
      if (state.opnameDraft[b.id] !== undefined) {
        const fisik = Math.max(0, Number(state.opnameDraft[b.id]) || 0);
        if (fisik !== Number(b.stok)) {
          items.push({ barang_id: b.id, stok_fisik: fisik });
        }
      }
    });

    if (!items.length) {
      showToast('Tidak ada selisih stok untuk disimpan.', 'info');
      return;
    }

    const catatan = $('#opnameCatatan').value.trim() || 'Penyesuaian stok opname';
    try {
      if (isOnlineMode()) {
        await apiPost('saveOpname', { tanggal: todayStr(), waktu: nowTimeStr(), catatan, items });
        await syncFromBackend(true);
      } else {
        items.forEach((it) => {
          const b = state.db.gudang.find((x) => x.id === it.barang_id);
          if (!b) return;
          const before = Number(b.stok) || 0;
          const after = it.stok_fisik;
          b.stok = after;
          state.db.mutasi.unshift({
            id: genId('MTS'),
            tanggal: todayStr(),
            waktu: nowTimeStr(),
            barang_id: b.id,
            sku: b.sku,
            nama_barang: b.nama,
            jenis: 'Opname',
            qty: after - before,
            stok_sebelum: before,
            stok_sesudah: after,
            keterangan: catatan
          });
        });
        saveDemoDb();
      }
      state.opnameDraft = {};
      $('#opnameCatatan').value = '';
      renderAll();
      showToast(`${items.length} penyesuaian stok opname disimpan!`, 'success');
    } catch (err) {
      showToast(`Gagal simpan opname: ${err.message}`, 'error');
    }
  }

  // ---------- HUTANG & PIUTANG ----------
  function openHutangModal(id = '') {
    if (id) {
      const h = state.db.hutang.find((x) => x.id === id);
      if (!h) return;
      $('#hutangModalTitle').textContent = 'Edit Catatan';
      $('#htId').value = h.id;
      setHtFormJenis(h.jenis);
      $('#htPihak').value = h.pihak || '';
      $('#htNominal').value = formatNumberInput(h.nominal);
      $('#htKeterangan').value = h.keterangan || '';
      $('#htTglTransaksi').value = h.tanggal_transaksi || todayStr();
      $('#htJatuhTempo').value = h.jatuh_tempo || todayStr(7);
      $('#htStatus').value = h.status || 'Belum Lunas';
      $('#btnDeleteHutang').hidden = !isOwner();
    } else {
      $('#hutangModalTitle').textContent = state.htSub === 'Piutang' ? 'Catat Piutang (Kasbon)' : 'Catat Hutang (Supplier)';
      $('#hutangForm').reset();
      $('#htId').value = '';
      setHtFormJenis(state.htSub);
      $('#htTglTransaksi').value = todayStr();
      $('#htJatuhTempo').value = todayStr(7);
      $('#htStatus').value = 'Belum Lunas';
      $('#btnDeleteHutang').hidden = true;
    }
    openModal('modalHutang');
  }

  function setHtFormJenis(jenis) {
    state.htFormJenis = jenis;
    $$('[data-ht-jenis]').forEach((b) => b.classList.toggle('active', b.dataset.htJenis === jenis));
    $('#htPihakLabel').textContent = jenis === 'Piutang' ? 'Nama Pelanggan *' : 'Nama Supplier *';
    $('#htPihak').placeholder = jenis === 'Piutang' ? 'Contoh: Ibu Rina (Warung Sebelah)' : 'Contoh: PT Sumber Pangan Jaya';
  }

  async function handleSaveHutang(e) {
    e.preventDefault();
    const id = $('#htId').value.trim();
    const nominal = parseNumber($('#htNominal').value);
    if (nominal <= 0) {
      showToast('Nominal harus lebih dari 0.', 'error');
      return;
    }

    const payload = {
      id: id || genId('HTG'),
      jenis: state.htFormJenis,
      pihak: $('#htPihak').value.trim(),
      nominal,
      keterangan: $('#htKeterangan').value.trim(),
      tanggal_transaksi: $('#htTglTransaksi').value || todayStr(),
      jatuh_tempo: $('#htJatuhTempo').value || todayStr(7),
      status: $('#htStatus').value
    };

    try {
      if (isOnlineMode()) {
        const res = await apiPost(id ? 'updateHutang' : 'addHutang', payload);
        if (id) {
          const idx = state.db.hutang.findIndex((x) => x.id === id);
          if (idx !== -1) state.db.hutang[idx] = res;
        } else {
          state.db.hutang.unshift(res);
        }
      } else {
        if (id) {
          const idx = state.db.hutang.findIndex((x) => x.id === id);
          if (idx !== -1) state.db.hutang[idx] = { ...state.db.hutang[idx], ...payload };
        } else {
          state.db.hutang.unshift({ ...payload, tanggal_lunas: '', dompet_lunas: '', transaksi_id: '' });
        }
        saveDemoDb();
      }
      closeModal('modalHutang');
      renderAll();
      showToast('Catatan hutang/piutang tersimpan.', 'success');
    } catch (err) {
      showToast(`Gagal menyimpan: ${err.message}`, 'error');
    }
  }

  async function handleDeleteHutang() {
    const id = $('#htId').value;
    if (!id || !isOwner()) return;
    const ok = await confirmDialog('Hapus Catatan?', 'Catatan hutang/piutang ini akan dihapus permanen.', 'Hapus', true);
    if (!ok) return;
    try {
      if (isOnlineMode()) await apiPost('deleteHutang', { id });
      state.db.hutang = state.db.hutang.filter((x) => x.id !== id);
      saveDemoDb();
      closeModal('modalHutang');
      renderAll();
      showToast('Catatan dihapus.', 'info');
    } catch (err) {
      showToast(`Gagal menghapus: ${err.message}`, 'error');
    }
  }

  function openSettleModal(id) {
    const h = state.db.hutang.find((x) => x.id === id);
    if (!h) return;
    const isPiutang = h.jenis === 'Piutang';
    $('#settleId').value = h.id;
    $('#settleTitle').textContent = isPiutang ? 'Terima Pelunasan Piutang' : 'Bayar Hutang Supplier';
    $('#settleSummaryLabel').textContent = `${h.pihak}`;
    $('#settleNominalVal').textContent = formatRupiah(h.nominal);
    $('#settleAutoTxInfo').textContent = isPiutang
      ? 'Otomatis mencatat Kas MASUK ke dompet yang dipilih dan mengubah status jadi Lunas.'
      : 'Otomatis mencatat Kas KELUAR dari dompet yang dipilih dan mengubah status jadi Lunas.';
    $('#settleTanggal').value = todayStr();
    state.settleDompet = 'Cash';
    $$('[data-sdompet]').forEach((b) => b.classList.toggle('active', b.dataset.sdompet === 'Cash'));
    openModal('modalSettle');
  }

  async function handleConfirmSettle(e) {
    e.preventDefault();
    const id = $('#settleId').value;
    const h = state.db.hutang.find((x) => x.id === id);
    if (!h) return;

    const tgl = $('#settleTanggal').value || todayStr();
    const dompet = state.settleDompet;
    const metode = dompet === 'Bank' ? 'Bukti TF' : 'Cash';
    const isPiutang = h.jenis === 'Piutang';

    try {
      if (isOnlineMode()) {
        const res = await apiPost('settleHutang', { id, dompet, metode, tanggal: tgl });
        const idx = state.db.hutang.findIndex((x) => x.id === id);
        if (idx !== -1) state.db.hutang[idx] = res.hutang;
        state.db.transaksi.unshift(res.transaksi);
      } else {
        const trx = {
          id: genId('TRX'),
          tanggal: tgl,
          waktu: nowTimeStr(),
          tipe: isPiutang ? 'Pemasukan' : 'Pengeluaran',
          dompet,
          metode,
          kategori: isPiutang ? 'Pelunasan Piutang' : 'Pembayaran Hutang',
          nominal: Number(h.nominal) || 0,
          keterangan: `${isPiutang ? 'Pelunasan kasbon' : 'Bayar hutang supplier'}: ${h.pihak}`,
          foto_url: '',
          ref_id: h.id
        };
        state.db.transaksi.unshift(trx);
        h.status = 'Lunas';
        h.tanggal_lunas = tgl;
        h.dompet_lunas = dompet;
        h.transaksi_id = trx.id;
        saveDemoDb();
      }
      closeModal('modalSettle');
      renderAll();
      showToast('Berhasil dilunasi & tercatat otomatis di kas!', 'success');
    } catch (err) {
      showToast(`Gagal pelunasan: ${err.message}`, 'error');
    }
  }

  // ==========================================================================
  // EXCEL TEMPLATE IMPORT & 5-SHEET EXPORT (SheetJS)
  // ==========================================================================
  async function handleTemplateUpload(file) {
    if (!file) return;
    if (!window.XLSX) {
      showToast('Library SheetJS (xlsx) belum termuat.', 'error');
      return;
    }

    try {
      const buf = await file.arrayBuffer();
      const wb = window.XLSX.read(buf, { type: 'array' });
      const sheetName = wb.SheetNames[0];
      const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '' });
      if (!rows.length) {
        showToast('File Excel kosong atau tidak memiliki header.', 'error');
        return;
      }
      const headers = Object.keys(rows[0]);
      const findCol = (keywords) => headers.find((h) => keywords.some((k) => h.toLowerCase().includes(k)));
      const tipeCol = findCol(['tipe', 'jenis', 'type']);
      const katCol = findCol(['kategori', 'category', 'akun', 'pos']);

      const inSet = new Set();
      const outSet = new Set();
      if (katCol) {
        rows.forEach((r) => {
          const kat = String(r[katCol] || '').trim();
          if (!kat) return;
          const tipeVal = tipeCol ? String(r[tipeCol] || '').toLowerCase() : '';
          if (tipeVal.includes('keluar') || tipeVal.includes('expense') || tipeVal.includes('beban')) outSet.add(kat);
          else if (tipeVal.includes('masuk') || tipeVal.includes('income') || tipeVal.includes('jual')) inSet.add(kat);
          else {
            inSet.add(kat);
            outSet.add(kat);
          }
        });
      }

      const tpl = {
        id: 'TPL-ACTIVE',
        nama_template: file.name,
        sheet_name: sheetName,
        headers,
        kategori_pemasukan: inSet.size ? [...inSet] : DEFAULT_CATEGORIES.Pemasukan,
        kategori_pengeluaran: outSet.size ? [...outSet] : DEFAULT_CATEGORIES.Pengeluaran,
        mapping: { tipeCol: tipeCol || '', katCol: katCol || '' },
        updated_at: new Date().toISOString()
      };

      if (isOnlineMode()) {
        await apiPost('saveTemplate', tpl);
      }
      state.db.template = tpl;
      saveDemoDb();
      renderTemplateStatus();
      populateTxCategoryOptions(state.txSub === 'Pengeluaran' ? 'Pengeluaran' : 'Pemasukan');
      showToast(`Template "${file.name}" berhasil diterapkan!`, 'success');
    } catch (err) {
      showToast(`Gagal membaca Excel: ${err.message}`, 'error');
    }
  }

  function renderTemplateStatus() {
    const tpl = state.db.template;
    if (!tpl) {
      $('#templateStatusText').textContent = 'Aktif: Kategori default KasToko.';
      $('#templatePreviewBox').hidden = true;
      return;
    }
    $('#templateStatusText').textContent = `Aktif: ${tpl.nama_template} (Sheet: ${tpl.sheet_name})`;
    $('#templatePreviewBox').hidden = false;
    $('#templatePreviewBox').innerHTML = `
      <div><strong>Kolom terdeteksi:</strong> ${esc((tpl.headers || []).join(', '))}</div>
      <div style="margin-top:4px;"><strong>Pemasukan (${(tpl.kategori_pemasukan || []).length}):</strong> ${esc((tpl.kategori_pemasukan || []).join(', '))}</div>
      <div style="margin-top:2px;"><strong>Pengeluaran (${(tpl.kategori_pengeluaran || []).length}):</strong> ${esc((tpl.kategori_pengeluaran || []).join(', '))}</div>
    `;
  }

  function downloadSampleTemplate() {
    if (!window.XLSX) {
      showToast('Library SheetJS belum termuat.', 'error');
      return;
    }
    const sample = [
      { Tanggal: todayStr(), Tipe: 'Pemasukan', Dompet: 'Cash', Metode: 'Cash', Kategori: 'Penjualan Sembako', Nominal: 450000, Keterangan: 'Contoh penjualan' },
      { Tanggal: todayStr(), Tipe: 'Pemasukan', Dompet: 'QRIS', Metode: 'Bukti TF', Kategori: 'Penjualan Minuman', Nominal: 175000, Keterangan: 'Contoh QRIS' },
      { Tanggal: todayStr(), Tipe: 'Pengeluaran', Dompet: 'Bank', Metode: 'Bukti TF', Kategori: 'Restock Supplier', Nominal: 1200000, Keterangan: 'Contoh belanja' },
      { Tanggal: todayStr(), Tipe: 'Pengeluaran', Dompet: 'Cash', Metode: 'Nota Harian', Kategori: 'Biaya Listrik & Air', Nominal: 250000, Keterangan: 'Contoh nota' }
    ];
    const ws = window.XLSX.utils.json_to_sheet(sample);
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, 'Template_KasToko');
    window.XLSX.writeFile(wb, 'Contoh_Template_KasToko.xlsx');
    showToast('Contoh template Excel diunduh.', 'success');
  }

  function applyCurrencyFormat(ws, colIndices, startRow, endRow) {
    for (let r = startRow; r <= endRow; r++) {
      colIndices.forEach((c) => {
        const addr = window.XLSX.utils.encode_cell({ r, c });
        if (ws[addr] && typeof ws[addr].v === 'number') {
          ws[addr].t = 'n';
          ws[addr].z = '"Rp" #,##0';
        }
      });
    }
  }

  function exportMonthlyExcel() {
    if (!isOwner()) {
      requestOwnerPin(() => exportMonthlyExcel());
      return;
    }
    if (!window.XLSX) {
      showToast('Library SheetJS (xlsx) belum termuat.', 'error');
      return;
    }

    const month = $('#rekapBulan').value;
    const year = $('#rekapTahun').value;
    const ym = `${year}-${month}`;
    const labelBulan = `${MONTH_NAMES[Number(month) - 1]} ${year}`;
    const balances = computeWalletBalances();
    const txMonth = state.db.transaksi.filter((t) => String(t.tanggal).startsWith(ym));
    const totalIn = txMonth.filter((t) => t.tipe === 'Pemasukan').reduce((s, t) => s + Number(t.nominal || 0), 0);
    const totalOut = txMonth.filter((t) => t.tipe === 'Pengeluaran').reduce((s, t) => s + Number(t.nominal || 0), 0);

    const wb = window.XLSX.utils.book_new();

    // Sheet 1: Ringkasan_Kas
    const s1Data = [
      ['LAPORAN REKAP BULANAN KASTOKO'],
      ['Toko', state.settings.storeName],
      ['Periode', labelBulan],
      ['Diekspor pada', `${todayStr()} ${nowTimeStr()}`],
      [],
      ['RINGKASAN ARUS KAS', 'Nominal (Rp)'],
      ['Total Pemasukan', totalIn],
      ['Total Pengeluaran', totalOut],
      ['Laba / Surplus Bersih', totalIn - totalOut],
      [],
      ['SALDO AKHIR PER DOMPET', 'Nominal (Rp)'],
      ['Laci Cash', balances.Cash],
      ['Rekening Bank', balances.Bank],
      ['QRIS / E-Wallet', balances.QRIS],
      ['TOTAL SALDO BERSIH', balances.Total]
    ];
    const ws1 = window.XLSX.utils.aoa_to_sheet(s1Data);
    ws1['!cols'] = [{ wch: 28 }, { wch: 22 }];
    applyCurrencyFormat(ws1, [1], 6, 14);
    window.XLSX.utils.book_append_sheet(wb, ws1, 'Ringkasan_Kas');

    // Sheet 2: Detail_Transaksi
    const s2Data = [
      ['ID', 'Tanggal', 'Waktu', 'Tipe', 'Dompet', 'Metode', 'Kategori', 'Nominal', 'Keterangan', 'URL Foto'],
      ...txMonth.map((t) => [t.id, t.tanggal, t.waktu || '', t.tipe, t.dompet, t.metode, t.kategori, Number(t.nominal || 0), t.keterangan || '', t.foto_url || '']),
      ['TOTAL', '', '', `Masuk: ${txMonth.filter((t) => t.tipe === 'Pemasukan').length}`, '', '', `Keluar: ${txMonth.filter((t) => t.tipe === 'Pengeluaran').length}`, totalIn - totalOut, 'Selisih Masuk − Keluar', '']
    ];
    const ws2 = window.XLSX.utils.aoa_to_sheet(s2Data);
    ws2['!cols'] = [{ wch: 18 }, { wch: 12 }, { wch: 8 }, { wch: 13 }, { wch: 10 }, { wch: 13 }, { wch: 20 }, { wch: 16 }, { wch: 30 }, { wch: 28 }];
    applyCurrencyFormat(ws2, [7], 1, s2Data.length - 1);
    window.XLSX.utils.book_append_sheet(wb, ws2, 'Detail_Transaksi');

    // Sheet 3: Stok_Gudang
    const totalNilaiStok = state.db.gudang.reduce((s, b) => s + Number(b.stok) * Number(b.harga_beli || 0), 0);
    const totalUnitStok = state.db.gudang.reduce((s, b) => s + Number(b.stok || 0), 0);
    const s3Data = [
      ['SKU', 'Nama Barang', 'Kategori', 'Satuan', 'Stok', 'Stok Min', 'Lokasi Rak', 'Harga Beli', 'Harga Jual', 'Nilai Stok (Beli)', 'Status'],
      ...state.db.gudang.map((b) => {
        const st = Number(b.stok) <= 0 ? 'Habis' : (Number(b.stok) <= Number(b.stok_min) ? 'Menipis' : 'Aman');
        return [b.sku, b.nama, b.kategori, b.satuan, Number(b.stok), Number(b.stok_min), b.lokasi_rak, Number(b.harga_beli), Number(b.harga_jual), Number(b.stok) * Number(b.harga_beli), st];
      }),
      ['TOTAL', `${state.db.gudang.length} SKU`, '', '', totalUnitStok, '', '', '', '', totalNilaiStok, '']
    ];
    const ws3 = window.XLSX.utils.aoa_to_sheet(s3Data);
    ws3['!cols'] = [{ wch: 16 }, { wch: 28 }, { wch: 16 }, { wch: 10 }, { wch: 8 }, { wch: 9 }, { wch: 11 }, { wch: 14 }, { wch: 14 }, { wch: 17 }, { wch: 11 }];
    applyCurrencyFormat(ws3, [7, 8, 9], 1, s3Data.length - 1);
    window.XLSX.utils.book_append_sheet(wb, ws3, 'Stok_Gudang');

    // Sheet 4: Mutasi_Gudang
    const s4Data = [
      ['ID', 'Tanggal', 'Waktu', 'SKU', 'Nama Barang', 'Jenis', 'Qty', 'Stok Sebelum', 'Stok Sesudah', 'Keterangan'],
      ...state.db.mutasi.map((m) => [m.id, m.tanggal, m.waktu || '', m.sku, m.nama_barang, m.jenis, Number(m.qty), Number(m.stok_sebelum), Number(m.stok_sesudah), m.keterangan || '']),
      ['TOTAL MUTASI', `${state.db.mutasi.length} catatan`, '', '', '', '', '', '', '', '']
    ];
    const ws4 = window.XLSX.utils.aoa_to_sheet(s4Data);
    ws4['!cols'] = [{ wch: 18 }, { wch: 12 }, { wch: 8 }, { wch: 15 }, { wch: 26 }, { wch: 10 }, { wch: 8 }, { wch: 13 }, { wch: 13 }, { wch: 28 }];
    window.XLSX.utils.book_append_sheet(wb, ws4, 'Mutasi_Gudang');

    // Sheet 5: Hutang_Piutang
    const totalHutangAll = state.db.hutang.filter((h) => effectiveHutangStatus(h) !== 'Lunas').reduce((s, h) => s + Number(h.nominal || 0), 0);
    const s5Data = [
      ['ID', 'Jenis', 'Nama Pelanggan / Supplier', 'Nominal', 'Tgl Catat', 'Jatuh Tempo', 'Status', 'Tgl Lunas', 'Dompet Lunas', 'Keterangan'],
      ...state.db.hutang.map((h) => [h.id, h.jenis, h.pihak, Number(h.nominal || 0), h.tanggal_transaksi, h.jatuh_tempo, effectiveHutangStatus(h), h.tanggal_lunas || '', h.dompet_lunas || '', h.keterangan || '']),
      ['TOTAL BELUM LUNAS', '', '', totalHutangAll, '', '', '', '', '', '']
    ];
    const ws5 = window.XLSX.utils.aoa_to_sheet(s5Data);
    ws5['!cols'] = [{ wch: 16 }, { wch: 10 }, { wch: 26 }, { wch: 16 }, { wch: 12 }, { wch: 12 }, { wch: 13 }, { wch: 12 }, { wch: 12 }, { wch: 28 }];
    applyCurrencyFormat(ws5, [3], 1, s5Data.length - 1);
    window.XLSX.utils.book_append_sheet(wb, ws5, 'Hutang_Piutang');

    window.XLSX.writeFile(wb, `Rekap_KasToko_${ym}.xlsx`);
    showToast(`Rekap 5 sheet (${labelBulan}) berhasil diexport!`, 'success');
  }

  // ==========================================================================
  // SETTINGS & PWA
  // ==========================================================================
  function openSettingsModal() {
    $('#settingStoreName').value = state.settings.storeName || '';
    $('#settingWebAppUrl').value = state.settings.webAppUrl || '';
    $('#settingApiToken').value = state.settings.apiToken || '';
    $('#newOwnerPin').value = '';

    const dMap = { Cash: 0, Bank: 0, QRIS: 0 };
    state.db.dompet.forEach((d) => { if (dMap[d.kode] !== undefined) dMap[d.kode] = d.saldo_awal; });
    $('#saCash').value = formatNumberInput(dMap.Cash);
    $('#saBank').value = formatNumberInput(dMap.Bank);
    $('#saQris').value = formatNumberInput(dMap.QRIS);

    renderHeader();
    renderRoleIndicators();
    renderTemplateStatus();
    openModal('modalSettings');
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  function setupPwaInstall() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      $('#pwaInstallHint').textContent = 'Aplikasi siap dipasang ke Home Screen HP Anda!';
      $('#btnInstallPwa').textContent = 'Install KasToko Sekarang';
    });

    window.addEventListener('appinstalled', () => {
      state.deferredInstallPrompt = null;
      $('#pwaInstallHint').textContent = 'KasToko sudah terpasang di perangkat ini.';
      $('#btnInstallPwa').textContent = 'Sudah Terpasang ✓';
      showToast('KasToko berhasil dipasang!', 'success');
    });

    $('#btnInstallPwa').addEventListener('click', async () => {
      if (state.deferredInstallPrompt) {
        state.deferredInstallPrompt.prompt();
        const choice = await state.deferredInstallPrompt.userChoice;
        if (choice.outcome === 'accepted') {
          state.deferredInstallPrompt = null;
        }
      } else {
        const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
        if (isIos) {
          showToast('Di Safari iOS: tekan ikon Share → "Add to Home Screen".', 'info');
        } else {
          showToast('Di browser HP: buka menu ⋮ → "Install App" / "Tambahkan ke layar utama".', 'info');
        }
      }
    });
  }

  // ==========================================================================
  // EVENT BINDINGS
  // ==========================================================================
  function bindEvents() {
    // Navigasi 5 menu (Desktop + Bottom Bar)
    $$('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Tutup modal via tombol X atau klik backdrop
    $$('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    $$('.modal-backdrop').forEach((bd) => {
      bd.addEventListener('click', (e) => {
        if (e.target === bd) {
          if (bd.id === 'modalScanner') stopBarcodeScanner();
          closeModal(bd.id);
        }
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        stopBarcodeScanner();
        $$('.modal-backdrop').forEach((bd) => { if (!bd.hidden) closeModal(bd.id); });
      }
    });

    // Currency live format
    ['#txNominal', '#etxNominal', '#closingPhysicalInput', '#brgHargaBeli', '#brgHargaJual', '#htNominal', '#saCash', '#saBank', '#saQris']
      .forEach((sel) => bindCurrencyFormat($(sel)));

    // Header & Home quick actions
    $('#btnOpenSettings').addEventListener('click', openSettingsModal);
    $('#connectionBadge').addEventListener('click', openSettingsModal);
    $('#btnRefreshData').addEventListener('click', () => syncFromBackend(false));
    $('#roleBadgeBtn').addEventListener('click', () => {
      if (isOwner()) {
        setRole('admin');
        showToast('Beralih ke mode Admin / Kasir.', 'info');
      } else {
        requestOwnerPin(() => {
          setRole('owner');
          showToast('Mode Owner aktif!', 'success');
        });
      }
    });
    $('#btnQuickAddTx').addEventListener('click', () => {
      switchTab('transaksi');
      setTxSub('Pemasukan');
    });
    $('#btnQuickClosing').addEventListener('click', openClosingModal);
    $('#btnSeeAllTx').addEventListener('click', () => {
      switchTab('transaksi');
      setTxSub('Riwayat');
    });
    $('#homeStockAlertCard').addEventListener('click', () => {
      state.lowOnly = true;
      switchTab('gudang');
      setGdSub('stok');
    });
    const bannerRekap = $('#btnBannerRekap');
    if (bannerRekap) bannerRekap.addEventListener('click', () => switchTab('rekap'));

    const homeScan = $('#btnHomeScan');
    if (homeScan) homeScan.addEventListener('click', () => {
      switchTab('gudang');
      setGdSub('stok');
      openBarcodeScanner('search');
    });

    const homeSearch = $('#homeQuickSearch');
    if (homeSearch) {
      homeSearch.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          const q = homeSearch.value.trim();
          if (!q) return;
          const matchBarang = state.db.gudang.some((b) =>
            `${b.nama} ${b.sku} ${b.kategori}`.toLowerCase().includes(q.toLowerCase())
          );
          if (matchBarang) {
            switchTab('gudang');
            setGdSub('stok');
            $('#gdSearchInput').value = q;
            renderGudangStok();
          } else {
            switchTab('transaksi');
            setTxSub('Riwayat');
            $('#txSearchInput').value = q;
            renderTxHistory();
          }
        }
      });
    }

    $$('[data-quick-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [tab, sub] = btn.dataset.quickNav.split(':');
        switchTab(tab);
        if (tab === 'gudang' && sub) setGdSub(sub);
        if (tab === 'hutang' && sub) setHtSub(sub);
      });
    });

    // Transaksi sub-tabs & pills (auto-pair Dompet -> Metode + haptic)
    $$('[data-tx-sub]').forEach((b) => b.addEventListener('click', () => { haptic(8); setTxSub(b.dataset.txSub); }));
    $$('#txDompetPills [data-dompet]').forEach((b) => {
      b.addEventListener('click', () => {
        haptic(8);
        state.txDompet = b.dataset.dompet;
        $$('#txDompetPills [data-dompet]').forEach((x) => x.classList.toggle('active', x === b));
        syncMetodeForDompet(b.dataset.dompet);
      });
    });
    $$('#txMetodePills [data-metode]').forEach((b) => {
      b.addEventListener('click', () => {
        haptic(8);
        state.txMetode = b.dataset.metode;
        $$('#txMetodePills [data-metode]').forEach((x) => x.classList.toggle('active', x === b));
      });
    });

    // Quick nominal chips (+10rb .. +500rb & Reset)
    $$('[data-add-nom]').forEach((chip) => {
      chip.addEventListener('click', () => {
        haptic(8);
        const cur = parseNumber($('#txNominal').value);
        const next = cur + Number(chip.dataset.addNom || 0);
        $('#txNominal').value = formatNumberInput(next);
      });
    });
    const clearNom = $('#btnClearNominal');
    if (clearNom) {
      clearNom.addEventListener('click', () => {
        haptic(8);
        $('#txNominal').value = '';
        $('#txNominal').focus();
      });
    }
    ['#txTanggal', '#txWaktu'].forEach((sel) => {
      const el = $(sel);
      if (el) el.addEventListener('change', updateTxDateTimeSummary);
    });

    // Smooth chart resize on orientation/viewport change
    let resizeTimer;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (state.activeTab === 'rekap') renderRekap();
      }, 180);
    });

    $('#txForm').addEventListener('submit', handleSubmitTransaksi);

    // Transaksi photo upload + kompresi + OCR
    const onTxPhotoPicked = async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const res = await compressImage(file, 1024, 0.72);
        state.txPhoto = res;
        $('#txPhotoPreview').src = res.base64;
        $('#txPhotoInfo').textContent = `Terkompres: ${res.sizeLabel}`;
        $('#txPhotoPreviewWrap').hidden = false;
        $('#btnScanOcr').hidden = false;
        $('#txOcrStatus').hidden = true;
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
    $('#txPhotoCamera').addEventListener('change', onTxPhotoPicked);
    $('#txPhotoGallery').addEventListener('change', onTxPhotoPicked);
    $('#btnRemoveTxPhoto').addEventListener('click', clearTxPhoto);
    $('#btnScanOcr').addEventListener('click', runOcrOnTxPhoto);

    // Riwayat filter
    ['#txSearchInput', '#txFilterMonth', '#txFilterTipe', '#txFilterDompet'].forEach((sel) => {
      $(sel).addEventListener('input', renderTxHistory);
      $(sel).addEventListener('change', renderTxHistory);
    });

    // Closing harian
    $('#closingPhysicalInput').addEventListener('input', updateClosingDiff);
    $('#closingForm').addEventListener('submit', handleSaveClosing);

    // Edit Tx
    $('#editTxForm').addEventListener('submit', handleSaveEditTx);

    // Gudang
    $$('[data-gd-sub]').forEach((b) => b.addEventListener('click', () => setGdSub(b.dataset.gdSub)));
    $('#btnAddBarang').addEventListener('click', () => openBarangModal());
    $('#gdSearchInput').addEventListener('input', renderGudangStok);
    $('#gdFilterKategori').addEventListener('change', renderGudangStok);
    $('#btnToggleLowOnly').addEventListener('click', () => {
      state.lowOnly = !state.lowOnly;
      renderGudang();
    });
    $('#gdLowStockChip').addEventListener('click', () => {
      state.lowOnly = !state.lowOnly;
      renderGudang();
    });
    $('#btnScanSearchSku').addEventListener('click', () => openBarcodeScanner('search'));
    $('#btnScanBarangSku').addEventListener('click', () => openBarcodeScanner('barang'));
    $('#btnCloseScanner').addEventListener('click', () => {
      stopBarcodeScanner();
      closeModal('modalScanner');
    });

    // Barang photo upload
    const onBrgPhotoPicked = async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const res = await compressImage(file, 900, 0.75);
        state.brgPhoto = res;
        $('#brgPhotoPreview').src = res.base64;
        $('#brgPhotoInfo').textContent = `Terkompres: ${res.sizeLabel}`;
        $('#brgPhotoPreviewWrap').hidden = false;
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
    $('#brgPhotoCamera').addEventListener('change', onBrgPhotoPicked);
    $('#brgPhotoGallery').addEventListener('change', onBrgPhotoPicked);
    $('#btnRemoveBrgPhoto').addEventListener('click', () => {
      state.brgPhoto = null;
      $('#brgPhotoPreviewWrap').hidden = true;
    });
    $('#barangForm').addEventListener('submit', handleSaveBarang);
    $('#btnDeleteBarang').addEventListener('click', handleDeleteBarang);

    // Mutasi Gudang
    $('#btnMutasiMasuk').addEventListener('click', () => openMutasiModal('Masuk'));
    $('#btnMutasiKeluar').addEventListener('click', () => openMutasiModal('Keluar'));
    $('#mutasiBarangSelect').addEventListener('change', updateMutasiPreview);
    $('#mutasiQty').addEventListener('input', updateMutasiPreview);
    $('#mutasiForm').addEventListener('submit', handleSaveMutasi);
    $('#mutasiFilterJenis').addEventListener('change', renderGudangMutasi);

    // Opname
    $('#opnameSearchInput').addEventListener('input', renderGudangOpname);
    $('#opnameList').addEventListener('input', (e) => {
      const inp = e.target.closest('[data-opname-id]');
      if (!inp) return;
      const id = inp.dataset.opnameId;
      const val = Math.max(0, Number(inp.value) || 0);
      state.opnameDraft[id] = val;
      const b = state.db.gudang.find((x) => x.id === id);
      if (b) {
        const diff = val - Number(b.stok);
        const diffEl = document.getElementById(`opDiff-${id}`);
        if (diffEl) {
          diffEl.textContent = diff === 0 ? '0' : (diff > 0 ? `+${diff}` : `${diff}`);
          diffEl.className = `opname-diff tabular ${diff > 0 ? 'plus' : (diff < 0 ? 'minus' : 'zero')}`;
        }
        const rowEl = inp.closest('.opname-row');
        if (rowEl) rowEl.classList.toggle('changed', diff !== 0);
      }
      const totalDiff = state.db.gudang.filter((x) => state.opnameDraft[x.id] !== undefined && Number(state.opnameDraft[x.id]) !== Number(x.stok)).length;
      $('#opnameDiffBadge').textContent = `${totalDiff} selisih`;
    });
    $('#btnResetOpname').addEventListener('click', () => {
      state.opnameDraft = {};
      renderGudangOpname();
    });
    $('#btnSaveOpname').addEventListener('click', handleSaveOpname);

    // Hutang & Piutang
    $$('[data-ht-sub]').forEach((b) => b.addEventListener('click', () => setHtSub(b.dataset.htSub)));
    $('#btnAddHutang').addEventListener('click', () => openHutangModal());
    $('#htFilterStatus').addEventListener('change', renderHutang);
    $$('[data-ht-jenis]').forEach((b) => b.addEventListener('click', () => setHtFormJenis(b.dataset.htJenis)));
    $('#hutangForm').addEventListener('submit', handleSaveHutang);
    $('#btnDeleteHutang').addEventListener('click', handleDeleteHutang);
    $$('[data-sdompet]').forEach((b) => {
      b.addEventListener('click', () => {
        state.settleDompet = b.dataset.sdompet;
        $$('[data-sdompet]').forEach((x) => x.classList.toggle('active', x === b));
      });
    });
    $('#settleForm').addEventListener('submit', handleConfirmSettle);

    // Rekap
    $('#rekapBulan').addEventListener('change', renderRekap);
    $('#rekapTahun').addEventListener('change', renderRekap);
    $$('[data-bd-mode]').forEach((b) => {
      b.addEventListener('click', () => {
        state.breakdownMode = b.dataset.bdMode;
        $$('[data-bd-mode]').forEach((x) => x.classList.toggle('active', x === b));
        renderRekap();
      });
    });
    $('#btnExportExcel').addEventListener('click', exportMonthlyExcel);
    $('#btnUnlockOwnerFromRekap').addEventListener('click', () => {
      requestOwnerPin(() => {
        setRole('owner');
        showToast('Akses Owner terbuka!', 'success');
      });
    });

    // Settings
    $('#btnSwitchOwner').addEventListener('click', () => {
      requestOwnerPin(() => {
        setRole('owner');
        showToast('Beralih ke mode Owner.', 'success');
      });
    });
    $('#btnSwitchAdmin').addEventListener('click', () => {
      setRole('admin');
      showToast('Beralih ke mode Admin / Kasir.', 'info');
    });
    $('#btnSaveOwnerPin').addEventListener('click', () => {
      const p = $('#newOwnerPin').value.trim();
      if (!/^\d{4,6}$/.test(p)) {
        showToast('PIN harus berupa 4 sampai 6 digit angka.', 'error');
        return;
      }
      state.settings.ownerPin = p;
      saveSettingsLocal();
      $('#newOwnerPin').value = '';
      showToast('PIN Owner berhasil diperbarui!', 'success');
    });
    $('#templateFileInput').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      handleTemplateUpload(file);
      e.target.value = '';
    });
    $('#btnDownloadSampleTemplate').addEventListener('click', downloadSampleTemplate);
    $('#btnTestConn').addEventListener('click', async () => {
      const url = $('#settingWebAppUrl').value.trim();
      if (!url) {
        showToast('Isi URL Web App Apps Script terlebih dahulu.', 'info');
        return;
      }
      const prevUrl = state.settings.webAppUrl;
      const prevTok = state.settings.apiToken;
      const btn = $('#btnTestConn');
      btn.disabled = true;
      btn.textContent = 'Menguji...';
      try {
        state.settings.webAppUrl = url;
        state.settings.apiToken = $('#settingApiToken').value.trim();
        const res = await apiGet('ping');
        const label = res && res.app ? `${res.app} v${res.version || ''}`.trim() : 'KasToko';
        showToast(`Koneksi sukses! (${label})`, 'success');
      } catch (err) {
        showToast(`Tes koneksi gagal: ${err.message}`, 'error');
      } finally {
        state.settings.webAppUrl = prevUrl;
        state.settings.apiToken = prevTok;
        btn.disabled = false;
        btn.textContent = 'Tes Koneksi';
      }
    });
    $('#btnSaveSettings').addEventListener('click', async () => {
      state.settings.storeName = $('#settingStoreName').value.trim() || 'Toko Berkah Jaya';
      state.settings.webAppUrl = $('#settingWebAppUrl').value.trim();
      state.settings.apiToken = $('#settingApiToken').value.trim();
      saveSettingsLocal();
      renderHeader();
      if (isOnlineMode()) {
        await syncFromBackend(false);
      } else {
        loadLocalState();
        renderAll();
        showToast('Pengaturan disimpan (Mode Demo aktif).', 'success');
      }
    });
    $('#btnSaveSaldoAwal').addEventListener('click', async () => {
      if (!isOwner()) return;
      const updates = {
        Cash: parseNumber($('#saCash').value),
        Bank: parseNumber($('#saBank').value),
        QRIS: parseNumber($('#saQris').value)
      };
      try {
        for (const d of state.db.dompet) {
          if (updates[d.kode] !== undefined) {
            d.saldo_awal = updates[d.kode];
            if (isOnlineMode()) await apiPost('updateDompet', d);
          }
        }
        saveDemoDb();
        renderAll();
        showToast('Saldo awal dompet diperbarui!', 'success');
      } catch (err) {
        showToast(`Gagal update saldo: ${err.message}`, 'error');
      }
    });
    $('#btnResetDemo').addEventListener('click', async () => {
      const ok = await confirmDialog('Reset Data Demo?', 'Seluruh data demo lokal akan dikembalikan ke kondisi awal.', 'Reset Data', true);
      if (!ok) return;
      state.db = createDemoData();
      state.opnameDraft = {};
      saveDemoDb();
      renderAll();
      showToast('Data demo direset ke kondisi awal.', 'success');
    });

    // PIN form
    $('#pinForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const entered = $('#pinInput').value.trim();
      if (entered === String(state.settings.ownerPin || '1234')) {
        $('#pinError').hidden = true;
        closeModal('modalPin');
        const cb = state.pendingPinAction;
        state.pendingPinAction = null;
        if (typeof cb === 'function') cb();
      } else {
        $('#pinError').hidden = false;
      }
    });

    // Event delegation untuk tombol dinamis (edit/delete/photo/settle)
    document.body.addEventListener('click', (e) => {
      const photoBtn = e.target.closest('[data-view-photo]');
      if (photoBtn) {
        $('#photoModalImg').src = photoBtn.dataset.viewPhoto;
        $('#photoModalTitle').textContent = photoBtn.dataset.photoTitle || 'Lampiran Foto';
        openModal('modalPhoto');
        return;
      }
      const editTxBtn = e.target.closest('[data-edit-tx]');
      if (editTxBtn) { openEditTxModal(editTxBtn.dataset.editTx); return; }

      const delTxBtn = e.target.closest('[data-del-tx]');
      if (delTxBtn) { handleDeleteTx(delTxBtn.dataset.delTx); return; }

      const editBrgBtn = e.target.closest('[data-edit-brg]');
      if (editBrgBtn) { openBarangModal(editBrgBtn.dataset.editBrg); return; }

      const editHtBtn = e.target.closest('[data-edit-ht]');
      if (editHtBtn) { openHutangModal(editHtBtn.dataset.editHt); return; }

      const settleHtBtn = e.target.closest('[data-settle-ht]');
      if (settleHtBtn) { openSettleModal(settleHtBtn.dataset.settleHt); return; }
    });
  }

  // ==========================================================================
  // INIT
  // ==========================================================================
  function init() {
    loadLocalState();
    populateRekapFilters();
    bindEvents();
    setupPwaInstall();
    registerServiceWorker();
    renderAll();

    if (isOnlineMode()) {
      syncFromBackend(true);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
