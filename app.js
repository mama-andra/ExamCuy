// ============================================================================
// KONFIGURASI BACKEND GOOGLE APPS SCRIPT (WAJIB DIISI URL .../exec ANDA)
// ============================================================================
var GAS_API_URL = 'https://script.google.com/macros/s/AKfycbw5ebZAEFXKgluAUIl-0DA2udYn1BY7EU7YCM1-xBJIq8P7Mpa9JRQXZWennwkJ5A/exec';
/* ==========================================================================
   * ExamCuy - js.html
   * Frontend Controller (Zero Nested Template Literals, In-Memory Cache)
   * ========================================================================== */

var STORAGE_TOKEN_KEY = 'examcuy_session_token_v1';
var STORAGE_QUIZ_DRAFT_KEY = 'examcuy_quiz_draft_v1';

var APP = {
  token: '',
  user: null,
  config: { namaAplikasi: 'ExamCuy', subjudulAplikasi: 'Latihan Soal Pilihan Ganda' },
  activeRoleView: '', // 'student' | 'admin'
  studentTab: 'home', // 'home' | 'history'
  adminTab: 'ai',     // 'ai' | 'soal' | 'mapel' | 'users' | 'history'
  resultReturnTo: 'studentHome', // 'studentHome' | 'studentHistory' | 'adminHistory'

  // Pilihan Beranda Siswa
  selectedKelas: '',
  selectedMapelId: '',
  selectedJenisUjian: 'Ganjil',
  selectedJumlahSoal: 10,
  selectedMode: 'Latihan',

  // Sesi Pengerjaan Soal Aktif
  quiz: null, // { info, questions, index, answers: { idSoal: origKey } }

  // Data Hasil / Review Aktif
  currentResult: null,
  resultFilter: 'all', // 'all' | 'wrong' | 'correct'

  // State AI PDF Generator & Gemini Web Hybrid
  aiSubMode: 'web',   // 'web' | 'api'
  pdfFile: null,      // { fileName, base64Data }
  aiAnalysis: null,   // hasil tahap 1
  aiPreview: [],      // hasil tahap 2 / paste web (pratinjau yang bisa diedit/hapus)

  // Client-Side In-Memory Cache (Perpindahan menu instan 0 detik)
  cache: {
    studentBootstrap: null,
    studentHistory: {},
    adminSubjects: null,
    adminQuestions: {},
    adminUsers: {},
    adminHistory: {}
  }
};

/* ==========================================================================
 * UTILITIES: ESCAPE HTML, TOAST, LOADING, GAS PROMISE WRAPPER
 * ========================================================================== */

function escHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateShort(isoStr) {
  if (!isoStr) return '-';
  var d = new Date(isoStr);
  if (isNaN(d.getTime())) return String(isoStr);
  var months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  var hh = d.getHours() < 10 ? '0' + d.getHours() : String(d.getHours());
  var mm = d.getMinutes() < 10 ? '0' + d.getMinutes() : String(d.getMinutes());
  return d.getDate() + ' ' + months[d.getMonth()] + ' ' + d.getFullYear() + ', ' + hh + ':' + mm;
}

var toastTimer = null;
function showToast(msg, type) {
  var el = document.getElementById('toast');
  var txt = document.getElementById('toastText');
  el.className = 'toast ' + (type || 'info');
  txt.textContent = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(function () {
    el.classList.add('hidden');
  }, 3600);
}

function showLoading(title, sub) {
  document.getElementById('loadingText').textContent = title || 'Memuat data...';
  document.getElementById('loadingSub').textContent = sub || 'Mohon tunggu sebentar';
  document.getElementById('loadingOverlay').classList.remove('hidden');
}

function hideLoading() {
  document.getElementById('loadingOverlay').classList.add('hidden');
}

function callServer(fnName, args, onSuccess, onError) {
  if (!GAS_API_URL || GAS_API_URL.indexOf('GANTI_DENGAN_URL') === 0 || GAS_API_URL.indexOf('https://script.google.com/') !== 0) {
    var cfgErr = 'GAS_API_URL di file app.js belum diisi dengan URL Web App Apps Script (https://script.google.com/macros/s/.../exec).';
    if (onError) onError(cfgErr);
    else { hideLoading(); showToast(cfgErr, 'error'); }
    return;
  }

  fetch(GAS_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ fn: fnName, args: args || [] }),
    redirect: 'follow'
  })
    .then(function (resp) {
      if (!resp.ok) {
        throw new Error('Server mengembalikan HTTP ' + resp.status);
      }
      return resp.json();
    })
    .then(function (envelope) {
      if (!envelope || envelope.ok === false) {
        var msg = (envelope && envelope.error) ? envelope.error : 'Terjadi kesalahan pada server.';
        if (msg.indexOf('AUTH_EXPIRED') >= 0) {
          clearSessionAndShowLogin('Sesi Anda telah berakhir. Silakan login kembali.');
          return;
        }
        if (onError) onError(msg);
        else { hideLoading(); showToast(msg, 'error'); }
        return;
      }
      if (onSuccess) onSuccess(envelope.data);
    })
  ['catch'](function (err) {
    var msg = (err && err.message) ? err.message : 'Gagal terhubung ke server Google Apps Script.';
    if (msg.indexOf('AUTH_EXPIRED') >= 0) {
      clearSessionAndShowLogin('Sesi Anda telah berakhir. Silakan login kembali.');
      return;
    }
    if (onError) onError(msg);
    else { hideLoading(); showToast(msg, 'error'); }
  });
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('/sw.js')['catch'](function () { });
  });
}

function clearAllCache() {
  APP.cache = {
    studentBootstrap: null,
    studentHistory: {},
    adminSubjects: null,
    adminQuestions: {},
    adminUsers: {},
    adminHistory: {}
  };
}

/* ==========================================================================
 * INISIALISASI & AUTENTIKASI SATU PINTU
 * ========================================================================== */

window.addEventListener('DOMContentLoaded', function () {
  document.addEventListener('click', function (ev) {
    var wrap = document.querySelector('.nav-more-wrap');
    if (wrap && !wrap.contains(ev.target)) {
      closeAdminOverflow();
    }
  });

  var savedToken = '';
  try {
    savedToken = localStorage.getItem(STORAGE_TOKEN_KEY) || '';
  } catch (e) {
    savedToken = '';
  }

  if (savedToken) {
    showLoading('Memverifikasi sesi...', 'Menghubungkan ke ExamCuy');
    callServer('verifySession', [savedToken], function (res) {
      hideLoading();
      if (res && res.config) applyAppConfig(res.config);
      if (res && res.ok && res.user) {
        APP.token = savedToken;
        APP.user = res.user;
        enterAuthenticatedApp();
      } else {
        clearSessionAndShowLogin('');
      }
    }, function () {
      hideLoading();
      clearSessionAndShowLogin('');
    });
  } else {
    showOnlyView('viewLogin');
  }
});

function applyAppConfig(cfg) {
  if (!cfg) return;
  APP.config = cfg;
  var name = cfg.namaAplikasi || 'ExamCuy';
  var sub = cfg.subjudulAplikasi || 'Latihan Soal Pilihan Ganda';
  document.getElementById('loginAppName').textContent = name;
  document.getElementById('loginAppSub').textContent = sub;
  document.getElementById('headerAppName').textContent = name;
}

function handleLoginSubmit(ev) {
  ev.preventDefault();
  var uname = document.getElementById('loginUsername').value.trim();
  var pin = document.getElementById('loginPin').value.trim();
  if (!uname || !pin) {
    showToast('Username dan PIN wajib diisi.', 'error');
    return;
  }

  showLoading('Memeriksa akun...', 'Memvalidasi kredensial');
  callServer('loginUser', [uname, pin], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Login gagal.', 'error');
      return;
    }
    APP.token = res.token;
    APP.user = res.user;
    if (res.config) applyAppConfig(res.config);
    try {
      localStorage.setItem(STORAGE_TOKEN_KEY, res.token);
    } catch (e) { }

    document.getElementById('loginPin').value = '';
    clearAllCache();
    showToast('Selamat datang, ' + res.user.namaLengkap + '!', 'success');
    enterAuthenticatedApp();
  });
}

function handleLogout() {
  showConfirmDialog({
    title: 'Keluar Akun',
    message: 'Yakin ingin keluar dari akun ini?',
    confirmText: 'Ya, Keluar',
    variant: 'danger',
    onConfirm: function () {
      clearSessionAndShowLogin('Anda telah keluar dari akun.');
    }
  });
}

function saveQuizDraft() {
  if (!APP.quiz || !APP.user || !APP.user.id) return;
  try {
    localStorage.setItem(STORAGE_QUIZ_DRAFT_KEY, JSON.stringify({
      userId: APP.user.id,
      quiz: APP.quiz,
      savedAt: new Date().getTime()
    }));
  } catch (e) { }
}

function loadQuizDraftForUser(userId) {
  if (!userId) return null;
  try {
    var raw = localStorage.getItem(STORAGE_QUIZ_DRAFT_KEY);
    if (!raw) return null;
    var parsed = JSON.parse(raw);
    if (!parsed || String(parsed.userId) !== String(userId)) return null;
    if (!parsed.quiz || !Array.isArray(parsed.quiz.questions) || parsed.quiz.questions.length === 0) return null;
    return parsed.quiz;
  } catch (e) {
    return null;
  }
}

function clearQuizDraft() {
  try {
    localStorage.removeItem(STORAGE_QUIZ_DRAFT_KEY);
  } catch (e) { }
}

window.addEventListener('beforeunload', function (ev) {
  if (APP.quiz && APP.quiz.questions && APP.quiz.questions.length > 0) {
    ev.preventDefault();
    ev.returnValue = '';
  }
});

function clearSessionAndShowLogin(toastMsg) {
  APP.token = '';
  APP.user = null;
  APP.quiz = null;
  clearQuizDraft();
  clearAllCache();
  try {
    localStorage.removeItem(STORAGE_TOKEN_KEY);
  } catch (e) { }
  document.getElementById('appHeader').classList.add('hidden');
  document.getElementById('studentNav').classList.add('hidden');
  document.getElementById('adminNav').classList.add('hidden');
  document.getElementById('adminPreviewBanner').classList.add('hidden');
  showOnlyView('viewLogin');
  if (toastMsg) showToast(toastMsg, 'info');
}

function showOnlyView(viewId) {
  var views = ['viewLogin', 'viewStudent', 'viewQuiz', 'viewResult', 'viewAdmin'];
  for (var i = 0; i < views.length; i++) {
    var el = document.getElementById(views[i]);
    if (!el) continue;
    if (views[i] === viewId) el.classList.remove('hidden');
    else el.classList.add('hidden');
  }
  window.scrollTo(0, 0);
}

function enterAuthenticatedApp() {
  document.getElementById('appHeader').classList.remove('hidden');
  document.getElementById('headerUserInfo').textContent =
    APP.user.namaLengkap + ' (' + (APP.user.kelas || APP.user.peran) + ')';

  if (APP.user.peran === 'Admin') {
    switchToAdminView();
  } else {
    var draftQuiz = loadQuizDraftForUser(APP.user.id);
    if (draftQuiz) {
      APP.quiz = draftQuiz;
      APP.activeRoleView = 'student';
      APP.resultReturnTo = 'studentHome';
      if (draftQuiz.info) {
        APP.selectedMapelId = draftQuiz.info.idMapel || '';
        APP.selectedJenisUjian = draftQuiz.info.jenisUjian || 'Ganjil';
        APP.selectedMode = draftQuiz.info.mode || 'Latihan';
        APP.selectedJumlahSoal = draftQuiz.info.totalSoal || draftQuiz.questions.length;
      }
      document.getElementById('appHeader').classList.add('hidden');
      document.getElementById('studentNav').classList.add('hidden');
      document.getElementById('adminNav').classList.add('hidden');
      showOnlyView('viewQuiz');
      renderQuizQuestion();
      showToast('Sesi latihan sebelumnya dipulihkan otomatis!', 'info');
      return;
    }
    switchToStudentView(false);
  }
}

function switchToStudentView(isAdminPreview) {
  APP.activeRoleView = 'student';
  document.getElementById('adminNav').classList.add('hidden');
  document.getElementById('studentNav').classList.remove('hidden');
  if (isAdminPreview) {
    document.getElementById('adminPreviewBanner').classList.remove('hidden');
  } else {
    document.getElementById('adminPreviewBanner').classList.add('hidden');
  }
  showOnlyView('viewStudent');
  setStudentTab('home');
}

function switchToStudentPreview() {
  switchToStudentView(true);
}

function switchToAdminView() {
  APP.activeRoleView = 'admin';
  document.getElementById('studentNav').classList.add('hidden');
  document.getElementById('adminPreviewBanner').classList.add('hidden');
  document.getElementById('adminNav').classList.remove('hidden');
  showOnlyView('viewAdmin');
  setAdminTab(APP.adminTab || 'ai');
}

function refreshCurrentView() {
  if (APP.activeRoleView === 'student') {
    if (APP.studentTab === 'home') {
      APP.cache.studentBootstrap = null;
      loadStudentBootstrap(true);
    } else {
      APP.cache.studentHistory = {};
      loadStudentHistory(1, true);
    }
    return;
  }
  if (APP.activeRoleView === 'admin') {
    if (APP.adminTab === 'ai' || APP.adminTab === 'mapel') {
      APP.cache.adminSubjects = null;
      loadAdminSubjects(true);
    } else if (APP.adminTab === 'soal') {
      APP.cache.adminQuestions = {};
      loadAdminQuestions(1, true);
    } else if (APP.adminTab === 'users') {
      APP.cache.adminUsers = {};
      loadAdminUsers(1, true);
    } else if (APP.adminTab === 'history') {
      APP.cache.adminHistory = {};
      loadAdminHistory(1, true);
    }
  }
}

/* ==========================================================================
 * MODUL SISWA: BERANDA, PILIH MAPEL/UJIAN/JUMLAH & RIWAYAT SAYA
 * ========================================================================== */

function setStudentTab(tab) {
  APP.studentTab = tab;
  document.getElementById('stabHome').classList.toggle('active', tab === 'home');
  document.getElementById('stabHistory').classList.toggle('active', tab === 'history');
  document.getElementById('studentHomePane').classList.toggle('hidden', tab !== 'home');
  document.getElementById('studentHistoryPane').classList.toggle('hidden', tab !== 'history');

  if (tab === 'home') {
    loadStudentBootstrap(false);
  } else {
    populateStudentHistoryMapelFilter();
    loadStudentHistory(1, false);
  }
}

function loadStudentBootstrap(forceRefresh) {
  if (!forceRefresh && APP.cache.studentBootstrap) {
    renderStudentBootstrap(APP.cache.studentBootstrap);
    return;
  }
  showLoading('Memuat daftar mata pelajaran...', 'Menyiapkan bank soal terbaru');
  callServer('getStudentBootstrap', [APP.token], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal memuat data.', 'error');
      return;
    }
    APP.cache.studentBootstrap = res;
    renderStudentBootstrap(res);
  });
}

function renderStudentBootstrap(data) {
  var stats = data.stats || {};
  document.getElementById('statMySessions').textContent = stats.riwayatSaya || 0;
  document.getElementById('statMyAvg').textContent = stats.rataRataSaya || 0;

  var subjects = data.subjects || [];
  var emptyEl = document.getElementById('studentEmptyMapel');
  var cfgArea = document.getElementById('studentConfigArea');
  var classSel = document.getElementById('studentClassSelect');
  var mapelSel = document.getElementById('studentSubjectSelect');

  if (subjects.length === 0) {
    classSel.innerHTML = '<option value="">-</option>';
    mapelSel.innerHTML = '<option value="">-</option>';
    emptyEl.classList.remove('hidden');
    cfgArea.classList.add('hidden');
    return;
  }

  emptyEl.classList.add('hidden');

  // Kumpulkan daftar unik Kelas/Jenjang dari mata pelajaran aktif
  var classList = [];
  var classSeen = {};
  for (var i = 0; i < subjects.length; i++) {
    var kl = String(subjects[i].jenjangKelas || 'Umum').trim() || 'Umum';
    if (!classSeen[kl]) {
      classSeen[kl] = true;
      classList.push(kl);
    }
  }

  if (APP.selectedKelas !== '' && !classSeen[APP.selectedKelas]) {
    APP.selectedKelas = '';
  }

  var classOpts = '<option value="">Semua Kelas</option>';
  for (var c = 0; c < classList.length; c++) {
    classOpts += '<option value="' + escHtml(classList[c]) + '">' + escHtml(classList[c]) + '</option>';
  }
  classSel.innerHTML = classOpts;
  classSel.value = APP.selectedKelas;

  renderStudentSubjectDropdown();
}

function renderStudentSubjectDropdown() {
  var data = APP.cache.studentBootstrap;
  var subjects = (data && data.subjects) ? data.subjects : [];
  var filtered = [];
  for (var i = 0; i < subjects.length; i++) {
    var kl = String(subjects[i].jenjangKelas || 'Umum').trim() || 'Umum';
    if (!APP.selectedKelas || kl === APP.selectedKelas) {
      filtered.push(subjects[i]);
    }
  }

  var mapelSel = document.getElementById('studentSubjectSelect');
  var cfgArea = document.getElementById('studentConfigArea');
  if (filtered.length === 0) {
    mapelSel.innerHTML = '<option value="">Tidak ada mapel</option>';
    cfgArea.classList.add('hidden');
    return;
  }

  var foundSelected = false;
  for (var f = 0; f < filtered.length; f++) {
    if (filtered[f].id === APP.selectedMapelId) {
      foundSelected = true;
      break;
    }
  }
  if (!foundSelected) {
    APP.selectedMapelId = filtered[0].id;
  }

  var mapelOpts = '';
  for (var j = 0; j < filtered.length; j++) {
    var s = filtered[j];
    var lbl = s.nama + (APP.selectedKelas ? '' : (' (' + (s.jenjangKelas || '-') + ')'));
    mapelOpts += '<option value="' + escHtml(s.id) + '">' + escHtml(lbl) + '</option>';
  }
  mapelSel.innerHTML = mapelOpts;
  mapelSel.value = APP.selectedMapelId;

  cfgArea.classList.remove('hidden');
  renderStudentConfigOptions();
}

function onStudentClassChange() {
  APP.selectedKelas = document.getElementById('studentClassSelect').value;
  renderStudentSubjectDropdown();
}

function onStudentSubjectChange() {
  APP.selectedMapelId = document.getElementById('studentSubjectSelect').value;
  renderStudentConfigOptions();
}

function getSelectedSubjectObj() {
  var data = APP.cache.studentBootstrap;
  if (!data || !data.subjects) return null;
  for (var i = 0; i < data.subjects.length; i++) {
    if (data.subjects[i].id === APP.selectedMapelId) return data.subjects[i];
  }
  return null;
}

function renderStudentConfigOptions() {
  var sub = getSelectedSubjectObj();
  if (!sub) return;

  var examTypes = [
    { key: 'Ganjil', label: 'Semester Ganjil', count: sub.countGanjil },
    { key: 'Genap', label: 'Semester Genap', count: sub.countGenap },
    { key: 'Ujian Akhir', label: 'Ujian Akhir', count: sub.countUjianAkhir }
  ];

  // Jika pilihan jenis ujian saat ini stoknya 0, pindah otomatis ke yang ada stoknya
  var curStock = 0;
  for (var e = 0; e < examTypes.length; e++) {
    if (examTypes[e].key === APP.selectedJenisUjian) curStock = examTypes[e].count;
  }
  if (curStock === 0) {
    for (var k = 0; k < examTypes.length; k++) {
      if (examTypes[k].count > 0) {
        APP.selectedJenisUjian = examTypes[k].key;
        curStock = examTypes[k].count;
        break;
      }
    }
  }

  var examSel = document.getElementById('studentExamTypeSelect');
  var examHtml = '';
  for (var i = 0; i < examTypes.length; i++) {
    var et = examTypes[i];
    var dis = et.count === 0 ? ' disabled' : '';
    examHtml += '<option value="' + escHtml(et.key) + '"' + dis + '>' +
      escHtml(et.label) + '</option>';
  }
  examSel.innerHTML = examHtml;
  examSel.value = APP.selectedJenisUjian;

  // Dropdown Mode Pengerjaan
  var modeWrap = document.getElementById('studentModeWrap');
  var modeSel = document.getElementById('studentModeSelect');
  if (sub.izinkanPilihMode) {
    modeWrap.classList.remove('hidden');
    if (APP.selectedMode !== 'Latihan' && APP.selectedMode !== 'Ulangan') {
      APP.selectedMode = sub.modeDefault || 'Latihan';
    }
    modeSel.value = APP.selectedMode;
  } else {
    modeWrap.classList.add('hidden');
    APP.selectedMode = sub.modeDefault || 'Latihan';
  }

  // Jumlah Soal: Pilihan Cepat (hanya 35 & 45) + Input Manual (> 50 didukung)
  var countChoices = [35, 45];
  if (curStock > 0 && APP.selectedJumlahSoal > curStock) {
    APP.selectedJumlahSoal = curStock;
  }
  if (curStock > 0 && APP.selectedJumlahSoal <= 0) {
    APP.selectedJumlahSoal = Math.min(35, curStock);
  }

  var countHtml = '';
  for (var c = 0; c < countChoices.length; c++) {
    var val = countChoices[c];
    var lbl = val + ' Soal';
    var disabledCount = (curStock === 0) || (val > curStock);
    var selCls = (APP.selectedJumlahSoal === val && curStock > 0) ? ' selected' : '';
    countHtml += '<button type="button" class="chip' + selCls + '"' + (disabledCount ? ' disabled' : '') +
      ' onclick="selectStudentCount(' + val + ')">' + lbl + '</button>';
  }
  document.getElementById('studentCountChips').innerHTML = countHtml;

  // Sinkronkan kotak Input Manual
  var manualInput = document.getElementById('studentCountInput');
  manualInput.disabled = (curStock === 0);
  manualInput.max = curStock > 0 ? curStock : 1;
  if (curStock === 0) {
    manualInput.value = '';
    document.getElementById('studentCountMaxHint').textContent = 'Stok soal belum tersedia';
  } else {
    manualInput.value = APP.selectedJumlahSoal === 0 ? curStock : APP.selectedJumlahSoal;
    document.getElementById('studentCountMaxHint').textContent = 'Maksimal ' + curStock + ' soal tersedia (bisa ketik > 50)';
  }

  document.getElementById('btnStartPractice').disabled = (curStock === 0);
}

function onStudentExamTypeChange() {
  APP.selectedJenisUjian = document.getElementById('studentExamTypeSelect').value;
  renderStudentConfigOptions();
}

function onStudentModeChange() {
  APP.selectedMode = document.getElementById('studentModeSelect').value;
}

function selectStudentCount(val) {
  APP.selectedJumlahSoal = val;
  renderStudentConfigOptions();
}

function onManualCountInput() {
  var sub = getSelectedSubjectObj();
  if (!sub) return;
  var curStock = APP.selectedJenisUjian === 'Ganjil' ? sub.countGanjil : (APP.selectedJenisUjian === 'Genap' ? sub.countGenap : sub.countUjianAkhir);
  var rawVal = parseInt(document.getElementById('studentCountInput').value, 10);
  if (isNaN(rawVal) || rawVal < 1) {
    APP.selectedJumlahSoal = 1;
  } else if (curStock > 0 && rawVal > curStock) {
    APP.selectedJumlahSoal = curStock;
    document.getElementById('studentCountInput').value = curStock;
    showToast('Maksimal soal tersedia untuk pilihan ini adalah ' + curStock + ' soal.', 'info');
  } else {
    APP.selectedJumlahSoal = rawVal;
  }

  // Perbarui highlight chip tanpa mereset fokus input manual
  var chips = document.querySelectorAll('#studentCountChips .chip');
  var chipVals = [35, 45];
  for (var i = 0; i < chips.length; i++) {
    var isMatch = (chipVals[i] === APP.selectedJumlahSoal);
    chips[i].classList.toggle('selected', isMatch);
  }
}

function handleStartPractice() {
  var sub = getSelectedSubjectObj();
  var targetMapelId = (sub && sub.id) ? sub.id : APP.selectedMapelId;
  if (!targetMapelId) {
    showToast('Pilih mata pelajaran terlebih dahulu.', 'error');
    return;
  }
  showLoading('Menyiapkan soal latihan...', 'Memilih variasi soal terbaik untuk Anda');
  callServer('startPracticeSession', [APP.token, {
    idMapel: targetMapelId,
    jenisUjian: APP.selectedJenisUjian,
    jumlahSoal: APP.selectedJumlahSoal,
    mode: APP.selectedMode
  }], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal memulai latihan.', 'error');
      return;
    }
    APP.quiz = {
      info: res.sessionInfo,
      questions: res.questions || [],
      index: 0,
      answers: {}
    };
    APP.resultReturnTo = 'studentHome';
    saveQuizDraft();
    document.getElementById('appHeader').classList.add('hidden');
    document.getElementById('studentNav').classList.add('hidden');
    showOnlyView('viewQuiz');
    renderQuizQuestion();
    if (res.sessionInfo.soalBaruCount > 0) {
      showToast(res.sessionInfo.soalBaruCount + ' soal segar belum pernah dikerjakan siap dimulai!', 'info');
    }
  });
}

function handleRetryPractice() {
  if (APP.currentResult && APP.currentResult.idMapel) {
    APP.selectedMapelId = APP.currentResult.idMapel;
    APP.selectedJenisUjian = APP.currentResult.jenisUjian || 'Ganjil';
    APP.selectedMode = APP.currentResult.mode || 'Latihan';
    APP.selectedJumlahSoal = APP.currentResult.jumlahSoal || 10;
  }
  handleStartPractice();
}

/* ==========================================================================
 * LAYAR PENGERJAAN SOAL (TANPA TIMER)
 * ========================================================================== */

function renderQuizQuestion() {
  if (!APP.quiz || !APP.quiz.questions.length) return;
  var q = APP.quiz.questions[APP.quiz.index];
  var total = APP.quiz.questions.length;
  var curNum = APP.quiz.index + 1;

  document.getElementById('quizHeaderMapel').textContent = APP.quiz.info.namaMapel;
  document.getElementById('quizHeaderSub').textContent =
    APP.quiz.info.jenisUjian + ' \u2022 Mode ' + APP.quiz.info.mode;
  document.getElementById('quizCounterBadge').textContent = curNum + ' / ' + total;
  document.getElementById('quizProgressFill').style.width = Math.round((curNum / total) * 100) + '%';

  var answeredCount = Object.keys(APP.quiz.answers).length;
  document.getElementById('quizAnsweredLabel').textContent = answeredCount + '/' + total + ' Terjawab';

  // Badges
  var levelCls = q.levelKognitif === 'HOTS' ? 'badge-rose' : (q.levelKognitif === 'MOTS' ? 'badge-amber' : 'badge-emerald');
  var badgesHtml =
    '<span class="badge ' + levelCls + '">' + escHtml(q.levelKognitif) + '</span>' +
    '<span class="badge badge-slate">' + escHtml(q.semester) + '</span>' +
    (q.gayaSoal ? '<span class="badge badge-navy">' + escHtml(q.gayaSoal) + '</span>' : '') +
    (q.materi ? '<span class="badge badge-slate">' + escHtml(q.materi) + '</span>' : '');
  document.getElementById('quizMetaBadges').innerHTML = badgesHtml;

  // Stimulus Bacaan
  var stimBox = document.getElementById('quizStimulusBox');
  if (q.stimulusTeks) {
    document.getElementById('quizStimulusText').textContent = q.stimulusTeks;
    stimBox.classList.remove('hidden');
  } else {
    stimBox.classList.add('hidden');
  }

  // Gambar Opsional
  var imgEl = document.getElementById('quizImage');
  if (q.urlGambar) {
    imgEl.src = q.urlGambar;
    imgEl.classList.remove('hidden');
  } else {
    imgEl.removeAttribute('src');
    imgEl.classList.add('hidden');
  }

  document.getElementById('quizQuestionText').textContent = q.pertanyaan;

  // Render Pilihan Jawaban (urutan sudah diacak oleh backend)
  var letters = ['A', 'B', 'C', 'D', 'E'];
  var pickedOrig = APP.quiz.answers[q.id] || '';
  var optHtml = '';
  for (var i = 0; i < q.options.length; i++) {
    var opt = q.options[i];
    var isPicked = (pickedOrig === opt.origKey);
    optHtml += '<button type="button" class="option-btn' + (isPicked ? ' selected' : '') + '" onclick="pickQuizOption(\'' + escHtml(q.id) + '\', \'' + escHtml(opt.origKey) + '\')">' +
      '<span class="option-letter">' + letters[i] + '</span>' +
      '<span>' + escHtml(opt.text) + '</span>' +
      '</button>';
  }
  document.getElementById('quizOptionList').innerHTML = optHtml;

  document.getElementById('btnQuizPrev').disabled = (APP.quiz.index === 0);
  var nextBtn = document.getElementById('btnQuizNext');
  if (APP.quiz.index === total - 1) {
    nextBtn.textContent = 'Kumpulkan';
    nextBtn.className = 'btn btn-emerald btn-sm';
  } else {
    nextBtn.textContent = 'Selanjutnya';
    nextBtn.className = 'btn btn-primary btn-sm';
  }
}

function pickQuizOption(idSoal, origKey) {
  if (!APP.quiz) return;
  APP.quiz.answers[idSoal] = origKey;
  saveQuizDraft();
  renderQuizQuestion();
}

function goQuizDelta(delta) {
  if (!APP.quiz) return;
  var target = APP.quiz.index + delta;
  if (target < 0 || target >= APP.quiz.questions.length) return;
  APP.quiz.index = target;
  saveQuizDraft();
  renderQuizQuestion();
  window.scrollTo(0, 0);
}

function jumpToQuizIndex(idx) {
  if (!APP.quiz) return;
  APP.quiz.index = idx;
  saveQuizDraft();
  closeModal();
  renderQuizQuestion();
  window.scrollTo(0, 0);
}

function openQuizMapModal() {
  if (!APP.quiz) return;
  var total = APP.quiz.questions.length;
  var html = '<p style="font-size:12px;color:#64748B;margin:0 0 12px;">Hijau = sudah dijawab &bull; Navy = sedang dibuka</p><div class="num-grid">';
  for (var i = 0; i < total; i++) {
    var q = APP.quiz.questions[i];
    var cls = 'num-cell';
    if (i === APP.quiz.index) cls += ' current';
    else if (APP.quiz.answers[q.id]) cls += ' answered';
    html += '<button type="button" class="' + cls + '" onclick="jumpToQuizIndex(' + i + ')">' + (i + 1) + '</button>';
  }
  html += '</div>';
  openModal('Peta Nomor Soal', html, '<button type="button" class="btn btn-emerald btn-block" onclick="closeModal(); confirmSubmitQuiz();">Kumpulkan Jawaban</button>');
}

function handleQuizNextOrSubmit() {
  if (!APP.quiz) return;
  if (APP.quiz.index < APP.quiz.questions.length - 1) {
    goQuizDelta(1);
  } else {
    confirmSubmitQuiz();
  }
}

function confirmSubmitQuiz() {
  if (!APP.quiz) return;
  var total = APP.quiz.questions.length;
  var answered = Object.keys(APP.quiz.answers).length;
  var msg = answered < total
    ? ('Masih ada ' + (total - answered) + ' soal yang belum dijawab. Tetap kumpulkan sekarang?')
    : 'Semua soal sudah terjawab. Kumpulkan jawaban sekarang?';

  showConfirmDialog({
    title: 'Kumpulkan Jawaban?',
    message: msg,
    confirmText: 'Ya, Kumpulkan',
    variant: 'emerald',
    onConfirm: function () {
      executeSubmitQuiz();
    }
  });
}

function executeSubmitQuiz() {
  if (!APP.quiz) return;
  var total = APP.quiz.questions.length;
  var payloadAnswers = [];
  for (var i = 0; i < total; i++) {
    var q = APP.quiz.questions[i];
    payloadAnswers.push({
      idSoal: q.id,
      selectedOrigKey: APP.quiz.answers[q.id] || ''
    });
  }

  showLoading('Menilai jawaban Anda...', 'Menyimpan riwayat & menyiapkan pembahasan');
  callServer('submitPracticeSession', [APP.token, {
    idMapel: APP.quiz.info.idMapel,
    jenisUjian: APP.quiz.info.jenisUjian,
    mode: APP.quiz.info.mode,
    answers: payloadAnswers
  }], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal mengirim jawaban.', 'error');
      return;
    }
    APP.quiz = null;
    clearQuizDraft();
    APP.cache.studentBootstrap = null;
    APP.cache.studentHistory = {};
    APP.cache.adminHistory = {};
    APP.currentResult = res.result;
    APP.resultFilter = 'all';

    document.getElementById('appHeader').classList.remove('hidden');
    showOnlyView('viewResult');
    renderResultScreen(res.result, false);
  });
}

function confirmExitQuiz() {
  showConfirmDialog({
    title: 'Keluar dari Latihan?',
    message: 'Jawaban sementara Anda tidak akan disimpan jika keluar sekarang.',
    confirmText: 'Ya, Keluar',
    variant: 'danger',
    onConfirm: function () {
      APP.quiz = null;
      clearQuizDraft();
      document.getElementById('appHeader').classList.remove('hidden');
      document.getElementById('studentNav').classList.remove('hidden');
      showOnlyView('viewStudent');
    }
  });
}

/* ==========================================================================
 * LAYAR HASIL, CATATAN MATERI LEMAH & PEMBAHASAN RINCI 3 BAGIAN
 * ========================================================================== */

function renderResultScreen(res, isFromHistory) {
  document.getElementById('resSessionLabel').textContent =
    res.namaMapel + ' \u2022 ' + res.jenisUjian + ' (' + res.mode + ')';

  var scoreEl = document.getElementById('resScoreVal');
  scoreEl.textContent = res.skor;
  scoreEl.className = 'score-number ' + (res.skor >= 80 ? 'high' : (res.skor >= 60 ? 'mid' : 'low'));

  var pred = res.skor >= 85 ? 'Sangat Baik! Pertahankan!' : (res.skor >= 70 ? 'Baik! Tingkatkan lagi ya.' : 'Perlu Latihan Lagi — Yuk baca pembahasannya!');
  document.getElementById('resPredicate').textContent = pred;

  var metaSub = formatDateShort(res.tanggalWaktu);
  if (res.namaSiswa) metaSub = res.namaSiswa + (res.kelas ? ' (' + res.kelas + ')' : '') + ' \u2022 ' + metaSub;
  document.getElementById('resMetaSub').textContent = metaSub;

  document.getElementById('resCorrectVal').textContent = res.jumlahBenar;
  document.getElementById('resWrongVal').textContent = res.jumlahSalah;
  document.getElementById('resTotalVal').textContent = res.jumlahSoal;

  // Catatan Materi Lemah
  var weakBox = document.getElementById('resWeakTopicsBox');
  if (res.materiLemah && res.materiLemah.length > 0) {
    var wHtml = '';
    for (var w = 0; w < res.materiLemah.length; w++) {
      wHtml += '<span class="badge badge-amber">' + escHtml(res.materiLemah[w]) + '</span>';
    }
    document.getElementById('resWeakTopicsList').innerHTML = wHtml;
    weakBox.classList.remove('hidden');
  } else {
    weakBox.classList.add('hidden');
  }

  // Tombol retry disembunyikan jika Admin membuka riwayat siswa
  document.getElementById('btnRetrySame').classList.toggle('hidden', APP.resultReturnTo === 'adminHistory');

  // Mode Ulangan vs Mode Latihan
  var hasReview = (res.review && res.review.length > 0);
  document.getElementById('resExamHiddenNote').classList.toggle('hidden', hasReview);
  document.getElementById('resReviewSection').classList.toggle('hidden', !hasReview);

  if (hasReview) {
    renderResultReviewList();
  }
}

function setResultFilter(filterKey) {
  APP.resultFilter = filterKey;
  renderResultReviewList();
}

function renderResultReviewList() {
  var res = APP.currentResult;
  if (!res || !res.review) return;

  var allCount = res.review.length;
  var wrongCount = 0;
  var rightCount = 0;
  for (var i = 0; i < allCount; i++) {
    if (res.review[i].isCorrect) rightCount++;
    else wrongCount++;
  }

  var filters = [
    { key: 'all', label: 'Semua (' + allCount + ')' },
    { key: 'wrong', label: 'Salah Saja (' + wrongCount + ')' },
    { key: 'correct', label: 'Benar (' + rightCount + ')' }
  ];
  var fHtml = '';
  for (var f = 0; f < filters.length; f++) {
    var fl = filters[f];
    fHtml += '<button type="button" class="chip' + (APP.resultFilter === fl.key ? ' selected' : '') +
      '" onclick="setResultFilter(\'' + fl.key + '\')">' + fl.label + '</button>';
  }
  document.getElementById('resFilterChips').innerHTML = fHtml;

  var html = '';
  for (var j = 0; j < res.review.length; j++) {
    var item = res.review[j];
    if (APP.resultFilter === 'wrong' && item.isCorrect) continue;
    if (APP.resultFilter === 'correct' && !item.isCorrect) continue;

    var statusBadge = item.isCorrect
      ? '<span class="badge badge-emerald">Benar</span>'
      : '<span class="badge badge-rose">Salah</span>';
    var cardCls = item.isCorrect ? 'review-card correct' : 'review-card wrong';
    var expId = 'expBox_' + j;
    var autoOpen = !item.isCorrect; // Jawaban SALAH langsung terbuka otomatis!

    html += '<div class="' + cardCls + '">' +
      '<div class="meta-badges">' +
      '<span class="badge badge-slate">No. ' + item.nomor + '</span>' +
      statusBadge +
      '<span class="badge badge-navy">' + escHtml(item.levelKognitif) + '</span>' +
      (item.materi ? '<span class="badge badge-slate">' + escHtml(item.materi) + '</span>' : '') +
      '</div>' +
      (item.stimulusTeks ? '<div class="stimulus-box"><div class="stimulus-label">Bacaan / Stimulus</div>' + escHtml(item.stimulusTeks) + '</div>' : '') +
      (item.urlGambar ? '<img class="question-img" src="' + escHtml(item.urlGambar) + '" alt="Gambar Soal">' : '') +
      '<div style="font-weight:600;color:#0F172A;font-size:14px;line-height:1.55;white-space:pre-line;">' + escHtml(item.pertanyaan) + '</div>' +
      '<div class="answer-compare">' +
      '<div><strong style="color:' + (item.isCorrect ? '#059669' : '#DC2626') + ';">Jawaban Kamu:</strong> ' +
      (item.selectedKey ? (escHtml(item.selectedKey) + '. ' + escHtml(item.selectedText)) : 'Tidak dijawab') + '</div>' +
      (!item.isCorrect ? '<div><strong style="color:#059669;">Jawaban Benar:</strong> ' + escHtml(item.kunciJawaban) + '. ' + escHtml(item.kunciText) + '</div>' : '') +
      '</div>' +
      (autoOpen
        ? '<div class="explain-box"><div class="explain-box-title">Pembahasan Rinci</div>' + escHtml(item.pembahasan) + '</div>'
        : '<button type="button" class="explain-toggle" onclick="toggleExplainBox(\'' + expId + '\', this)">Lihat Pembahasan Rinci &#9662;</button>' +
        '<div id="' + expId + '" class="explain-box hidden"><div class="explain-box-title">Pembahasan Rinci</div>' + escHtml(item.pembahasan) + '</div>'
      ) +
      '</div>';
  }

  if (!html) {
    html = '<div class="empty-state">Tidak ada soal pada kategori filter ini.</div>';
  }
  document.getElementById('resReviewList').innerHTML = html;
}

function toggleExplainBox(elId, btn) {
  var el = document.getElementById(elId);
  if (!el) return;
  var isHidden = el.classList.contains('hidden');
  el.classList.toggle('hidden');
  btn.innerHTML = isHidden ? 'Sembunyikan Pembahasan &#9652;' : 'Lihat Pembahasan Rinci &#9662;';
}

function backFromResult() {
  if (APP.resultReturnTo === 'adminHistory') {
    switchToAdminView();
    setAdminTab('history');
  } else if (APP.resultReturnTo === 'studentHistory') {
    document.getElementById('studentNav').classList.remove('hidden');
    showOnlyView('viewStudent');
    setStudentTab('history');
  } else {
    document.getElementById('studentNav').classList.remove('hidden');
    showOnlyView('viewStudent');
    setStudentTab('home');
  }
}

/* ==========================================================================
 * RIWAYAT LATIHAN SISWA (CLOUD HISTORY + BUKA ULANG PEMBAHASAN)
 * ========================================================================== */

function populateStudentHistoryMapelFilter() {
  var sel = document.getElementById('studentHistoryMapelFilter');
  var cur = sel.value;
  var opts = '<option value="">Semua Mata Pelajaran</option>';
  var data = APP.cache.studentBootstrap;
  if (data && data.subjects) {
    for (var i = 0; i < data.subjects.length; i++) {
      var s = data.subjects[i];
      opts += '<option value="' + escHtml(s.id) + '">' + escHtml(s.nama) + '</option>';
    }
  }
  sel.innerHTML = opts;
  sel.value = cur;
}

function loadStudentHistory(page, forceRefresh) {
  var idMapel = document.getElementById('studentHistoryMapelFilter').value || '';
  var cacheKey = idMapel + '|' + page;
  if (!forceRefresh && APP.cache.studentHistory[cacheKey]) {
    renderStudentHistory(APP.cache.studentHistory[cacheKey]);
    return;
  }

  showLoading('Memuat riwayat latihan...', 'Mengambil data dari server');
  callServer('getStudentHistory', [APP.token, { idMapel: idMapel, page: page, pageSize: 10 }], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal memuat riwayat.', 'error');
      return;
    }
    APP.cache.studentHistory[cacheKey] = res;
    renderStudentHistory(res);
  });
}

function renderStudentHistory(res) {
  var el = document.getElementById('studentHistoryList');
  var items = res.items || [];
  if (items.length === 0) {
    el.innerHTML = '<div class="empty-state">Belum ada riwayat latihan tersimpan. Yuk mulai latihan pertama Anda!</div>';
    document.getElementById('studentHistoryPagination').classList.add('hidden');
    return;
  }

  var html = '';
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    var scoreCls = it.skor >= 80 ? 'badge-emerald' : (it.skor >= 60 ? 'badge-navy' : 'badge-rose');
    var canReview = (it.mode === 'Latihan');
    html += '<div class="data-row-card">' +
      '<div class="card-title-row" style="margin-bottom:6px;">' +
      '<div style="font-weight:700;color:#0F172A;font-size:14px;">' + escHtml(it.namaMapel) + '</div>' +
      '<span class="badge ' + scoreCls + '">Skor ' + it.skor + '</span>' +
      '</div>' +
      '<div class="meta-badges">' +
      '<span class="badge badge-slate">' + escHtml(it.jenisUjian) + '</span>' +
      '<span class="badge badge-slate">Mode ' + escHtml(it.mode) + '</span>' +
      '<span class="badge badge-slate">' + it.jumlahBenar + '/' + it.jumlahSoal + ' Benar</span>' +
      '</div>' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px;">' +
      '<span style="font-size:11px;color:#64748B;">' + escHtml(formatDateShort(it.tanggalWaktu)) + '</span>' +
      (canReview
        ? '<button type="button" class="btn btn-secondary btn-sm" onclick="openCloudSessionReview(\'' + escHtml(it.idSesi) + '\', \'studentHistory\')">Buka Pembahasan</button>'
        : '<span style="font-size:11px;color:#64748B;">Mode Ulangan</span>') +
      '</div>' +
      '</div>';
  }
  el.innerHTML = html;
  renderPaginationBar('studentHistoryPagination', res.pagination, 'loadStudentHistory');
}

function openCloudSessionReview(idSesi, returnTo) {
  showLoading('Membuka ulasan sesi...', 'Menyiapkan pembahasan rinci');
  callServer('getSessionReview', [APP.token, idSesi], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal membuka ulasan.', 'error');
      return;
    }
    APP.resultReturnTo = returnTo;
    APP.currentResult = res.result;
    APP.resultFilter = 'all';
    document.getElementById('studentNav').classList.add('hidden');
    document.getElementById('adminNav').classList.add('hidden');
    showOnlyView('viewResult');
    renderResultScreen(res.result, true);
  });
}

function renderPaginationBar(elId, pg, fnName) {
  var el = document.getElementById(elId);
  if (!pg || pg.total <= pg.pageSize) {
    el.classList.add('hidden');
    return;
  }
  el.classList.remove('hidden');
  var prevDis = pg.page <= 1 ? ' disabled' : '';
  var nextDis = pg.page >= pg.totalPages ? ' disabled' : '';
  el.innerHTML =
    '<button type="button" class="btn btn-secondary btn-sm"' + prevDis + ' onclick="' + fnName + '(' + (pg.page - 1) + ', false)">Sebelumnya</button>' +
    '<span class="pagination-info">Hal ' + pg.page + ' / ' + pg.totalPages + ' (' + pg.total + ')</span>' +
    '<button type="button" class="btn btn-secondary btn-sm"' + nextDis + ' onclick="' + fnName + '(' + (pg.page + 1) + ', false)">Berikutnya</button>';
}

/* ==========================================================================
 * PANEL ADMIN: NAVIGASI, OVERFLOW MENU & SUBJECTS
 * ========================================================================== */

function toggleAdminOverflow(ev) {
  ev.stopPropagation();
  document.getElementById('adminOverflowMenu').classList.toggle('hidden');
}

function closeAdminOverflow() {
  document.getElementById('adminOverflowMenu').classList.add('hidden');
}

function setAdminTab(tab) {
  APP.adminTab = tab;
  var tabIds = { ai: 'atabAi', soal: 'atabSoal', mapel: 'atabMapel', users: 'atabUsers' };
  var paneIds = { ai: 'adminPaneAi', soal: 'adminPaneSoal', mapel: 'adminPaneMapel', users: 'adminPaneUsers', history: 'adminPaneHistory' };

  for (var k in tabIds) {
    if (tabIds.hasOwnProperty(k)) {
      document.getElementById(tabIds[k]).classList.toggle('active', k === tab);
    }
  }
  document.getElementById('btnAdminMore').classList.toggle('active', tab === 'history');

  for (var p in paneIds) {
    if (paneIds.hasOwnProperty(p)) {
      document.getElementById(paneIds[p]).classList.toggle('hidden', p !== tab);
    }
  }

  // Pastikan daftar Mapel tersedia untuk filter di semua tab Admin
  ensureAdminSubjectsLoaded(function () {
    if (tab === 'mapel') {
      renderAdminSubjectList();
    } else if (tab === 'soal') {
      loadAdminQuestions(1, false);
    } else if (tab === 'users') {
      loadAdminUsers(1, false);
    } else if (tab === 'history') {
      loadAdminHistory(1, false);
    }
  });
}

function ensureAdminSubjectsLoaded(cb) {
  if (APP.cache.adminSubjects) {
    syncAdminMapelDropdowns();
    if (cb) cb();
    return;
  }
  loadAdminSubjects(false, cb);
}

function loadAdminSubjects(forceRefresh, cb) {
  if (!forceRefresh && APP.cache.adminSubjects) {
    syncAdminMapelDropdowns();
    renderAdminSubjectList();
    if (cb) cb();
    return;
  }
  showLoading('Memuat data admin...', 'Mengambil daftar mata pelajaran');
  callServer('adminGetSubjects', [APP.token], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal memuat mapel.', 'error');
      return;
    }
    APP.cache.adminSubjects = res;
    document.getElementById('aiKeyWarning').classList.toggle('hidden', !!res.hasGeminiKey);
    syncAdminMapelDropdowns();
    renderAdminSubjectList();
    if (cb) cb();
  });
}

function syncAdminMapelDropdowns() {
  var data = APP.cache.adminSubjects;
  var list = (data && data.subjects) ? data.subjects : [];
  var optFilter = '<option value="">Semua Mapel</option>';
  for (var i = 0; i < list.length; i++) {
    optFilter += '<option value="' + escHtml(list[i].id) + '">' + escHtml(list[i].nama) + '</option>';
  }
  var qSel = document.getElementById('qMapelFilter');
  var hSel = document.getElementById('hMapelFilter');
  var qVal = qSel.value;
  var hVal = hSel.value;
  qSel.innerHTML = optFilter;
  hSel.innerHTML = optFilter;
  qSel.value = qVal;
  hSel.value = hVal;

  // Isi dropdown Mapel Tujuan pada Mode Paste Gemini Web
  var webSel = document.getElementById('webTargetMapel');
  if (webSel) {
    var curWebVal = webSel.value;
    var wOpts = '';
    for (var w = 0; w < list.length; w++) {
      wOpts += '<option value="' + escHtml(list[w].id) + '">' + escHtml(list[w].nama) + ' (' + escHtml(list[w].jenjangKelas) + ')</option>';
    }
    wOpts += '<option value="__NEW__">+ Buat Mata Pelajaran Baru</option>';
    webSel.innerHTML = wOpts;
    if (curWebVal && webSel.querySelector('option[value="' + curWebVal + '"]')) {
      webSel.value = curWebVal;
    } else if (list.length > 0) {
      webSel.value = list[0].id;
    } else {
      webSel.value = '__NEW__';
    }
    toggleWebNewMapelFields();
  }
}

function renderAdminSubjectList() {
  var data = APP.cache.adminSubjects;
  var list = (data && data.subjects) ? data.subjects : [];
  var el = document.getElementById('adminSubjectList');
  if (list.length === 0) {
    el.innerHTML = '<div class="empty-state">Belum ada mata pelajaran. Klik "+ Mapel" untuk menambahkan.</div>';
    return;
  }

  var html = '';
  for (var i = 0; i < list.length; i++) {
    var s = list[i];
    var stBadge = s.statusAktif === 'Aktif' ? 'badge-emerald' : 'badge-rose';
    html += '<div class="data-row-card">' +
      '<div class="card-title-row" style="margin-bottom:6px;">' +
      '<div><div style="font-weight:700;color:#0F172A;">' + escHtml(s.nama) + '</div>' +
      '<div style="font-size:12px;color:#64748B;">' + escHtml(s.id) + ' &bull; ' + escHtml(s.jenjangKelas) + '</div></div>' +
      '<span class="badge ' + stBadge + '">' + escHtml(s.statusAktif) + '</span>' +
      '</div>' +
      '<div class="meta-badges">' +
      '<span class="badge badge-navy">Total ' + s.totalSoal + ' Soal</span>' +
      '<span class="badge badge-slate">Ganjil: ' + s.countGanjil + '</span>' +
      '<span class="badge badge-slate">Genap: ' + s.countGenap + '</span>' +
      '<span class="badge badge-slate">Default: ' + escHtml(s.modeDefault) + '</span>' +
      '<span class="badge badge-slate">' + s.jumlahOpsi + ' Opsi</span>' +
      '</div>' +
      '<div class="row-actions">' +
      '<button type="button" class="btn btn-secondary btn-sm" onclick="openSubjectModal(\'' + escHtml(s.id) + '\')">Edit Pengaturan</button>' +
      '<button type="button" class="btn btn-danger-soft btn-sm" onclick="confirmDeleteSubject(\'' + escHtml(s.id) + '\', \'' + escHtml(s.nama) + '\', ' + s.totalSoal + ')">Hapus</button>' +
      '</div>' +
      '</div>';
  }
  el.innerHTML = html;
}

function openSubjectModal(idMapel) {
  var existing = null;
  var list = (APP.cache.adminSubjects && APP.cache.adminSubjects.subjects) ? APP.cache.adminSubjects.subjects : [];
  if (idMapel) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === idMapel) { existing = list[i]; break; }
    }
  }
  var m = existing || { id: '', nama: '', jenjangKelas: 'SMP / Kelas VII', modeDefault: 'Latihan', izinkanPilihMode: 'Ya', jumlahOpsi: 4, statusAktif: 'Aktif' };

  var body =
    '<div class="form-group"><label class="form-label">Nama Mata Pelajaran</label>' +
    '<input id="mNama" class="form-input" type="text" value="' + escHtml(m.nama) + '" placeholder="Contoh: Matematika"></div>' +
    '<div class="form-group"><label class="form-label">Jenjang / Kelas</label>' +
    '<input id="mJenjang" class="form-input" type="text" value="' + escHtml(m.jenjangKelas) + '" placeholder="Contoh: SMP / Kelas VII"></div>' +
    '<div class="form-row-2">' +
    '<div class="form-group"><label class="form-label">Mode Default</label>' +
    '<select id="mModeDef" class="form-select">' +
    '<option value="Latihan"' + (m.modeDefault === 'Latihan' ? ' selected' : '') + '>Latihan (Ada Pembahasan)</option>' +
    '<option value="Ulangan"' + (m.modeDefault === 'Ulangan' ? ' selected' : '') + '>Ulangan (Skor Saja)</option>' +
    '</select></div>' +
    '<div class="form-group"><label class="form-label">Siswa Boleh Pilih Mode?</label>' +
    '<select id="mIzinMode" class="form-select">' +
    '<option value="Ya"' + (m.izinkanPilihMode === 'Ya' ? ' selected' : '') + '>Ya</option>' +
    '<option value="Tidak"' + (m.izinkanPilihMode === 'Tidak' ? ' selected' : '') + '>Tidak (Ikut Default)</option>' +
    '</select></div>' +
    '</div>' +
    '<div class="form-row-2">' +
    '<div class="form-group"><label class="form-label">Jumlah Opsi</label>' +
    '<select id="mOpsi" class="form-select">' +
    '<option value="4"' + (Number(m.jumlahOpsi) === 4 ? ' selected' : '') + '>4 Opsi (A–D)</option>' +
    '<option value="5"' + (Number(m.jumlahOpsi) === 5 ? ' selected' : '') + '>5 Opsi (A–E)</option>' +
    '</select></div>' +
    '<div class="form-group"><label class="form-label">Status</label>' +
    '<select id="mStatus" class="form-select">' +
    '<option value="Aktif"' + (m.statusAktif === 'Aktif' ? ' selected' : '') + '>Aktif</option>' +
    '<option value="Nonaktif"' + (m.statusAktif === 'Nonaktif' ? ' selected' : '') + '>Nonaktif</option>' +
    '</select></div>' +
    '</div>';

  var foot =
    '<button type="button" class="btn btn-secondary" style="flex:1;" onclick="closeModal()">Batal</button>' +
    '<button type="button" class="btn btn-primary" style="flex:2;" onclick="saveSubjectForm(\'' + escHtml(m.id) + '\')">Simpan</button>';
  openModal(existing ? 'Edit Mata Pelajaran' : 'Tambah Mata Pelajaran', body, foot);
}

function saveSubjectForm(editId) {
  var payload = {
    id: editId,
    nama: document.getElementById('mNama').value.trim(),
    jenjangKelas: document.getElementById('mJenjang').value.trim(),
    modeDefault: document.getElementById('mModeDef').value,
    izinkanPilihMode: document.getElementById('mIzinMode').value,
    jumlahOpsi: parseInt(document.getElementById('mOpsi').value, 10),
    statusAktif: document.getElementById('mStatus').value
  };
  showLoading('Menyimpan mata pelajaran...', '');
  callServer('adminSaveSubject', [APP.token, payload], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal menyimpan mapel.', 'error');
      return;
    }
    closeModal();
    APP.cache.adminSubjects = null;
    APP.cache.studentBootstrap = null;
    showToast(res.message, 'success');
    loadAdminSubjects(true);
  });
}

function confirmDeleteSubject(idMapel, namaMapel, totalSoal) {
  var msg = totalSoal > 0
    ? ('Mata pelajaran "' + namaMapel + '" masih memiliki ' + totalSoal + ' soal di Bank Soal. Menghapus mata pelajaran ini akan menghapus permanen seluruh ' + totalSoal + ' soal tersebut. Lanjutkan?')
    : ('Hapus permanen mata pelajaran "' + namaMapel + '"?');

  showConfirmDialog({
    title: 'Hapus Mata Pelajaran?',
    message: msg,
    confirmText: 'Ya, Hapus',
    variant: 'danger',
    onConfirm: function () {
      showLoading('Menghapus mata pelajaran...', '');
      callServer('adminDeleteSubject', [APP.token, idMapel], function (res) {
        hideLoading();
        if (!res || !res.ok) {
          showToast((res && res.message) ? res.message : 'Gagal menghapus mata pelajaran.', 'error');
          return;
        }
        APP.cache.adminSubjects = null;
        APP.cache.adminQuestions = {};
        APP.cache.studentBootstrap = null;
        showToast(res.message, 'success');
        loadAdminSubjects(true);
      });
    }
  });
}

/* ==========================================================================
 * PANEL ADMIN: AI PDF KISI-KISI GENERATOR (3 TAHAP)
 * ========================================================================== */

function handlePdfFileSelected(ev) {
  var file = ev.target.files && ev.target.files[0];
  if (!file) return;
  if (file.type !== 'application/pdf' && file.name.toLowerCase().indexOf('.pdf') === -1) {
    showToast('Hanya file berformat .PDF yang didukung.', 'error');
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    showToast('Ukuran PDF melebihi 5 MB. Kompres file terlebih dahulu.', 'error');
    return;
  }

  var reader = new FileReader();
  reader.onload = function (e) {
    var dataUrl = String(e.target.result || '');
    var idx = dataUrl.indexOf('base64,');
    var b64 = idx >= 0 ? dataUrl.substring(idx + 7) : dataUrl;
    APP.pdfFile = { fileName: file.name, base64Data: b64 };
    document.getElementById('pdfFileNameLabel').textContent = file.name + ' (' + Math.round(file.size / 1024) + ' KB)';
    document.getElementById('btnAnalyzePdf').disabled = false;
  };
  reader.readAsDataURL(file);
}

function handleAnalyzePdf() {
  if (!APP.pdfFile) {
    showToast('Pilih file PDF kisi-kisi terlebih dahulu.', 'error');
    return;
  }
  showLoading('Menganalisis PDF Kisi-Kisi...', 'Gemini AI sedang membaca tabel & indikator');
  callServer('adminAnalyzeKisiKisiPdf', [APP.token, APP.pdfFile], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal menganalisis PDF.', 'error');
      return;
    }
    APP.aiAnalysis = res.analysis;
    APP.aiPreview = [];
    document.getElementById('aiStep3Card').classList.add('hidden');
    renderAiStep2();
    showToast(res.analysis.indikatorList.length + ' indikator kisi-kisi berhasil diekstrak!', 'success');
  });
}

function renderAiStep2() {
  var an = APP.aiAnalysis;
  if (!an) return;

  document.getElementById('aiStep2Card').classList.remove('hidden');
  document.getElementById('aiDetectedSummary').textContent =
    an.namaMapel + ' \u2022 ' + an.jenjangKelas + ' \u2022 ' + an.indikatorList.length + ' indikator terbaca';

  // Dropdown Mapel Tujuan (cocokkan nama otomatis jika sudah ada di database)
  var subjects = (APP.cache.adminSubjects && APP.cache.adminSubjects.subjects) ? APP.cache.adminSubjects.subjects : [];
  var matchedId = '__NEW__';
  var opts = '<option value="__NEW__">+ Buat Mapel Baru: ' + escHtml(an.namaMapel) + '</option>';
  for (var i = 0; i < subjects.length; i++) {
    var s = subjects[i];
    if (s.nama.toLowerCase() === an.namaMapel.toLowerCase() || an.namaMapel.toLowerCase().indexOf(s.nama.toLowerCase()) >= 0) {
      matchedId = s.id;
    }
    opts += '<option value="' + escHtml(s.id) + '">' + escHtml(s.nama) + ' (' + escHtml(s.jenjangKelas) + ')</option>';
  }
  var sel = document.getElementById('aiTargetMapel');
  sel.innerHTML = opts;
  sel.value = matchedId;

  document.getElementById('aiNewMapelName').value = an.namaMapel;
  document.getElementById('aiNewMapelJenjang').value = an.jenjangKelas;
  document.getElementById('aiSemester').value = an.semester || 'Ganjil';
  document.getElementById('aiJumlahOpsi').value = String(an.jumlahOpsiSaran || 4);
  document.getElementById('aiJumlahSoal').value = String(Math.min(60, Math.max(1, an.indikatorList.length)));
  toggleNewMapelFields();

  // Render checklist indikator (default pilih semua agar 35-45 soal langsung tercakup)
  var html = '';
  for (var j = 0; j < an.indikatorList.length; j++) {
    var ind = an.indikatorList[j];
    html += '<label class="indicator-row">' +
      '<input type="checkbox" class="ai-ind-cb" data-idx="' + j + '" checked onchange="updateSelectedIndCount()">' +
      '<div style="flex:1;">' +
      '<div style="font-weight:700;color:#0F172A;">No.' + escHtml(ind.no) + ' \u2022 ' + escHtml(ind.materi) + ' <span class="badge badge-slate">' + escHtml(ind.levelKognitif) + '</span></div>' +
      '<div style="color:#475569;margin-top:2px;">' + escHtml(ind.indikator) + '</div>' +
      '</div>' +
      '</label>';
  }
  document.getElementById('aiIndicatorList').innerHTML = html;
  updateSelectedIndCount();
}

function toggleNewMapelFields() {
  var isNew = (document.getElementById('aiTargetMapel').value === '__NEW__');
  document.getElementById('aiNewMapelWrap').classList.toggle('hidden', !isNew);
}

function selectAllIndicators(checked) {
  var cbs = document.querySelectorAll('.ai-ind-cb');
  for (var i = 0; i < cbs.length; i++) cbs[i].checked = checked;
  updateSelectedIndCount();
}

function selectIndicatorRange(startIdx, endExclusive) {
  var cbs = document.querySelectorAll('.ai-ind-cb');
  for (var i = 0; i < cbs.length; i++) {
    cbs[i].checked = (i >= startIdx && i < endExclusive);
  }
  updateSelectedIndCount();
}

function updateSelectedIndCount() {
  var cbs = document.querySelectorAll('.ai-ind-cb');
  var cnt = 0;
  for (var i = 0; i < cbs.length; i++) {
    if (cbs[i].checked) cnt++;
  }
  document.getElementById('aiSelectedIndCount').textContent = cnt;
}

function setAiSubMode(mode) {
  APP.aiSubMode = mode;
  document.getElementById('btnSubModeWeb').classList.toggle('selected', mode === 'web');
  document.getElementById('btnSubModeApi').classList.toggle('selected', mode === 'api');
  document.getElementById('aiSubPaneWeb').classList.toggle('hidden', mode !== 'web');
  document.getElementById('aiSubPaneApi').classList.toggle('hidden', mode !== 'api');
}

function toggleWebNewMapelFields() {
  var isNew = (document.getElementById('webTargetMapel').value === '__NEW__');
  document.getElementById('webNewMapelWrap').classList.toggle('hidden', !isNew);
}

function getWebTargetMeta() {
  var idMapel = document.getElementById('webTargetMapel').value;
  var nama = document.getElementById('webNewMapelName').value.trim();
  var jenjang = document.getElementById('webNewMapelJenjang').value.trim();
  if (idMapel !== '__NEW__') {
    var list = (APP.cache.adminSubjects && APP.cache.adminSubjects.subjects) ? APP.cache.adminSubjects.subjects : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === idMapel) {
        nama = list[i].nama;
        jenjang = list[i].jenjangKelas;
        break;
      }
    }
  }
  return { idMapel: idMapel, namaMapel: nama || 'Mata Pelajaran', jenjangKelas: jenjang || 'SMP / Kelas VII' };
}

function copyGeminiWebPrompt() {
  var meta = getWebTargetMeta();
  var semester = document.getElementById('webSemester').value;
  var jumlahOpsi = parseInt(document.getElementById('webJumlahOpsi').value, 10) || 4;
  var gaya = document.getElementById('webGayaSoal').value;
  var jumlah = parseInt(document.getElementById('webJumlahSoal').value, 10) || 45;

  if (meta.idMapel && meta.idMapel !== '__NEW__') {
    showLoading('Menyiapkan prompt anti-kembar...', 'Memeriksa soal yang sudah ada di Bank Soal');
    callServer('adminGetExistingQuestionSnippets', [APP.token, meta.idMapel, semester], function (res) {
      hideLoading();
      var snippets = (res && res.ok && res.snippets) ? res.snippets : [];
      var totalEx = (res && res.totalExisting) ? res.totalExisting : 0;
      buildAndCopyGeminiWebPrompt(meta, semester, jumlahOpsi, gaya, jumlah, snippets, totalEx);
    }, function () {
      hideLoading();
      buildAndCopyGeminiWebPrompt(meta, semester, jumlahOpsi, gaya, jumlah, [], 0);
    });
  } else {
    buildAndCopyGeminiWebPrompt(meta, semester, jumlahOpsi, gaya, jumlah, [], 0);
  }
}

function buildAndCopyGeminiWebPrompt(meta, semester, jumlahOpsi, gaya, jumlah, snippets, totalExisting) {
  var opsiRule = jumlahOpsi === 5
    ? 'Setiap soal wajib memiliki 5 opsi (opsiA sampai opsiE) dan kunciJawaban A/B/C/D/E.'
    : 'Setiap soal wajib memiliki 4 opsi (opsiA sampai opsiD), kosongkan opsiE (""), dan kunciJawaban A/B/C/D.';

  var lines = [
    'Saya melampirkan file PDF Kisi-Kisi Soal.',
    'Tolong buatkan TEPAT ' + jumlah + ' butir soal pilihan ganda lengkap untuk:',
    '- Mata Pelajaran: ' + meta.namaMapel,
    '- Jenjang/Kelas: ' + meta.jenjangKelas,
    '- Semester: ' + semester,
    '- Gaya Pertanyaan: ' + gaya + ' (buat bervariasi antara Konsep, Studi Kasus, Analisis, dan Pengecualian agar tidak monoton)',
    '',
    'Aturan wajib:',
    '1. Pastikan seluruh materi/indikator pada PDF kisi-kisi terwakili merata.',
    '2. Jika soal membutuhkan teks bacaan, pantun, dialog, atau studi kasus, tulis teks lengkapnya di field "stimulusTeks" (jika tidak perlu isi "").',
    '3. ' + opsiRule,
    '4. Field "pembahasan" WAJIB rinci dengan 3 bagian: "1. Penjelasan Konsep & Alasan Benar: ...\\n2. Kenapa Pilihan Lain Salah: ...\\n3. Tips Ingatan: ..."',
    '5. Keluarkan HANYA 1 blok kode JSON valid tanpa teks pengantar agar bisa langsung di-paste ke aplikasi ExamCuy, dengan struktur:',
    '{"questions":[{"nomorKisiKisi":"1","materi":"...","indikator":"...","levelKognitif":"LOTS|MOTS|HOTS","gayaSoal":"Konsep|Studi Kasus|Analisis|Pengecualian","stimulusTeks":"","pertanyaan":"...","opsiA":"...","opsiB":"...","opsiC":"...","opsiD":"...","opsiE":"","kunciJawaban":"A","pembahasan":"1. ...\\n2. ...\\n3. ..."}]}'
  ];

  if (snippets && snippets.length > 0) {
    lines.push('');
    lines.push('DAFTAR SOAL LAMA DI BANK SOAL (' + totalExisting + ' soal sudah ada — DILARANG MEMBUAT SOAL YANG SAMA ATAU MIRIP! WAJIB UBAH GAYA PERTANYAAN, CERITA STIMULUS, DAN SUDUT PANDANGNYA):');
    for (var i = 0; i < snippets.length; i++) {
      lines.push(snippets[i]);
    }
  }

  var promptText = lines.join('\n');
  var okMsg = snippets && snippets.length > 0
    ? ('Prompt anti-kembar disalin! (' + snippets.length + ' soal lama ikut disertakan sebagai pencegah duplikat)')
    : 'Prompt berhasil disalin! Silakan tempel di gemini.google.com bersama PDF kisi-kisi Anda.';

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(promptText).then(function () {
      showToast(okMsg, 'success');
    }, function () {
      fallbackCopyText(promptText, okMsg);
    });
  } else {
    fallbackCopyText(promptText, okMsg);
  }
}

function fallbackCopyText(txt, okMsg) {
  var ta = document.createElement('textarea');
  ta.value = txt;
  document.body.appendChild(ta);
  ta.select();
  try {
    var copied = document.execCommand('copy');
    document.body.removeChild(ta);
    if (copied) {
      showToast(okMsg || 'Prompt berhasil disalin! Tempel di gemini.google.com bersama PDF Anda.', 'success');
      return;
    }
  } catch (e) {
    document.body.removeChild(ta);
  }

  // Jika clipboard otomatis diblokir browser setelah panggilan async, tampilkan modal siap salin manual
  var body = '<p class="form-hint" style="margin-top:0;">Ketuk kotak di bawah lalu Pilih Semua &amp; Salin untuk ditempel ke gemini.google.com:</p>' +
    '<textarea class="form-textarea" style="min-height:200px;font-size:12px;" readonly onclick="this.select()">' + escHtml(txt) + '</textarea>';
  openModal('Salin Prompt Gemini Web', body, '<button type="button" class="btn btn-primary btn-block" onclick="closeModal()">Selesai</button>');
}

function handleParseGeminiWebPaste() {
  var raw = document.getElementById('webPasteInput').value.trim();
  if (!raw) {
    showToast('Tempel hasil jawaban dari Gemini Web terlebih dahulu.', 'error');
    return;
  }

  var jumlahOpsi = parseInt(document.getElementById('webJumlahOpsi').value, 10) || 4;
  var parsedList = tryParseJsonQuestions(raw, jumlahOpsi);
  if (!parsedList || parsedList.length === 0) {
    parsedList = tryParsePlainTextQuestions(raw, jumlahOpsi);
  }

  if (!parsedList || parsedList.length === 0) {
    showToast('Format tidak dikenali. Gunakan tombol "Salin Prompt" atau pastikan format bernomor (1. ... A. ... B. ...).', 'error');
    return;
  }

  APP.aiPreview = parsedList;
  renderAiStep3Preview();
  document.getElementById('aiStep3Card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  checkPreviewDuplicates(parsedList.length + ' soal berhasil diproses ke Pratinjau!');
}

function normalizeParsedQuestionObj(q, idx, jumlahOpsi) {
  if (!q || typeof q !== 'object') return null;
  var pert = String(q.pertanyaan || '').trim();
  var oa = String(q.opsiA || '').trim();
  var ob = String(q.opsiB || '').trim();
  var oc = String(q.opsiC || '').trim();
  var od = String(q.opsiD || '').trim();
  var oe = jumlahOpsi === 5 ? String(q.opsiE || '').trim() : '';
  if (!pert || !oa || !ob || !oc || !od) return null;

  var kunci = String(q.kunciJawaban || 'A').trim().toUpperCase().charAt(0);
  if (['A', 'B', 'C', 'D', 'E'].indexOf(kunci) === -1) kunci = 'A';
  if (kunci === 'E' && !oe) kunci = 'A';

  var lv = String(q.levelKognitif || 'MOTS').toUpperCase();
  if (['LOTS', 'MOTS', 'HOTS'].indexOf(lv) === -1) lv = 'MOTS';

  return {
    nomorKisiKisi: String(q.nomorKisiKisi || (idx + 1)),
    materi: String(q.materi || 'Materi Kisi-Kisi').trim(),
    indikator: String(q.indikator || '').trim(),
    levelKognitif: lv,
    gayaSoal: String(q.gayaSoal || 'Konsep').trim(),
    stimulusTeks: String(q.stimulusTeks || '').trim(),
    pertanyaan: pert,
    urlGambar: '',
    opsiA: oa, opsiB: ob, opsiC: oc, opsiD: od, opsiE: oe,
    kunciJawaban: kunci,
    pembahasan: String(q.pembahasan || '').trim()
  };
}

function escapeNewlinesInsideJsonStrings(text) {
  var out = '';
  var inStr = false;
  var escaped = false;
  for (var i = 0; i < text.length; i++) {
    var ch = text.charAt(i);
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      out += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      out += ch;
      continue;
    }
    if (inStr && ch === '\n') {
      out += '\\n';
      continue;
    }
    if (inStr && ch === '\r') {
      continue;
    }
    out += ch;
  }
  return out;
}

function safeParseJsonObject(str) {
  var s = String(str || '').replace(/,\s*([}\]])/g, '$1').trim();
  try {
    return JSON.parse(s);
  } catch (e1) {
    try {
      return JSON.parse(escapeNewlinesInsideJsonStrings(s));
    } catch (e2) {
      return null;
    }
  }
}

/**
 * Parser JSON Tahan Banting:
 * 1. Coba parse blok JSON penuh.
 * 2. Jika terpotong di awal/akhir atau ada 1 objek rusak, ekstrak setiap objek soal
 *    { ... } satu per satu secara independen agar soal yang utuh tetap masuk Pratinjau.
 */
function tryParseJsonQuestions(raw, jumlahOpsi) {
  var cleaned = raw.replace(/^\x60\x60\x60json\s*/i, '').replace(/^\x60\x60\x60\s*/i, '').replace(/\s*\x60\x60\x60$/i, '').trim();
  if (cleaned.indexOf('"pertanyaan"') === -1 && cleaned.indexOf('"opsiA"') === -1) {
    return null;
  }

  // Percobaan 1: Parse JSON penuh
  var firstBrace = cleaned.indexOf('{');
  var firstBracket = cleaned.indexOf('[');
  var candidate = cleaned;
  if (firstBracket >= 0 && (firstBrace === -1 || firstBracket < firstBrace)) {
    var lastBracket = cleaned.lastIndexOf(']');
    if (lastBracket > firstBracket) candidate = cleaned.substring(firstBracket, lastBracket + 1);
  } else if (firstBrace >= 0) {
    var lastBrace = cleaned.lastIndexOf('}');
    if (lastBrace > firstBrace) candidate = cleaned.substring(firstBrace, lastBrace + 1);
  }

  var fullObj = safeParseJsonObject(candidate);
  if (fullObj) {
    var fullArr = Array.isArray(fullObj) ? fullObj : (Array.isArray(fullObj.questions) ? fullObj.questions : [fullObj]);
    var fullOut = [];
    for (var i = 0; i < fullArr.length; i++) {
      var normFull = normalizeParsedQuestionObj(fullArr[i], i, jumlahOpsi);
      if (normFull) fullOut.push(normFull);
    }
    if (fullOut.length > 0) return fullOut;
  }

  // Percobaan 2 (Fallback Tahan Banting): Ekstrak setiap objek soal { ... } satu per satu
  var extracted = [];
  var inStr = false;
  var escaped = false;
  var startIdx = -1;
  var depth = 0;

  for (var p = 0; p < cleaned.length; p++) {
    var ch = cleaned.charAt(p);
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inStr && ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;

    if (ch === '{') {
      // Deteksi apakah ini pembuka wrapper {"questions":[...]} atau objek soal langsung
      var lookAhead = cleaned.substring(p, Math.min(cleaned.length, p + 80));
      if (depth === 0 && /^\{\s*"questions"\s*:/i.test(lookAhead)) {
        continue;
      }
      if (depth === 0) startIdx = p;
      depth++;
    } else if (ch === '}' && depth > 0) {
      depth--;
      if (depth === 0 && startIdx >= 0) {
        var sliceStr = cleaned.substring(startIdx, p + 1);
        if (sliceStr.indexOf('"pertanyaan"') >= 0) {
          var qObj = safeParseJsonObject(sliceStr);
          var norm = normalizeParsedQuestionObj(qObj, extracted.length, jumlahOpsi);
          if (norm) extracted.push(norm);
        }
        startIdx = -1;
      }
    }
  }

  return extracted.length > 0 ? extracted : null;
}

function tryParsePlainTextQuestions(raw, jumlahOpsi) {
  var lines = raw.split(/\r?\n/);
  var out = [];
  var cur = null;
  var sharedStimulus = '';
  var collectingStimulus = false;

  function flushCurrent() {
    if (!cur) return;
    if (cur.pertanyaan && cur.opsiA && cur.opsiB && cur.opsiC && cur.opsiD) {
      if (!cur.pembahasan) cur.pembahasan = 'Pembahasan belum disertakan.';
      out.push(cur);
    }
    cur = null;
  }

  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line) continue;

    // Deteksi pengantar bacaan untuk soal berikutnya
    if (/^(Bacalah|Perhatikan|Cermati)\s+(kutipan|teks|pantun|dialog|paragraf|cerita)/i.test(line)) {
      flushCurrent();
      sharedStimulus = line;
      collectingStimulus = true;
      continue;
    }

    // Deteksi nomor soal: "1. ..." atau "1) ..."
    var qMatch = line.match(/^(\d{1,3})[\.\)]\s+(.+)$/);
    if (qMatch) {
      flushCurrent();
      collectingStimulus = false;
      cur = {
        nomorKisiKisi: qMatch[1],
        materi: 'Materi Kisi-Kisi',
        indikator: '',
        levelKognitif: 'MOTS',
        gayaSoal: 'Konsep',
        stimulusTeks: sharedStimulus,
        pertanyaan: qMatch[2].trim(),
        urlGambar: '',
        opsiA: '', opsiB: '', opsiC: '', opsiD: '', opsiE: '',
        kunciJawaban: 'A',
        pembahasan: ''
      };
      sharedStimulus = '';
      continue;
    }

    if (collectingStimulus && !cur) {
      sharedStimulus += (sharedStimulus ? '\n' : '') + line;
      continue;
    }

    if (!cur) continue;

    var optMatch = line.match(/^([A-E])[\.\)]\s+(.+)$/i);
    if (optMatch) {
      var letter = optMatch[1].toUpperCase();
      var optTxt = optMatch[2].trim();
      if (letter === 'A') cur.opsiA = optTxt;
      else if (letter === 'B') cur.opsiB = optTxt;
      else if (letter === 'C') cur.opsiC = optTxt;
      else if (letter === 'D') cur.opsiD = optTxt;
      else if (letter === 'E' && jumlahOpsi === 5) cur.opsiE = optTxt;
      continue;
    }

    var keyMatch = line.match(/^(?:Kunci(?:\s+Jawaban)?|Jawaban)\s*:\s*([A-E])/i);
    if (keyMatch) {
      cur.kunciJawaban = keyMatch[1].toUpperCase();
      continue;
    }

    var expMatch = line.match(/^Pembahasan\s*:\s*(.*)$/i);
    if (expMatch) {
      cur.pembahasan = expMatch[1].trim();
      continue;
    }

    // Lanjutan teks pertanyaan atau pembahasan
    if (cur.pembahasan) {
      cur.pembahasan += '\n' + line;
    } else if (!cur.opsiA) {
      cur.pertanyaan += '\n' + line;
    }
  }
  flushCurrent();
  return out;
}

function handleGenerateAiQuestions() {
  if (!APP.aiAnalysis) return;
  var cbs = document.querySelectorAll('.ai-ind-cb');
  var selected = [];
  for (var i = 0; i < cbs.length; i++) {
    if (cbs[i].checked) {
      var idx = parseInt(cbs[i].getAttribute('data-idx'), 10);
      selected.push(APP.aiAnalysis.indikatorList[idx]);
    }
  }
  if (selected.length === 0) {
    showToast('Pilih minimal 1 indikator kisi-kisi.', 'error');
    return;
  }

  var idMapel = document.getElementById('aiTargetMapel').value;
  var namaMapel = document.getElementById('aiNewMapelName').value.trim();
  var jenjang = document.getElementById('aiNewMapelJenjang').value.trim();
  if (idMapel !== '__NEW__') {
    var list = (APP.cache.adminSubjects && APP.cache.adminSubjects.subjects) ? APP.cache.adminSubjects.subjects : [];
    for (var s = 0; s < list.length; s++) {
      if (list[s].id === idMapel) {
        namaMapel = list[s].nama;
        jenjang = list[s].jenjangKelas;
        break;
      }
    }
  }

  var totalTarget = parseInt(document.getElementById('aiJumlahSoal').value, 10) || 15;
  if (totalTarget < 1 || totalTarget > 60) {
    showToast('Total soal Auto-Batch harus antara 1 sampai 60.', 'error');
    return;
  }

  // Bagi ke dalam gelombang maksimal 15 soal per panggilan agar bebas JSON terpotong & timeout
  var batchSize = 15;
  var totalWaves = Math.ceil(totalTarget / batchSize);
  var waves = [];
  var indCursor = 0;

  for (var w = 0; w < totalWaves; w++) {
    var countThisWave = (w === totalWaves - 1) ? (totalTarget - (w * batchSize)) : batchSize;
    var waveInds = [];
    if (selected.length >= totalTarget) {
      // 1-ke-1: bagi indikator berurutan antar gelombang
      var sliceCount = Math.ceil((selected.length - indCursor) / (totalWaves - w));
      waveInds = selected.slice(indCursor, indCursor + sliceCount);
      indCursor += sliceCount;
    } else {
      // Indikator padat: kirim seluruh indikator terpilih secara merata
      waveInds = selected;
    }
    waves.push({ count: countThisWave, indicators: waveInds });
  }

  var semesterVal = document.getElementById('aiSemester').value;
  var opsiVal = parseInt(document.getElementById('aiJumlahOpsi').value, 10);
  var gayaVal = document.getElementById('aiGayaSoal').value;

  APP.aiPreview = [];
  runAutoBatchWave(0, waves, {
    idMapel: idMapel,
    namaMapel: namaMapel,
    jenjangKelas: jenjang,
    semester: semesterVal,
    jumlahOpsi: opsiVal,
    gayaSoal: gayaVal
  });
}

function runAutoBatchWave(waveIdx, waves, meta) {
  if (waveIdx >= waves.length) {
    hideLoading();
    renderAiStep3Preview();
    showToast('Selesai! ' + APP.aiPreview.length + ' soal siap diperiksa di Pratinjau.', 'success');
    return;
  }

  var wave = waves[waveIdx];
  showLoading(
    'Gelombang ' + (waveIdx + 1) + ' dari ' + waves.length + ' (' + APP.aiPreview.length + ' soal jadi)',
    'Membuat ' + wave.count + ' soal dengan pembahasan rinci...'
  );

  callServer('adminGenerateSoalFromKisiKisi', [APP.token, {
    idMapel: meta.idMapel,
    namaMapel: meta.namaMapel,
    jenjangKelas: meta.jenjangKelas,
    semester: meta.semester,
    jumlahOpsi: meta.jumlahOpsi,
    gayaSoal: meta.gayaSoal,
    jumlahSoal: wave.count,
    selectedIndicators: wave.indicators
  }], function (res) {
    if (!res || !res.ok) {
      hideLoading();
      if (APP.aiPreview.length > 0) {
        renderAiStep3Preview();
        showToast('Gelombang ' + (waveIdx + 1) + ' berhenti (' + ((res && res.message) || 'limit') + '), tetapi ' + APP.aiPreview.length + ' soal sebelumnya tetap aman di Pratinjau.', 'info');
      } else {
        showToast((res && res.message) ? res.message : 'Gagal generate soal.', 'error');
      }
      return;
    }

    APP.aiPreview = APP.aiPreview.concat(res.questions || []);
    renderAiStep3Preview();

    if (waveIdx + 1 < waves.length) {
      // Jeda aman 2 detik antar gelombang untuk menghindari limit RPM gratis
      setTimeout(function () {
        runAutoBatchWave(waveIdx + 1, waves, meta);
      }, 2000);
    } else {
      hideLoading();
      checkPreviewDuplicates('Selesai! ' + APP.aiPreview.length + ' soal berhasil dibuat ke Pratinjau.');
    }
  }, function (errMsg) {
    hideLoading();
    if (APP.aiPreview.length > 0) {
      renderAiStep3Preview();
      showToast('Terjadi kendala di gelombang ' + (waveIdx + 1) + ', namun ' + APP.aiPreview.length + ' soal yang sudah jadi tetap aman.', 'info');
    } else {
      showToast(errMsg, 'error');
    }
  });
}

function checkPreviewDuplicates(defaultSuccessMsg) {
  if (!APP.aiPreview.length) return;
  var isWeb = (APP.aiSubMode === 'web');
  var idMapel = isWeb ? document.getElementById('webTargetMapel').value : document.getElementById('aiTargetMapel').value;
  var semester = isWeb ? document.getElementById('webSemester').value : document.getElementById('aiSemester').value;

  var compact = [];
  for (var i = 0; i < APP.aiPreview.length; i++) {
    APP.aiPreview[i]._dupInfo = null;
    compact.push({ pertanyaan: APP.aiPreview[i].pertanyaan });
  }

  callServer('adminCheckDuplicateQuestions', [APP.token, {
    idMapel: idMapel,
    semester: semester,
    questions: compact
  }], function (res) {
    if (res && res.ok && res.duplicates && res.duplicates.length > 0) {
      for (var d = 0; d < res.duplicates.length; d++) {
        var dup = res.duplicates[d];
        if (APP.aiPreview[dup.index]) {
          APP.aiPreview[dup.index]._dupInfo = dup;
        }
      }
      renderAiStep3Preview();
      showToast('Terdeteksi ' + res.duplicates.length + ' soal sama/mirip di Pratinjau. Cek tanda peringatan.', 'info');
    } else {
      renderAiStep3Preview();
      if (defaultSuccessMsg) showToast(defaultSuccessMsg, 'success');
    }
  }, function () {
    if (defaultSuccessMsg) showToast(defaultSuccessMsg, 'success');
  });
}

function removeAllDuplicatePreviews() {
  var kept = [];
  var removed = 0;
  for (var i = 0; i < APP.aiPreview.length; i++) {
    if (APP.aiPreview[i]._dupInfo) removed++;
    else kept.push(APP.aiPreview[i]);
  }
  APP.aiPreview = kept;
  renderAiStep3Preview();
  showToast(removed + ' soal duplikat/mirip dihapus dari Pratinjau.', 'success');
}

function renderAiStep3Preview() {
  var card = document.getElementById('aiStep3Card');
  var listEl = document.getElementById('aiPreviewList');
  var dupBanner = document.getElementById('aiDuplicateBanner');
  document.getElementById('aiPreviewCount').textContent = APP.aiPreview.length;

  if (APP.aiPreview.length === 0) {
    card.classList.add('hidden');
    dupBanner.classList.add('hidden');
    return;
  }
  card.classList.remove('hidden');

  var dupCount = 0;
  var html = '';
  for (var i = 0; i < APP.aiPreview.length; i++) {
    var q = APP.aiPreview[i];
    var dup = q._dupInfo || null;
    if (dup) dupCount++;

    var dupBadge = '';
    var dupCompare = '';
    if (dup) {
      var dupCls = dup.matchType === 'exact' ? 'badge-rose' : 'badge-amber';
      var dupLbl = dup.matchType === 'exact' ? 'Sama 100%' : ('Mirip ' + dup.similarity + '%');
      dupBadge = '<span class="badge ' + dupCls + '">' + dupLbl + '</span>';
      dupCompare = '<div class="alert-box alert-warn" style="margin:6px 0 8px;padding:8px 10px;font-size:11.5px;">' +
        '<strong>Terdeteksi mirip dengan ' + escHtml(dup.existingId) + ':</strong><br>' +
        escHtml(dup.existingPreview) + '...' +
        '</div>';
    }

    html += '<div class="data-row-card"' + (dup ? ' style="border-color:#F59E0B;"' : '') + '>' +
      '<div class="meta-badges">' +
      '<span class="badge badge-slate">#' + (i + 1) + '</span>' +
      dupBadge +
      '<span class="badge badge-navy">' + escHtml(q.levelKognitif) + '</span>' +
      '<span class="badge badge-amber">' + escHtml(q.gayaSoal) + '</span>' +
      '<span class="badge badge-emerald">Kunci: ' + escHtml(q.kunciJawaban) + '</span>' +
      '</div>' +
      dupCompare +
      '<div style="font-size:12px;font-weight:700;color:#475569;margin-bottom:4px;">' + escHtml(q.materi) + '</div>' +
      (q.stimulusTeks ? '<div class="stimulus-box" style="margin-bottom:8px;">' + escHtml(q.stimulusTeks) + '</div>' : '') +
      '<div style="font-size:13.5px;font-weight:600;color:#0F172A;margin-bottom:8px;">' + escHtml(q.pertanyaan) + '</div>' +
      '<div style="font-size:12px;color:#334155;line-height:1.5;">' +
      '<div><strong>A.</strong> ' + escHtml(q.opsiA) + '</div>' +
      '<div><strong>B.</strong> ' + escHtml(q.opsiB) + '</div>' +
      '<div><strong>C.</strong> ' + escHtml(q.opsiC) + '</div>' +
      '<div><strong>D.</strong> ' + escHtml(q.opsiD) + '</div>' +
      (q.opsiE ? '<div><strong>E.</strong> ' + escHtml(q.opsiE) + '</div>' : '') +
      '</div>' +
      '<div class="explain-box" style="margin-top:8px;font-size:12px;"><div class="explain-box-title">Pembahasan</div>' + escHtml(q.pembahasan) + '</div>' +
      '<div class="row-actions">' +
      '<button type="button" class="btn btn-secondary btn-sm" onclick="openAiPreviewEditModal(' + i + ')">Edit Cepat</button>' +
      '<button type="button" class="btn btn-danger-soft btn-sm" onclick="removeAiPreviewItem(' + i + ')">Hapus</button>' +
      '</div>' +
      '</div>';
  }
  listEl.innerHTML = html;

  if (dupCount > 0) {
    document.getElementById('aiDuplicateText').textContent =
      'Ditemukan ' + dupCount + ' soal yang sama/mirip dengan Bank Soal atau sesama pratinjau.';
    dupBanner.classList.remove('hidden');
  } else {
    dupBanner.classList.add('hidden');
  }
}

function removeAiPreviewItem(idx) {
  APP.aiPreview.splice(idx, 1);
  renderAiStep3Preview();
}

function openAiPreviewEditModal(idx) {
  var q = APP.aiPreview[idx];
  if (!q) return;
  var body =
    '<div class="form-group"><label class="form-label">Materi</label><input id="epMateri" class="form-input" value="' + escHtml(q.materi) + '"></div>' +
    '<div class="form-group"><label class="form-label">Stimulus / Bacaan (Opsional)</label><textarea id="epStimulus" class="form-textarea">' + escHtml(q.stimulusTeks) + '</textarea></div>' +
    '<div class="form-group"><label class="form-label">Pertanyaan</label><textarea id="epPertanyaan" class="form-textarea">' + escHtml(q.pertanyaan) + '</textarea></div>' +
    '<div class="form-group"><label class="form-label">URL Gambar (Opsional)</label><input id="epGambar" class="form-input" value="' + escHtml(q.urlGambar || '') + '" placeholder="https://..."></div>' +
    '<div class="form-group"><label class="form-label">Opsi A</label><input id="epA" class="form-input" value="' + escHtml(q.opsiA) + '"></div>' +
    '<div class="form-group"><label class="form-label">Opsi B</label><input id="epB" class="form-input" value="' + escHtml(q.opsiB) + '"></div>' +
    '<div class="form-group"><label class="form-label">Opsi C</label><input id="epC" class="form-input" value="' + escHtml(q.opsiC) + '"></div>' +
    '<div class="form-group"><label class="form-label">Opsi D</label><input id="epD" class="form-input" value="' + escHtml(q.opsiD) + '"></div>' +
    '<div class="form-group"><label class="form-label">Opsi E (Opsional)</label><input id="epE" class="form-input" value="' + escHtml(q.opsiE || '') + '"></div>' +
    '<div class="form-row-2">' +
    '<div class="form-group"><label class="form-label">Kunci Jawaban</label><select id="epKunci" class="form-select">' +
    '<option value="A"' + (q.kunciJawaban === 'A' ? ' selected' : '') + '>A</option>' +
    '<option value="B"' + (q.kunciJawaban === 'B' ? ' selected' : '') + '>B</option>' +
    '<option value="C"' + (q.kunciJawaban === 'C' ? ' selected' : '') + '>C</option>' +
    '<option value="D"' + (q.kunciJawaban === 'D' ? ' selected' : '') + '>D</option>' +
    '<option value="E"' + (q.kunciJawaban === 'E' ? ' selected' : '') + '>E</option>' +
    '</select></div>' +
    '<div class="form-group"><label class="form-label">Level</label><select id="epLevel" class="form-select">' +
    '<option value="LOTS"' + (q.levelKognitif === 'LOTS' ? ' selected' : '') + '>LOTS</option>' +
    '<option value="MOTS"' + (q.levelKognitif === 'MOTS' ? ' selected' : '') + '>MOTS</option>' +
    '<option value="HOTS"' + (q.levelKognitif === 'HOTS' ? ' selected' : '') + '>HOTS</option>' +
    '</select></div>' +
    '</div>' +
    '<div class="form-group"><label class="form-label">Pembahasan Rinci</label><textarea id="epPembahasan" class="form-textarea" style="min-height:110px;">' + escHtml(q.pembahasan) + '</textarea></div>';

  var foot =
    '<button type="button" class="btn btn-secondary" style="flex:1;" onclick="closeModal()">Batal</button>' +
    '<button type="button" class="btn btn-primary" style="flex:2;" onclick="applyAiPreviewEdit(' + idx + ')">Terapkan</button>';
  openModal('Edit Cepat Soal #' + (idx + 1), body, foot);
}

function applyAiPreviewEdit(idx) {
  var q = APP.aiPreview[idx];
  if (!q) return;
  q.materi = document.getElementById('epMateri').value.trim();
  q.stimulusTeks = document.getElementById('epStimulus').value.trim();
  q.pertanyaan = document.getElementById('epPertanyaan').value.trim();
  q.urlGambar = document.getElementById('epGambar').value.trim();
  q.opsiA = document.getElementById('epA').value.trim();
  q.opsiB = document.getElementById('epB').value.trim();
  q.opsiC = document.getElementById('epC').value.trim();
  q.opsiD = document.getElementById('epD').value.trim();
  q.opsiE = document.getElementById('epE').value.trim();
  q.kunciJawaban = document.getElementById('epKunci').value;
  q.levelKognitif = document.getElementById('epLevel').value;
  q.pembahasan = document.getElementById('epPembahasan').value.trim();
  closeModal();
  renderAiStep3Preview();
  showToast('Perubahan pratinjau diterapkan.', 'info');
}

function handleSaveAiPreview() {
  if (!APP.aiPreview.length) return;
  var isWeb = (APP.aiSubMode === 'web');
  var payload = isWeb
    ? {
      idMapel: document.getElementById('webTargetMapel').value,
      namaMapel: document.getElementById('webNewMapelName').value.trim(),
      jenjangKelas: document.getElementById('webNewMapelJenjang').value.trim(),
      semester: document.getElementById('webSemester').value,
      jumlahOpsi: parseInt(document.getElementById('webJumlahOpsi').value, 10),
      questions: APP.aiPreview
    }
    : {
      idMapel: document.getElementById('aiTargetMapel').value,
      namaMapel: document.getElementById('aiNewMapelName').value.trim(),
      jenjangKelas: document.getElementById('aiNewMapelJenjang').value.trim(),
      semester: document.getElementById('aiSemester').value,
      jumlahOpsi: parseInt(document.getElementById('aiJumlahOpsi').value, 10),
      questions: APP.aiPreview
    };

  showLoading('Menyimpan ke Bank Soal...', 'Menulis ' + APP.aiPreview.length + ' soal ke Google Sheets');
  callServer('adminSaveGeneratedQuestions', [APP.token, payload], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal menyimpan soal.', 'error');
      return;
    }
    APP.aiPreview = [];
    if (isWeb) document.getElementById('webPasteInput').value = '';
    document.getElementById('aiStep3Card').classList.add('hidden');
    APP.cache.adminSubjects = null;
    APP.cache.adminQuestions = {};
    APP.cache.studentBootstrap = null;
    showToast(res.message, 'success');
    loadAdminSubjects(true, function () {
      // Otomatis arahkan dropdown ke IDMapel yang baru dibuat/dipakai agar tidak tertinggal di __NEW__
      if (res.idMapel) {
        var webSel = document.getElementById('webTargetMapel');
        if (webSel && webSel.querySelector('option[value="' + res.idMapel + '"]')) {
          webSel.value = res.idMapel;
          toggleWebNewMapelFields();
        }
        var apiSel = document.getElementById('aiTargetMapel');
        if (apiSel && apiSel.querySelector('option[value="' + res.idMapel + '"]')) {
          apiSel.value = res.idMapel;
          toggleNewMapelFields();
        }
      }
    });
  });
}

/* ==========================================================================
 * PANEL ADMIN: BANK SOAL (SEARCH, FILTER & PAGINATION BACKEND)
 * ========================================================================== */

function loadAdminQuestions(page, forceRefresh) {
  var search = document.getElementById('qSearchInput').value.trim();
  var idMapel = document.getElementById('qMapelFilter').value;
  var semester = document.getElementById('qSemFilter').value;
  var cacheKey = search + '|' + idMapel + '|' + semester + '|' + page;

  if (!forceRefresh && APP.cache.adminQuestions[cacheKey]) {
    renderAdminQuestions(APP.cache.adminQuestions[cacheKey]);
    return;
  }

  showLoading('Memuat Bank Soal...', '');
  callServer('adminGetQuestions', [APP.token, {
    search: search,
    idMapel: idMapel,
    semester: semester,
    page: page,
    pageSize: 10
  }], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal memuat bank soal.', 'error');
      return;
    }
    APP.cache.adminQuestions[cacheKey] = res;
    renderAdminQuestions(res);
  });
}

var lastLoadedAdminQuestions = [];
function renderAdminQuestions(res) {
  var items = res.items || [];
  lastLoadedAdminQuestions = items;
  var el = document.getElementById('adminQuestionList');
  if (items.length === 0) {
    el.innerHTML = '<div class="empty-state">Tidak ada soal yang cocok dengan filter ini.</div>';
    document.getElementById('adminQuestionPagination').classList.add('hidden');
    return;
  }

  var html = '';
  for (var i = 0; i < items.length; i++) {
    var q = items[i];
    var stCls = q.statusAktif === 'Aktif' ? 'badge-emerald' : 'badge-rose';
    html += '<div class="data-row-card">' +
      '<div class="meta-badges">' +
      '<span class="badge badge-slate">' + escHtml(q.id) + '</span>' +
      '<span class="badge badge-navy">' + escHtml(q.namaMapel) + '</span>' +
      '<span class="badge badge-slate">' + escHtml(q.semester) + '</span>' +
      '<span class="badge badge-amber">' + escHtml(q.levelKognitif) + ' \u2022 ' + escHtml(q.gayaSoal) + '</span>' +
      '<span class="badge ' + stCls + '">Kunci ' + escHtml(q.kunciJawaban) + '</span>' +
      '</div>' +
      (q.materi ? '<div style="font-size:12px;font-weight:700;color:#475569;margin-bottom:4px;">' + escHtml(q.materi) + '</div>' : '') +
      '<div style="font-size:13.5px;color:#0F172A;line-height:1.5;">' + escHtml(q.pertanyaan) + '</div>' +
      '<div class="row-actions">' +
      '<button type="button" class="btn btn-secondary btn-sm" onclick="openQuestionModal(\'' + escHtml(q.id) + '\')">Edit</button>' +
      '<button type="button" class="btn btn-danger-soft btn-sm" onclick="handleDeleteQuestion(\'' + escHtml(q.id) + '\')">Hapus</button>' +
      '</div>' +
      '</div>';
  }
  el.innerHTML = html;
  renderPaginationBar('adminQuestionPagination', res.pagination, 'loadAdminQuestions');
}

function openQuestionModal(idSoal) {
  var existing = null;
  if (idSoal) {
    for (var i = 0; i < lastLoadedAdminQuestions.length; i++) {
      if (lastLoadedAdminQuestions[i].id === idSoal) { existing = lastLoadedAdminQuestions[i]; break; }
    }
  }
  var subjects = (APP.cache.adminSubjects && APP.cache.adminSubjects.subjects) ? APP.cache.adminSubjects.subjects : [];
  var q = existing || {
    id: '',
    idMapel: subjects.length ? subjects[0].id : '',
    semester: 'Ganjil',
    nomorKisiKisi: '',
    materi: '',
    indikator: '',
    levelKognitif: 'MOTS',
    gayaSoal: 'Konsep',
    stimulusTeks: '',
    pertanyaan: '',
    urlGambar: '',
    opsiA: '', opsiB: '', opsiC: '', opsiD: '', opsiE: '',
    kunciJawaban: 'A',
    pembahasan: '',
    statusAktif: 'Aktif'
  };

  var mOpts = '';
  for (var s = 0; s < subjects.length; s++) {
    mOpts += '<option value="' + escHtml(subjects[s].id) + '"' + (subjects[s].id === q.idMapel ? ' selected' : '') + '>' + escHtml(subjects[s].nama) + '</option>';
  }

  var body =
    '<div class="form-row-2">' +
    '<div class="form-group"><label class="form-label">Mata Pelajaran</label><select id="fqMapel" class="form-select">' + mOpts + '</select></div>' +
    '<div class="form-group"><label class="form-label">Semester</label><select id="fqSem" class="form-select">' +
    '<option value="Ganjil"' + (q.semester === 'Ganjil' ? ' selected' : '') + '>Ganjil</option>' +
    '<option value="Genap"' + (q.semester === 'Genap' ? ' selected' : '') + '>Genap</option>' +
    '<option value="Ujian Akhir"' + (q.semester === 'Ujian Akhir' ? ' selected' : '') + '>Ujian Akhir</option>' +
    '</select></div>' +
    '</div>' +
    '<div class="form-row-2">' +
    '<div class="form-group"><label class="form-label">Level Kognitif</label><select id="fqLevel" class="form-select">' +
    '<option value="LOTS"' + (q.levelKognitif === 'LOTS' ? ' selected' : '') + '>LOTS</option>' +
    '<option value="MOTS"' + (q.levelKognitif === 'MOTS' ? ' selected' : '') + '>MOTS</option>' +
    '<option value="HOTS"' + (q.levelKognitif === 'HOTS' ? ' selected' : '') + '>HOTS</option>' +
    '</select></div>' +
    '<div class="form-group"><label class="form-label">Gaya Soal</label><select id="fqGaya" class="form-select">' +
    '<option value="Konsep"' + (q.gayaSoal === 'Konsep' ? ' selected' : '') + '>Konsep</option>' +
    '<option value="Studi Kasus"' + (q.gayaSoal === 'Studi Kasus' ? ' selected' : '') + '>Studi Kasus</option>' +
    '<option value="Analisis"' + (q.gayaSoal === 'Analisis' ? ' selected' : '') + '>Analisis</option>' +
    '<option value="Pengecualian"' + (q.gayaSoal === 'Pengecualian' ? ' selected' : '') + '>Pengecualian</option>' +
    '</select></div>' +
    '</div>' +
    '<div class="form-group"><label class="form-label">Materi / Submateri</label><input id="fqMateri" class="form-input" value="' + escHtml(q.materi) + '"></div>' +
    '<div class="form-group"><label class="form-label">Stimulus / Kutipan Bacaan (Opsional)</label><textarea id="fqStimulus" class="form-textarea">' + escHtml(q.stimulusTeks) + '</textarea></div>' +
    '<div class="form-group"><label class="form-label">Pertanyaan</label><textarea id="fqPertanyaan" class="form-textarea">' + escHtml(q.pertanyaan) + '</textarea></div>' +
    '<div class="form-group"><label class="form-label">URL Gambar Soal (Opsional)</label><input id="fqGambar" class="form-input" value="' + escHtml(q.urlGambar) + '" placeholder="https://..."></div>' +
    '<div class="form-group"><label class="form-label">Opsi A</label><input id="fqA" class="form-input" value="' + escHtml(q.opsiA) + '"></div>' +
    '<div class="form-group"><label class="form-label">Opsi B</label><input id="fqB" class="form-input" value="' + escHtml(q.opsiB) + '"></div>' +
    '<div class="form-group"><label class="form-label">Opsi C</label><input id="fqC" class="form-input" value="' + escHtml(q.opsiC) + '"></div>' +
    '<div class="form-group"><label class="form-label">Opsi D</label><input id="fqD" class="form-input" value="' + escHtml(q.opsiD) + '"></div>' +
    '<div class="form-group"><label class="form-label">Opsi E (Kosongkan untuk 4 opsi SMP)</label><input id="fqE" class="form-input" value="' + escHtml(q.opsiE) + '"></div>' +
    '<div class="form-row-2">' +
    '<div class="form-group"><label class="form-label">Kunci Jawaban</label><select id="fqKunci" class="form-select">' +
    '<option value="A"' + (q.kunciJawaban === 'A' ? ' selected' : '') + '>A</option>' +
    '<option value="B"' + (q.kunciJawaban === 'B' ? ' selected' : '') + '>B</option>' +
    '<option value="C"' + (q.kunciJawaban === 'C' ? ' selected' : '') + '>C</option>' +
    '<option value="D"' + (q.kunciJawaban === 'D' ? ' selected' : '') + '>D</option>' +
    '<option value="E"' + (q.kunciJawaban === 'E' ? ' selected' : '') + '>E</option>' +
    '</select></div>' +
    '<div class="form-group"><label class="form-label">Status</label><select id="fqStatus" class="form-select">' +
    '<option value="Aktif"' + (q.statusAktif === 'Aktif' ? ' selected' : '') + '>Aktif</option>' +
    '<option value="Nonaktif"' + (q.statusAktif === 'Nonaktif' ? ' selected' : '') + '>Nonaktif</option>' +
    '</select></div>' +
    '</div>' +
    '<div class="form-group"><label class="form-label">Pembahasan Rinci</label><textarea id="fqPembahasan" class="form-textarea" style="min-height:110px;">' + escHtml(q.pembahasan) + '</textarea></div>';

  var foot =
    '<button type="button" class="btn btn-secondary" style="flex:1;" onclick="closeModal()">Batal</button>' +
    '<button type="button" class="btn btn-primary" style="flex:2;" onclick="saveQuestionForm(\'' + escHtml(q.id) + '\')">Simpan Soal</button>';
  openModal(existing ? 'Edit Soal ' + existing.id : 'Tambah Soal Manual', body, foot);
}

function saveQuestionForm(editId) {
  var payload = {
    id: editId,
    idMapel: document.getElementById('fqMapel').value,
    semester: document.getElementById('fqSem').value,
    levelKognitif: document.getElementById('fqLevel').value,
    gayaSoal: document.getElementById('fqGaya').value,
    materi: document.getElementById('fqMateri').value.trim(),
    stimulusTeks: document.getElementById('fqStimulus').value.trim(),
    pertanyaan: document.getElementById('fqPertanyaan').value.trim(),
    urlGambar: document.getElementById('fqGambar').value.trim(),
    opsiA: document.getElementById('fqA').value.trim(),
    opsiB: document.getElementById('fqB').value.trim(),
    opsiC: document.getElementById('fqC').value.trim(),
    opsiD: document.getElementById('fqD').value.trim(),
    opsiE: document.getElementById('fqE').value.trim(),
    kunciJawaban: document.getElementById('fqKunci').value,
    statusAktif: document.getElementById('fqStatus').value,
    pembahasan: document.getElementById('fqPembahasan').value.trim()
  };
  showLoading('Menyimpan soal...', '');
  callServer('adminSaveQuestion', [APP.token, payload], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal menyimpan soal.', 'error');
      return;
    }
    closeModal();
    APP.cache.adminQuestions = {};
    APP.cache.adminSubjects = null;
    APP.cache.studentBootstrap = null;
    showToast(res.message, 'success');
    loadAdminQuestions(1, true);
  });
}

var lastBatchList = [];
function openManageBatchesModal() {
  var idMapel = document.getElementById('qMapelFilter').value;
  var semester = document.getElementById('qSemFilter').value;
  showLoading('Memuat daftar paket soal...', 'Mengelompokkan Bank Soal per waktu simpan');
  callServer('adminGetQuestionBatches', [APP.token, { idMapel: idMapel, semester: semester }], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal memuat daftar paket.', 'error');
      return;
    }
    lastBatchList = res.batches || [];
    renderManageBatchesModal();
  });
}

function renderManageBatchesModal() {
  if (lastBatchList.length === 0) {
    openModal(
      'Kelola Paket Soal',
      '<div class="empty-state">Belum ada paket soal di Bank Soal.</div>',
      '<button type="button" class="btn btn-primary btn-block" onclick="closeModal()">Tutup</button>'
    );
    return;
  }

  var html = '<p class="form-hint" style="margin-top:0;">Soal dikelompokkan otomatis berdasarkan Mapel, Semester, dan waktu masuknya:</p>';
  for (var i = 0; i < lastBatchList.length; i++) {
    var b = lastBatchList[i];
    var idRange = (b.firstId && b.lastId && b.firstId !== b.lastId) ? (b.firstId + ' s.d. ' + b.lastId) : b.firstId;
    html += '<div class="data-row-card">' +
      '<div class="card-title-row" style="margin-bottom:6px;">' +
      '<div>' +
      '<div style="font-weight:700;color:#0F172A;font-size:13.5px;">' + escHtml(b.namaMapel) + '</div>' +
      '<div style="font-size:11.5px;color:#64748B;">' + escHtml(formatDateShort(b.dibuatPada)) + '</div>' +
      '</div>' +
      '<span class="badge badge-navy">' + b.count + ' Soal</span>' +
      '</div>' +
      '<div class="meta-badges">' +
      '<span class="badge badge-slate">' + escHtml(b.semester) + '</span>' +
      '<span class="badge badge-slate">' + escHtml(idRange) + '</span>' +
      '</div>' +
      (b.sampleMateri ? '<div style="font-size:11.5px;color:#475569;">Contoh materi: ' + escHtml(b.sampleMateri) + '</div>' : '') +
      '<div class="row-actions">' +
      '<button type="button" class="btn btn-danger-soft btn-sm" onclick="confirmDeleteQuestionBatch(' + i + ')">Hapus Paket (' + b.count + ' soal)</button>' +
      '</div>' +
      '</div>';
  }

  openModal('Kelola Paket Soal (' + lastBatchList.length + ')', html, '<button type="button" class="btn btn-secondary btn-block" onclick="closeModal()">Tutup</button>');
}

function confirmDeleteQuestionBatch(batchIdx) {
  var b = lastBatchList[batchIdx];
  if (!b || !b.ids || !b.ids.length) return;
  showConfirmDialog({
    title: 'Hapus 1 Paket Soal?',
    message: 'Sebanyak ' + b.count + ' soal pada paket "' + b.namaMapel + ' (' + b.semester + ')" tanggal ' + formatDateShort(b.dibuatPada) + ' akan dihapus permanen.',
    confirmText: 'Ya, Hapus ' + b.count + ' Soal',
    variant: 'danger',
    onConfirm: function () {
      showLoading('Menghapus paket (' + b.count + ' soal)...', 'Menyimpan perubahan ke Google Sheets');
      callServer('adminBulkDeleteQuestions', [APP.token, b.ids], function (res) {
        hideLoading();
        if (!res || !res.ok) {
          showToast((res && res.message) ? res.message : 'Gagal menghapus paket.', 'error');
          return;
        }
        APP.cache.adminQuestions = {};
        APP.cache.adminSubjects = null;
        APP.cache.studentBootstrap = null;
        showToast(res.message, 'success');
        loadAdminQuestions(1, true);
        openManageBatchesModal();
      });
    }
  });
}

var lastScannedPairs = [];
function openScanDuplicatesModal() {
  var idMapel = document.getElementById('qMapelFilter').value;
  var semester = document.getElementById('qSemFilter').value;
  showLoading('Memindai Bank Soal...', 'Mencari pertanyaan yang sama atau mirip');
  callServer('adminScanBankDuplicates', [APP.token, { idMapel: idMapel, semester: semester }], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal memindai duplikat.', 'error');
      return;
    }
    lastScannedPairs = res.pairs || [];
    renderScanDuplicatesModal();
  });
}

function renderScanDuplicatesModal() {
  if (lastScannedPairs.length === 0) {
    openModal(
      'Hasil Pindai Duplikat',
      '<div class="confirm-body">' +
      '<div class="confirm-icon emerald"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><polyline points="20 6 9 17 4 12"/></svg></div>' +
      '<p class="confirm-msg"><strong>Bersih!</strong> Tidak ditemukan pertanyaan duplikat atau mirip (&ge; 80%) di Bank Soal.</p>' +
      '</div>',
      '<button type="button" class="btn btn-primary btn-block" onclick="closeModal()">Tutup</button>'
    );
    return;
  }

  var html = '<p class="form-hint" style="margin-top:0;">Ditemukan <strong>' + lastScannedPairs.length + ' pasangan</strong> soal sama/mirip. Anda dapat langsung menghapus salah satunya:</p>';
  for (var i = 0; i < lastScannedPairs.length; i++) {
    var p = lastScannedPairs[i];
    var badgeCls = p.similarity === 100 ? 'badge-rose' : 'badge-amber';
    var badgeTxt = p.similarity === 100 ? 'Sama 100%' : ('Mirip ' + p.similarity + '%');
    html += '<div class="data-row-card">' +
      '<div class="meta-badges">' +
      '<span class="badge ' + badgeCls + '">' + badgeTxt + '</span>' +
      '<span class="badge badge-navy">' + escHtml(p.namaMapel) + '</span>' +
      '<span class="badge badge-slate">' + escHtml(p.semester) + '</span>' +
      '</div>' +
      '<div style="font-size:12px;margin-bottom:8px;">' +
      '<strong>' + escHtml(p.itemA.id) + ':</strong> ' + escHtml(p.itemA.pertanyaan) +
      '</div>' +
      '<div style="font-size:12px;padding-top:6px;border-top:1px dashed #E2E8F0;">' +
      '<strong>' + escHtml(p.itemB.id) + ':</strong> ' + escHtml(p.itemB.pertanyaan) +
      '</div>' +
      '<div class="row-actions">' +
      '<button type="button" class="btn btn-danger-soft btn-sm" onclick="deleteDuplicateFromScan(' + i + ', \'' + escHtml(p.itemB.id) + '\')">Hapus ' + escHtml(p.itemB.id) + '</button>' +
      '</div>' +
      '</div>';
  }

  var uniqueIds = [];
  var seenDel = {};
  for (var u = 0; u < lastScannedPairs.length; u++) {
    var delId = lastScannedPairs[u].itemB.id;
    if (!seenDel[delId]) {
      seenDel[delId] = true;
      uniqueIds.push(delId);
    }
  }

  var foot =
    '<button type="button" class="btn btn-secondary" style="flex:1;" onclick="closeModal()">Tutup</button>' +
    '<button type="button" class="btn btn-danger-soft" style="flex:2;" onclick="confirmDeleteAllScannedDuplicates()">Hapus Semua (' + uniqueIds.length + ')</button>';
  openModal('Hasil Pindai Duplikat (' + lastScannedPairs.length + ')', html, foot);
}

function confirmDeleteAllScannedDuplicates() {
  var uniqueIds = [];
  var seenDel = {};
  for (var i = 0; i < lastScannedPairs.length; i++) {
    var idB = lastScannedPairs[i].itemB.id;
    if (!seenDel[idB]) {
      seenDel[idB] = true;
      uniqueIds.push(idB);
    }
  }
  if (uniqueIds.length === 0) return;

  showConfirmDialog({
    title: 'Hapus Semua Duplikat?',
    message: 'Sebanyak ' + uniqueIds.length + ' soal salinan duplikat akan dihapus permanen. Soal aslinya tetap aman dipertahankan.',
    confirmText: 'Ya, Hapus ' + uniqueIds.length + ' Soal',
    variant: 'danger',
    onConfirm: function () {
      showLoading('Menghapus ' + uniqueIds.length + ' soal duplikat...', 'Membersihkan Bank Soal');
      callServer('adminBulkDeleteQuestions', [APP.token, uniqueIds], function (res) {
        hideLoading();
        if (!res || !res.ok) {
          showToast((res && res.message) ? res.message : 'Gagal menghapus massal.', 'error');
          return;
        }
        APP.cache.adminQuestions = {};
        APP.cache.adminSubjects = null;
        APP.cache.studentBootstrap = null;
        showToast(res.message, 'success');
        loadAdminQuestions(1, true);
        openScanDuplicatesModal();
      });
    }
  });
}

function deleteDuplicateFromScan(pairIdx, idToDelete) {
  showLoading('Menghapus ' + idToDelete + '...', '');
  callServer('adminDeleteQuestion', [APP.token, idToDelete], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal menghapus soal.', 'error');
      return;
    }
    // Bersihkan semua pasangan yang merujuk ID yang baru dihapus
    var nextPairs = [];
    for (var i = 0; i < lastScannedPairs.length; i++) {
      var p = lastScannedPairs[i];
      if (p.itemA.id !== idToDelete && p.itemB.id !== idToDelete) {
        nextPairs.push(p);
      }
    }
    lastScannedPairs = nextPairs;
    APP.cache.adminQuestions = {};
    APP.cache.adminSubjects = null;
    APP.cache.studentBootstrap = null;
    showToast(idToDelete + ' berhasil dihapus.', 'success');
    renderScanDuplicatesModal();
    loadAdminQuestions(1, true);
  });
}

function handleDeleteQuestion(idSoal) {
  showConfirmDialog({
    title: 'Hapus Soal?',
    message: 'Hapus permanen soal ' + idSoal + ' dari Bank Soal?',
    confirmText: 'Ya, Hapus',
    variant: 'danger',
    onConfirm: function () {
      showLoading('Menghapus soal...', '');
      callServer('adminDeleteQuestion', [APP.token, idSoal], function (res) {
        hideLoading();
        if (!res || !res.ok) {
          showToast((res && res.message) ? res.message : 'Gagal menghapus soal.', 'error');
          return;
        }
        APP.cache.adminQuestions = {};
        APP.cache.adminSubjects = null;
        APP.cache.studentBootstrap = null;
        showToast(res.message, 'success');
        loadAdminQuestions(1, true);
      });
    }
  });
}

/* ==========================================================================
 * PANEL ADMIN: PENGGUNA (CRUD + IMPORT MASSAL EXCEL + AMANKAN PIN)
 * ========================================================================== */

var lastLoadedUsers = [];
function loadAdminUsers(page, forceRefresh) {
  var search = document.getElementById('uSearchInput').value.trim();
  var peran = document.getElementById('uRoleFilter').value;
  var cacheKey = search + '|' + peran + '|' + page;

  if (!forceRefresh && APP.cache.adminUsers[cacheKey]) {
    renderAdminUsers(APP.cache.adminUsers[cacheKey]);
    return;
  }

  showLoading('Memuat daftar pengguna...', '');
  callServer('adminGetUsers', [APP.token, { search: search, peran: peran, page: page, pageSize: 10 }], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal memuat pengguna.', 'error');
      return;
    }
    APP.cache.adminUsers[cacheKey] = res;
    renderAdminUsers(res);
  });
}

function renderAdminUsers(res) {
  var items = res.items || [];
  lastLoadedUsers = items;

  var pinAlert = document.getElementById('unhashedPinAlert');
  if (res.unhashedCount > 0) {
    document.getElementById('unhashedPinText').textContent =
      res.unhashedCount + ' akun memiliki PIN teks biasa di Sheets.';
    pinAlert.classList.remove('hidden');
  } else {
    pinAlert.classList.add('hidden');
  }

  var el = document.getElementById('adminUserList');
  if (items.length === 0) {
    el.innerHTML = '<div class="empty-state">Tidak ada akun pengguna yang sesuai filter.</div>';
    document.getElementById('adminUserPagination').classList.add('hidden');
    return;
  }

  var html = '';
  for (var i = 0; i < items.length; i++) {
    var u = items[i];
    var roleCls = u.peran === 'Admin' ? 'badge-navy' : 'badge-slate';
    var stCls = u.statusAktif === 'Aktif' ? 'badge-emerald' : 'badge-rose';
    html += '<div class="data-row-card">' +
      '<div class="card-title-row" style="margin-bottom:4px;">' +
      '<div><div style="font-weight:700;color:#0F172A;">' + escHtml(u.namaLengkap) + '</div>' +
      '<div style="font-size:12px;color:#64748B;">@' + escHtml(u.username) + ' &bull; ' + escHtml(u.kelas || '-') + '</div></div>' +
      '<span class="badge ' + stCls + '">' + escHtml(u.statusAktif) + '</span>' +
      '</div>' +
      '<div class="meta-badges">' +
      '<span class="badge ' + roleCls + '">' + escHtml(u.peran) + '</span>' +
      '<span class="badge badge-slate">' + escHtml(u.id) + '</span>' +
      (u.pinSecured ? '<span class="badge badge-emerald">PIN Aman</span>' : '<span class="badge badge-amber">PIN Plain</span>') +
      '</div>' +
      '<div class="row-actions">' +
      '<button type="button" class="btn btn-secondary btn-sm" onclick="openUserModal(\'' + escHtml(u.id) + '\')">Edit / Reset PIN</button>' +
      '</div>' +
      '</div>';
  }
  el.innerHTML = html;
  renderPaginationBar('adminUserPagination', res.pagination, 'loadAdminUsers');
}

function openUserModal(idUser) {
  var existing = null;
  if (idUser) {
    for (var i = 0; i < lastLoadedUsers.length; i++) {
      if (lastLoadedUsers[i].id === idUser) { existing = lastLoadedUsers[i]; break; }
    }
  }
  var u = existing || { id: '', username: '', namaLengkap: '', kelas: 'VII-A', peran: 'Siswa', statusAktif: 'Aktif' };

  var body =
    '<div class="form-group"><label class="form-label">Username / NIS</label>' +
    '<input id="fuUsername" class="form-input" value="' + escHtml(u.username) + '" placeholder="Contoh: 7003"></div>' +
    '<div class="form-group"><label class="form-label">Nama Lengkap</label>' +
    '<input id="fuNama" class="form-input" value="' + escHtml(u.namaLengkap) + '" placeholder="Contoh: Andi Pratama"></div>' +
    '<div class="form-row-2">' +
    '<div class="form-group"><label class="form-label">Kelas</label>' +
    '<input id="fuKelas" class="form-input" value="' + escHtml(u.kelas) + '" placeholder="VII-A"></div>' +
    '<div class="form-group"><label class="form-label">Peran</label><select id="fuPeran" class="form-select">' +
    '<option value="Siswa"' + (u.peran === 'Siswa' ? ' selected' : '') + '>Siswa</option>' +
    '<option value="Admin"' + (u.peran === 'Admin' ? ' selected' : '') + '>Admin / Guru</option>' +
    '</select></div>' +
    '</div>' +
    '<div class="form-row-2">' +
    '<div class="form-group"><label class="form-label">' + (existing ? 'PIN Baru (Kosongkan jika tetap)' : 'PIN (min 4 karakter)') + '</label>' +
    '<input id="fuPin" class="form-input" type="text" placeholder="' + (existing ? 'Biarkan kosong' : 'Contoh: 123456') + '"></div>' +
    '<div class="form-group"><label class="form-label">Status</label><select id="fuStatus" class="form-select">' +
    '<option value="Aktif"' + (u.statusAktif === 'Aktif' ? ' selected' : '') + '>Aktif</option>' +
    '<option value="Nonaktif"' + (u.statusAktif === 'Nonaktif' ? ' selected' : '') + '>Nonaktif</option>' +
    '</select></div>' +
    '</div>';

  var foot =
    '<button type="button" class="btn btn-secondary" style="flex:1;" onclick="closeModal()">Batal</button>' +
    '<button type="button" class="btn btn-primary" style="flex:2;" onclick="saveUserForm(\'' + escHtml(u.id) + '\')">Simpan Akun</button>';
  openModal(existing ? 'Edit Akun ' + existing.username : 'Tambah Akun Baru', body, foot);
}

function saveUserForm(editId) {
  var payload = {
    id: editId,
    username: document.getElementById('fuUsername').value.trim(),
    namaLengkap: document.getElementById('fuNama').value.trim(),
    kelas: document.getElementById('fuKelas').value.trim(),
    peran: document.getElementById('fuPeran').value,
    pin: document.getElementById('fuPin').value.trim(),
    statusAktif: document.getElementById('fuStatus').value
  };
  showLoading('Menyimpan akun pengguna...', '');
  callServer('adminSaveUser', [APP.token, payload], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal menyimpan pengguna.', 'error');
      return;
    }
    closeModal();
    APP.cache.adminUsers = {};
    showToast(res.message, 'success');
    loadAdminUsers(1, true);
  });
}

function openBulkUserModal() {
  var body =
    '<div class="alert-box alert-info">' +
    'Tempel (copy-paste) daftar siswa langsung dari Excel atau ketik per baris dengan format:<br>' +
    '<strong>Username, Nama Lengkap, Kelas, PIN</strong><br>' +
    '<span style="font-size:11px;">Contoh: <code>7003, Andi Pratama, VII-B, 123456</code> (PIN otomatis dienkripsi SHA-256).</span>' +
    '</div>' +
    '<div class="form-group"><label class="form-label">Daftar Siswa (1 baris = 1 siswa)</label>' +
    '<textarea id="bulkUserTextarea" class="form-textarea" style="min-height:150px;" placeholder="7003, Andi Pratama, VII-B, 123456&#10;7004, Dewi Lestari, VII-B, 123456"></textarea>' +
    '</div>';

  var foot =
    '<button type="button" class="btn btn-secondary" style="flex:1;" onclick="closeModal()">Batal</button>' +
    '<button type="button" class="btn btn-primary" style="flex:2;" onclick="submitBulkUserImport()">Import Sekarang</button>';
  openModal('Import Massal Akun Siswa', body, foot);
}

function submitBulkUserImport() {
  var raw = document.getElementById('bulkUserTextarea').value.trim();
  if (!raw) {
    showToast('Tempel minimal 1 baris data siswa.', 'error');
    return;
  }
  showLoading('Mengimpor akun siswa...', 'Mengenkripsi PIN & menyimpan ke Google Sheets');
  callServer('adminBulkImportUsers', [APP.token, raw], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal impor siswa.', 'error');
      return;
    }
    closeModal();
    APP.cache.adminUsers = {};
    showToast(res.message, 'success');
    loadAdminUsers(1, true);
  });
}

function handleSecureAllPins() {
  showLoading('Mengamankan PIN...', 'Mengonversi ke hash SHA-256');
  callServer('adminSecureAllPins', [APP.token], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal mengamankan PIN.', 'error');
      return;
    }
    APP.cache.adminUsers = {};
    showToast(res.message, 'success');
    loadAdminUsers(1, true);
  });
}

/* ==========================================================================
 * PANEL ADMIN: RIWAYAT SELURUH SISWA (FLUID TABLE + BACKEND PAGINATION)
 * ========================================================================== */

function loadAdminHistory(page, forceRefresh) {
  var search = document.getElementById('hSearchInput').value.trim();
  var idMapel = document.getElementById('hMapelFilter').value;
  var jenisUjian = document.getElementById('hUjianFilter').value;
  var cacheKey = search + '|' + idMapel + '|' + jenisUjian + '|' + page;

  if (!forceRefresh && APP.cache.adminHistory[cacheKey]) {
    renderAdminHistory(APP.cache.adminHistory[cacheKey]);
    return;
  }

  showLoading('Memuat rekap riwayat...', '');
  callServer('adminGetHistory', [APP.token, {
    search: search,
    idMapel: idMapel,
    jenisUjian: jenisUjian,
    page: page,
    pageSize: 10
  }], function (res) {
    hideLoading();
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Gagal memuat riwayat.', 'error');
      return;
    }
    APP.cache.adminHistory[cacheKey] = res;
    renderAdminHistory(res);
  });
}

function renderAdminHistory(res) {
  var sum = res.summary || {};
  document.getElementById('adminHistTotal').textContent = sum.totalSesi || 0;
  document.getElementById('adminHistAvg').textContent = sum.rataRataSkor || 0;

  var wrap = document.getElementById('adminHistoryTableWrap');
  var items = res.items || [];
  if (items.length === 0) {
    wrap.innerHTML = '<div class="empty-state">Belum ada riwayat latihan siswa yang tercatat.</div>';
    document.getElementById('adminHistoryPagination').classList.add('hidden');
    return;
  }

  var html = '<div class="table-wrap"><table class="fluid-table"><thead><tr>' +
    '<th>Siswa</th><th>Mapel &amp; Ujian</th><th style="text-align:right;">Skor</th>' +
    '</tr></thead><tbody>';

  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    var scCls = it.skor >= 80 ? 'badge-emerald' : (it.skor >= 60 ? 'badge-navy' : 'badge-rose');
    html += '<tr class="clickable" onclick="openCloudSessionReview(\'' + escHtml(it.idSesi) + '\', \'adminHistory\')">' +
      '<td><strong>' + escHtml(it.namaSiswa) + '</strong><br><span style="color:#64748B;">' + escHtml(it.kelas) + ' &bull; ' + escHtml(formatDateShort(it.tanggalWaktu)) + '</span></td>' +
      '<td><strong>' + escHtml(it.namaMapel) + '</strong><br><span style="color:#64748B;">' + escHtml(it.jenisUjian) + ' (' + escHtml(it.mode) + ')</span></td>' +
      '<td style="text-align:right;"><span class="badge ' + scCls + '">' + it.skor + '</span><br><span style="color:#64748B;">' + it.jumlahBenar + '/' + it.jumlahSoal + '</span></td>' +
      '</tr>';
  }
  html += '</tbody></table></div>';
  wrap.innerHTML = html;
  renderPaginationBar('adminHistoryPagination', res.pagination, 'loadAdminHistory');
}

/* ==========================================================================
 * MODAL BOTTOM-SHEET HELPERS
 * ========================================================================== */

function openModal(title, bodyHtml, footHtml) {
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalBody').innerHTML = bodyHtml;
  var foot = document.getElementById('modalFoot');
  if (footHtml) {
    foot.innerHTML = footHtml;
    foot.classList.remove('hidden');
  } else {
    foot.innerHTML = '';
    foot.classList.add('hidden');
  }
  document.getElementById('modalBackdrop').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modalBackdrop').classList.add('hidden');
}

function handleModalBackdropClick(ev) {
  if (ev.target && ev.target.id === 'modalBackdrop') {
    closeModal();
  }
}

var pendingConfirmAction = null;
function showConfirmDialog(opts) {
  pendingConfirmAction = opts.onConfirm || null;
  var variant = opts.variant || 'navy';
  var iconCls = variant === 'danger' ? 'confirm-icon danger' : (variant === 'emerald' ? 'confirm-icon emerald' : 'confirm-icon');
  var btnCls = variant === 'danger' ? 'btn btn-danger-soft' : (variant === 'emerald' ? 'btn btn-emerald' : 'btn btn-primary');
  var svgIcon = variant === 'emerald'
    ? '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>'
    : '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';

  var body =
    '<div class="confirm-body">' +
    '<div class="' + iconCls + '">' + svgIcon + '</div>' +
    '<p class="confirm-msg">' + escHtml(opts.message || '') + '</p>' +
    '</div>';

  var foot =
    '<button type="button" class="btn btn-secondary" style="flex:1;" onclick="closeModal()">Batal</button>' +
    '<button type="button" class="' + btnCls + '" style="flex:1.4;" onclick="executePendingConfirm()">' + escHtml(opts.confirmText || 'Ya, Lanjutkan') + '</button>';

  openModal(opts.title || 'Konfirmasi', body, foot);
}

function executePendingConfirm() {
  var fn = pendingConfirmAction;
  pendingConfirmAction = null;
  closeModal();
  if (typeof fn === 'function') fn();
}
