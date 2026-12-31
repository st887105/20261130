/**
 * 車城國小｜校園防震特攻隊 — GAS 後端（智慧路由：GET=JSONP、POST=text/plain）
 * 版本：v1.7（2026-12-31）教師主控台「檢查重點」
 * 　上一版：v1.6（2026-12-28）全班同時登入、存檔不再排隊等同一把鎖
 * 　上一版：v1.0（2026-11-30）
 *
 * 安裝步驟：
 *  1. 建立 Google 試算表，命名「車城國小｜校園防震特攻隊」
 *  2. 擴充功能 → Apps Script，專案也命名「車城國小｜校園防震特攻隊」，貼上本檔全部內容
 *  3. 執行 setupDatabase()（第一次會要求授權）→ 建好工作表、設定值與雲端硬碟資料夾
 *  4. 到 Config 工作表把 teacherPwd 改成你的教師密碼
 *  5. 部署 → 新增部署作業 → 網頁應用程式：執行身分「我」、存取權「所有人」
 *  6. 把 Web App 網址貼到 index.html 的 DEFAULT_GAS_URL
 *  ⚠️ 之後改了程式：管理部署作業 → 編輯 → 版本選「新版本」→ 部署（網址不變）
 */

const SYSTEM_NAME = '車城國小｜校園防震特攻隊';
const TOTAL_STEPS = 6;
const XP_PER_STEP = 100;
const MAX_PHOTOS = 3;
const MAX_FIELD_LEN = 20000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const TZ = 'Asia/Taipei';
const BACKEND_VERSION = 'v1.7';
const SAVE_DEADLINE_MS = 60000; // 一次存檔卡超過這個時間就放棄寫入，避免很久以前的內容蓋掉新的

const STUDENT_HEADERS = ['account', 'name', 'step', 'xp', 'completed',
  'kpShot', 'certShot', 'learnNote',
  'eduQuestion', 'eduAnswer', 'eduVerify', 'eduVerifyWhy',
  'worksheet',
  'campus', 'zone', 'patrolPhotos', 'hazard', 'hidePlace', 'route',
  'canvaTitle', 'canvaDone', 'reflect1', 'reflect2', 'reflect3',
  'createdAt', 'updatedAt'];

// 學生可以用 saveProgress 寫入的欄位（圖片欄位只能經由 uploadImage / removePhoto 改動）
const EDITABLE_FIELDS = ['learnNote', 'eduQuestion', 'eduAnswer', 'eduVerify', 'eduVerifyWhy',
  'worksheet', 'campus', 'zone', 'hazard', 'hidePlace', 'route',
  'canvaTitle', 'canvaDone', 'reflect1', 'reflect2', 'reflect3'];

const CONFIG_DEFAULTS = [
  ['teacherPwd', 'cc2026', '教師主控台密碼（請務必修改）'],
  ['minReflectChars', '30', '心得每題最少字數'],
  ['galleryUrl', 'https://st887105.github.io/20261129/', '第六關「學生作品畫廊」網址'],
  ['eduName', '防震特攻隊教官 洋蔥寶寶（車城國小）', '因材網專屬 e度名稱（顯示給學生看）']
];
const PUBLIC_CONFIG_KEYS = ['minReflectChars', 'galleryUrl', 'eduName']; // teacherPwd 絕不回傳

const UPLOAD_KINDS = {
  kp: { col: 'kpShot', folder: '01_因材網完成截圖', label: '因材網' },
  cert: { col: 'certShot', folder: '02_居家防震小答人獎狀', label: '小答人獎狀' },
  patrol: { col: 'patrolPhotos', folder: '03_校園踏查照片', label: '踏查', multi: true }
};

/* ===================== 路由 ===================== */
function doGet(e) {
  const p = (e && e.parameter) || {};
  let result;
  try { result = route(p, 'GET'); } catch (err) { result = errorResult(err); }
  const json = JSON.stringify(result);
  const cb = p.callback;
  if (cb && /^[A-Za-z0-9_]+$/.test(cb)) {
    return ContentService.createTextOutput(cb + '(' + json + ')').setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  let result;
  try {
    const data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    result = route(data, 'POST');
  } catch (err) { result = errorResult(err); }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

// 系統忙碌（鎖定逾時、試算表服務逾時）時回 busy，前端會自己等一下再試，不把原始錯誤丟給學生看
function errorResult(err) {
  const msg = String(err && err.message || err);
  if (/鎖定|逾時|lock|timed? ?out|timeout|server error|internal error|內部錯誤|伺服器錯誤|Service (Spreadsheets|error)|服務/i.test(msg)) {
    return { ok: false, busy: true, error: '系統現在比較忙，請稍等一下', detail: msg.slice(0, 200) };
  }
  return { ok: false, error: msg };
}

function route(p, method) {
  switch (p.action) {
    case 'ping': return { ok: true, version: BACKEND_VERSION };
    case 'getConfig': return { ok: true, config: publicConfig() };
    case 'login': return login(p.account, p.name);
    case 'saveProgress': return saveProgress(p);
    case 'uploadImage':
      if (method !== 'POST') return { ok: false, error: '上傳必須使用 POST' };
      return uploadImage(p);
    case 'removePhoto': return removePhoto(p);
    case 'getStudents':
      if (!checkPwd(p.pwd)) return { ok: false, error: '教師密碼錯誤' };
      return withChecks(allStudents());
    case 'requestCheck':
      if (!checkPwd(p.pwd)) return { ok: false, error: '教師密碼錯誤' };
      return ckRequest_(getSS(), p.className);
    case 'resetStudent':
      if (!checkPwd(p.pwd)) return { ok: false, error: '教師密碼錯誤' };
      return resetStudent(p.account);
    default: return { ok: false, error: '未知的動作：' + p.action };
  }
}

/* ===================== 試算表工具 ===================== */
function getSS() {
  const id = PropertiesService.getScriptProperties().getProperty('SS_ID');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) {} }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('找不到試算表，請先在試算表中執行 setupDatabase()');
  return ss;
}
function studentSheet() {
  const sh = getSS().getSheetByName('Students');
  if (!sh) throw new Error('找不到 Students 工作表，請先執行 setupDatabase()');
  return sh;
}
function headerMap(sh) {
  const h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const m = {};
  h.forEach((k, i) => { if (k) m[String(k).trim()] = i; });
  return { list: h, map: m };
}
function fmtDate(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd HH:mm:ss');
  return v === null || v === undefined ? '' : String(v);
}
function now() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'); }

function rowToStudent(row, hm) {
  const s = {};
  STUDENT_HEADERS.forEach(k => {
    const i = hm.map[k];
    s[k] = i === undefined ? '' : row[i];
  });
  s.account = String(s.account || '');
  s.name = String(s.name || '');
  s.step = Math.max(1, Number(s.step) || 1);
  s.xp = Number(s.xp) || 0;
  s.completed = s.completed === true || String(s.completed).toUpperCase() === 'TRUE';
  s.createdAt = fmtDate(s.createdAt);
  s.updatedAt = fmtDate(s.updatedAt);
  STUDENT_HEADERS.forEach(k => { if (['step', 'xp', 'completed'].indexOf(k) < 0 && typeof s[k] !== 'string') s[k] = fmtDate(s[k]); });
  return s;
}
function findRow(sh, hm, account) {
  const last = sh.getLastRow();
  if (last < 2) return -1;
  const col = hm.map.account + 1;
  const vals = sh.getRange(2, col, last - 1, 1).getValues();
  for (let i = 0; i < vals.length; i++) if (String(vals[i][0]).trim().toLowerCase() === account) return i + 2;
  return -1;
}
function readStudent(sh, hm, rowNo) {
  return rowToStudent(sh.getRange(rowNo, 1, 1, hm.list.length).getValues()[0], hm);
}
function writeStudent(sh, hm, rowNo, s) {
  const row = hm.list.map(k => {
    if (!k) return '';
    const v = s[k];
    return v === undefined || v === null ? '' : v;
  });
  sh.getRange(rowNo, 1, 1, row.length).setValues([row]);
}
function normAccount(a) { return String(a || '').trim().toLowerCase().replace(/@.*$/, ''); }
function withLock(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/* ===================== 設定 ===================== */
function readConfig() {
  const sh = getSS().getSheetByName('Config');
  const cfg = {};
  CONFIG_DEFAULTS.forEach(r => cfg[r[0]] = r[1]);
  if (!sh || sh.getLastRow() < 2) return cfg;
  sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(r => { if (r[0]) cfg[String(r[0]).trim()] = String(r[1]); });
  return cfg;
}
function publicConfig() {
  const c = readConfig(), out = {};
  PUBLIC_CONFIG_KEYS.forEach(k => out[k] = c[k]);
  return out;
}
function checkPwd(pwd) { return !!pwd && String(pwd) === String(readConfig().teacherPwd); }

/* ===================== 學生 =====================
 * 登入與存檔都「不」使用整個系統共用的鎖。
 * 原因：2026-12-28 拒菸拒檳課堂上，一次存檔卡住 369 秒，因為全班共用一把鎖，後面 160 次登入、存檔全部失敗。
 * 為什麼不用鎖也安全：
 *  1. 每位學生一列，各寫各的列。
 *  2. 新學生先用 appendRow 佔一列（Google 保證不會兩個人佔到同一列），再填入資料；同一帳號同時登入兩次時，以最上面那一列為準。
 *  3. 存檔帶有順序號碼（sid + seq），晚到的舊存檔不會蓋掉新的。
 */
function login(account, name) {
  account = normAccount(account);
  name = String(name || '').trim().slice(0, 20);
  if (!/^ptc[a-z0-9]+$/.test(account)) return { ok: false, error: '帳號必須是 ptc 開頭的學校帳號' };
  if (!name) return { ok: false, error: '請輸入姓名' };
  const sh = studentSheet(), hm = headerMap(sh);
  let rowNo = findRow(sh, hm, account);
  if (rowNo < 0) rowNo = createStudent(sh, hm, account, name);
  if (rowNo < 0) return { ok: false, busy: true, error: '系統現在比較忙，請稍等一下' };
  return { ok: true, student: readStudent(sh, hm, rowNo) };
}

function createStudent(sh, hm, account, name) {
  if (sh.getMaxRows() - sh.getLastRow() < 5) addSpareRows(sh);
  // 先用暫時代號佔一列，再把整列設成純文字後填入資料，避免 401-07 這類帳號被當成日期
  const token = 'new_' + Utilities.getUuid();
  sh.appendRow(hm.list.map((k, i) => i === hm.map.account ? token : ''));
  SpreadsheetApp.flush();
  const mine = findRows(sh, hm, token)[0];
  if (!mine) return -1;
  const t = now();
  sh.getRange(mine, 1, 1, hm.list.length).setNumberFormat('@');
  writeStudent(sh, hm, mine, { account: account, name: name, step: 1, xp: 0, completed: false, createdAt: t, updatedAt: t });
  SpreadsheetApp.flush();
  // 同一帳號同時登入兩次：保留最上面那一列，把後面多出來的空白新列清掉（不刪列，避免其他人的列號跑掉）
  const rows = findRows(sh, hm, account);
  for (let i = 1; i < rows.length; i++) {
    const d = readStudent(sh, hm, rows[i]);
    if (d.account.trim().toLowerCase() === account && d.step === 1 && d.xp === 0 && !EDITABLE_FIELDS.some(k => d[k])) {
      sh.getRange(rows[i], 1, 1, hm.list.length).clearContent();
    }
  }
  return rows.length ? rows[0] : -1;
}
function findRows(sh, hm, account) {
  const last = sh.getLastRow(), out = [];
  if (last < 2) return out;
  sh.getRange(2, hm.map.account + 1, last - 1, 1).getValues().forEach((r, i) => {
    if (String(r[0]).trim().toLowerCase() === account) out.push(i + 2);
  });
  return out;
}
function addSpareRows(sh) {
  withLock(() => {
    if (sh.getMaxRows() - sh.getLastRow() >= 5) return;
    const from = sh.getMaxRows();
    sh.insertRowsAfter(from, 100);
    sh.getRange(from + 1, 1, 100, sh.getMaxColumns()).setNumberFormat('@');
  });
}


/* 存檔順序：同一個分頁（sid）每次存檔號碼（seq）+1，記在快取。看過更新的號碼，就不寫舊的。 */
function seqKey(account, p) { return p.sid ? 'seq_' + account + '_' + String(p.sid).slice(0, 40) : ''; }
function newestSeq(key) { try { return Number(CacheService.getScriptCache().get(key)) || 0; } catch (e) { return 0; } }
function noteSeq(key, seq) {
  if (!key || !seq) return;
  try { if (newestSeq(key) < seq) CacheService.getScriptCache().put(key, String(seq), 21600); } catch (e) {}
}

/* 只寫指定的欄位（相鄰的欄位合併成一次寫入），其他欄位不碰 */
function writeCells(sh, hm, rowNo, s, keys) {
  const cols = keys.filter(k => hm.map[k] !== undefined).map(k => [hm.map[k], s[k] === undefined || s[k] === null ? '' : s[k]]).sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < cols.length;) {
    let j = i;
    while (j + 1 < cols.length && cols[j + 1][0] === cols[j][0] + 1) j++;
    sh.getRange(rowNo, cols[i][0] + 1, 1, j - i + 1).setValues([cols.slice(i, j + 1).map(c => c[1])]);
    i = j + 1;
  }
}

function saveProgress(p) {
  const account = normAccount(p.account);
  const started = Date.now();
  const key = seqKey(account, p), seq = Number(p.seq) || 0;
  noteSeq(key, seq);
  const sh = studentSheet(), hm = headerMap(sh);
  const rowNo = findRow(sh, hm, account);
  if (rowNo < 0) return { ok: false, noRow: true, error: '找不到這個帳號，請重新登入' };
  const s = readStudent(sh, hm, rowNo);
  if (s.account.trim().toLowerCase() !== account) return { ok: false, busy: true, error: '系統現在比較忙，請稍等一下' };
  if (key && seq && newestSeq(key) > seq) return { ok: true, stale: true, student: s }; // 已經有更新的存檔
  if (Date.now() - started > SAVE_DEADLINE_MS) return { ok: false, busy: true, error: '系統現在比較忙，請稍等一下' };
  const step = Math.min(TOTAL_STEPS + 1, Math.max(s.step, Number(p.step) || 1));
  s.step = step;
  s.xp = Math.min(TOTAL_STEPS * XP_PER_STEP, Math.max(s.xp, Number(p.xp) || 0)); // 只升不降，保護既有分數
  s.completed = step > TOTAL_STEPS;
  const f = p.fields || {};
  EDITABLE_FIELDS.forEach(k => {
    if (f[k] === undefined || f[k] === null) return;
    s[k] = String(f[k]).slice(0, MAX_FIELD_LEN);
  });
  s.updatedAt = now();
  writeCells(sh, hm, rowNo, s, ['step', 'xp', 'completed', 'updatedAt'].concat(EDITABLE_FIELDS)); // 照片欄位由上傳功能自己寫，這裡不碰
  SpreadsheetApp.flush(); // 確定寫進試算表才回報成功
  return { ok: true, student: readStudent(sh, hm, rowNo) };
}


function allStudents() {
  const sh = studentSheet(), hm = headerMap(sh);
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, hm.list.length).getValues()
    .filter(r => r[hm.map.account] && !/^new_/.test(String(r[hm.map.account])))
    .map(r => rowToStudent(r, hm))
    .filter((s, i, a) => a.findIndex(x => x.account.trim().toLowerCase() === s.account.trim().toLowerCase()) === i);
}

function resetStudent(account) {
  account = normAccount(account);
  return withLock(() => {
    const sh = studentSheet(), hm = headerMap(sh);
    const rowNo = findRow(sh, hm, account);
    if (rowNo < 0) return { ok: false, error: '找不到這個帳號' };
    const old = readStudent(sh, hm, rowNo);
    const s = { account: old.account, name: old.name, step: 1, xp: 0, completed: false, createdAt: old.createdAt, updatedAt: now() };
    writeStudent(sh, hm, rowNo, s); // 雲端硬碟的照片保留不刪
    return { ok: true, student: readStudent(sh, hm, rowNo) };
  });
}

/* ===================== 圖片上傳 ===================== */
function parseIds(v) {
  try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a.filter(x => /^[A-Za-z0-9_-]{10,}$/.test(x)) : []; } catch (e) { return []; }
}

function uploadImage(p) {
  const account = normAccount(p.account);
  const kind = UPLOAD_KINDS[p.kind];
  if (!kind) return { ok: false, error: '未知的上傳類型' };
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(p.dataUrl || ''));
  if (!m) return { ok: false, error: '圖片格式不正確，請重新選擇圖片' };
  const bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > MAX_IMAGE_BYTES) return { ok: false, error: '圖片太大了（超過 8MB）' };

  // 先確認帳號與張數，再存檔，避免產生沒人用的檔案
  const sh = studentSheet(), hm = headerMap(sh);
  const rowNo = findRow(sh, hm, account);
  if (rowNo < 0) return { ok: false, error: '找不到這個帳號，請重新登入' };
  const before = readStudent(sh, hm, rowNo);
  if (kind.multi && parseIds(before[kind.col]).length >= MAX_PHOTOS) return { ok: false, error: '最多只能上傳 ' + MAX_PHOTOS + ' 張' };

  const ext = m[1] === 'image/png' ? 'png' : (m[1] === 'image/webp' ? 'webp' : 'jpg');
  const stamp = Utilities.formatDate(new Date(), TZ, 'yyyyMMdd_HHmmss');
  const fileName = account + '_' + (before.name || '') + '_' + kind.label + '_' + stamp + '.' + ext;
  const file = getSubFolder(kind.folder).createFile(Utilities.newBlob(bytes, m[1], fileName));
  const share = safeShare(file);
  const fileId = file.getId();

  // 只寫照片那一格。寫完讀回來確認；同一位學生同時傳兩張而互相蓋掉時，會自動補一次
  for (let n = 0; n < 3; n++) {
    const row = findRow(sh, hm, account);
    if (row < 0) break;
    const s = readStudent(sh, hm, row);
    if (kind.multi) {
      const ids = parseIds(s[kind.col]);
      if (ids.indexOf(fileId) < 0) {
        if (ids.length >= MAX_PHOTOS) { trashQuietly(fileId); return { ok: false, error: '最多只能上傳 ' + MAX_PHOTOS + ' 張' }; }
        ids.push(fileId);
        s[kind.col] = JSON.stringify(ids);
      }
    } else {
      if (s[kind.col] && s[kind.col] !== fileId) trashQuietly(s[kind.col]); // 重新上傳時舊檔移到垃圾桶
      s[kind.col] = fileId;
    }
    s.updatedAt = now();
    writeCells(sh, hm, row, s, [kind.col, 'updatedAt']);
    SpreadsheetApp.flush();
    const back = readStudent(sh, hm, row);
    if (String(back[kind.col]).indexOf(fileId) >= 0) return { ok: true, fileId: fileId, share: share, student: back };
  }
  return { ok: false, busy: true, error: '系統現在比較忙，請稍等一下再傳一次' };
}

function removePhoto(p) {
  const account = normAccount(p.account);
  const fileId = String(p.fileId || '');
  const sh = studentSheet(), hm = headerMap(sh);
  const rowNo = findRow(sh, hm, account);
  if (rowNo < 0) return { ok: false, error: '找不到這個帳號' };
  const s = readStudent(sh, hm, rowNo);
  const ids = parseIds(s.patrolPhotos);
  const at = ids.indexOf(fileId);
  if (at < 0) return { ok: false, error: '找不到這張照片' };
  ids.splice(at, 1);
  s.patrolPhotos = JSON.stringify(ids);
  s.updatedAt = now();
  writeCells(sh, hm, rowNo, s, ['patrolPhotos', 'updatedAt']);
  SpreadsheetApp.flush();
  trashQuietly(fileId);
  return { ok: true, student: readStudent(sh, hm, rowNo) };
}

function trashQuietly(id) { try { DriveApp.getFileById(id).setTrashed(true); } catch (e) {} }

/* ===================== 雲端硬碟 ===================== */
function getRootFolder() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('ROOT_FOLDER_ID');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {} }
  const it = DriveApp.getFoldersByName(SYSTEM_NAME);
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder(SYSTEM_NAME);
  props.setProperty('ROOT_FOLDER_ID', folder.getId());
  return folder;
}
function getSubFolder(name) {
  const root = getRootFolder();
  const it = root.getFoldersByName(name);
  return it.hasNext() ? it.next() : root.createFolder(name);
}

/** 學校網域可能禁止公開分享：依序嘗試「知道連結的任何人」→「網域內知道連結者」→ 維持私人 */
function safeShare(item) {
  try { item.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); return 'anyone'; } catch (e) {}
  try { item.setSharing(DriveApp.Access.DOMAIN_WITH_LINK, DriveApp.Permission.VIEW); return 'domain'; } catch (e) {}
  return 'private';
}

/** 診斷用：在編輯器執行，確認雲端硬碟可寫入與分享層級 */
function testDriveAccess() {
  const folder = getRootFolder();
  const f = folder.createFile(Utilities.newBlob('test', 'text/plain', '_drive_test.txt'));
  const share = safeShare(f);
  Logger.log('資料夾：' + folder.getUrl());
  Logger.log('分享層級：' + share + '（anyone=任何人、domain=網域內、private=僅自己）');
  f.setTrashed(true);
}

/* ===================== 一鍵建表 ===================== */
function setupDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  PropertiesService.getScriptProperties().setProperty('SS_ID', ss.getId());

  let st = ss.getSheetByName('Students');
  if (!st) st = ss.insertSheet('Students');
  if (st.getLastColumn() === 0) {
    st.getRange(1, 1, 1, STUDENT_HEADERS.length).setValues([STUDENT_HEADERS]);
  } else {
    const have = st.getRange(1, 1, 1, st.getLastColumn()).getValues()[0].map(String);
    const missing = STUDENT_HEADERS.filter(h => have.indexOf(h) < 0);
    if (missing.length) st.getRange(1, have.length + 1, 1, missing.length).setValues([missing]);
  }
  st.setFrozenRows(1);
  // 全部設為純文字，避免學生輸入的「3/4」「6-1」被試算表自動轉成日期
  st.getRange(1, 1, st.getMaxRows(), st.getMaxColumns()).setNumberFormat('@');

  let cf = ss.getSheetByName('Config');
  if (!cf) cf = ss.insertSheet('Config');
  cf.getRange(1, 1, 1, 3).setValues([['key', 'value', 'note']]);
  const keys = cf.getLastRow() > 1 ? cf.getRange(2, 1, cf.getLastRow() - 1, 1).getValues().map(r => String(r[0])) : [];
  const add = CONFIG_DEFAULTS.filter(r => keys.indexOf(r[0]) < 0);
  if (add.length) cf.getRange(cf.getLastRow() + 1, 1, add.length, 3).setValues(add);
  cf.setFrozenRows(1);

  const def = ss.getSheetByName('工作表1') || ss.getSheetByName('Sheet1');
  if (def && def.getLastRow() === 0 && ss.getSheets().length > 2) ss.deleteSheet(def);

  const root = getRootFolder();
  Object.keys(UPLOAD_KINDS).forEach(k => getSubFolder(UPLOAD_KINDS[k].folder));

  const msg = '✅ 資料庫建置完成！\n\n1. 請到 Config 工作表把 teacherPwd 改成你的教師密碼\n2. 照片會存在雲端硬碟資料夾：\n' + root.getUrl() + '\n3. 接著部署為網頁應用程式（執行身分：我／存取權：所有人）';
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { Logger.log(msg); }
}

/* ===================== 檢查重點 v1.0（2026-12-31）=====================
 * 三個分頁：學習單檢查（Claude 或老師寫的重點）、檢查申請（請 Claude 細看）、檢查規則（老師可以自己改的提醒）
 * 只有帶教師密碼的 getStudents、requestCheck 會用到，學生登入、存檔都不經過這裡，也不使用學生存檔的鎖。
 */
const CK_REVIEW = '學習單檢查', CK_REQUEST = '檢查申請', CK_RULES = '檢查規則';
const CK_REVIEW_HEADERS = ['帳號', '姓名', '班級', '分類', '重點', '要補寫', '依據存檔時間', '檢查日期', '寫的人', '作答指紋'];
const CK_REQUEST_HEADERS = ['申請時間', '班級', '狀態', '完成時間', '檢查人數', '說明'];
function ckRows_(ss, name) { // 分頁還沒建立時回空的，不影響主控台
  try {
    const sh = ss.getSheetByName(name);
    if (!sh || sh.getLastRow() < 2) return [];
    const v = sh.getDataRange().getDisplayValues(), h = v[0].map(x => x.trim());
    return v.slice(1).map((r, i) => { const o = { _row: i + 2 }; h.forEach((k, j) => { if (k) o[k] = r[j]; }); return o; });
  } catch (e) { return []; }
}
function ckSheet_(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name, ss.getNumSheets());
    sh.getRange(1, 1, sh.getMaxRows(), headers.length).setNumberFormat('@');
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
function ckFp_(s, fields) { // 作答內容的指紋：只重新存檔、內容沒變時不會變
  const t = fields.map(k => String(s[k] === undefined || s[k] === null ? '' : typeof s[k] === 'object' ? JSON.stringify(s[k]) : s[k]).replace(/"_(updated|complete)":[^,}]*,?/g, '')).join('\u001f');
  return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, t, Utilities.Charset.UTF_8).slice(0, 6).map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
}
function ckTime_(t) { // 9:08 和 09:08 視為同一時間
  const m = String(t || '').match(/(\d{4})\D(\d{1,2})\D(\d{1,2})(?:\D+(\d{1,2}):(\d{2}))?/);
  return m ? m.slice(1).map(x => ('0' + (x || 0)).slice(-2)).join('') : '';
}
function ckState_(ss) {
  const out = { waiting: [], last: null };
  ckRows_(ss, CK_REQUEST).forEach(r => {
    if (r['狀態'] === '等待中') out.waiting.push({ at: r['申請時間'], className: r['班級'] });
    else if (r['狀態'] === '已完成') out.last = { at: r['完成時間'], className: r['班級'], note: r['檢查人數'] ? '看了 ' + r['檢查人數'] + ' 人' : '' };
  });
  return out;
}
/* getStudents 多回傳的內容；students 每一筆會加上 fp */
function ckExtras_(ss, students, keyName, timeName, fields) {
  const by = {};
  students.forEach(s => { s.fp = ckFp_(s, fields); by[String(s[keyName]).trim().toLowerCase()] = s; });
  const reviews = ckRows_(ss, CK_REVIEW);
  reviews.forEach(r => { // 新寫的重點還沒有指紋：存檔時間對得上就補上去
    const s = by[String(r['帳號'] || '').trim().toLowerCase()];
    if (!s || r['作答指紋'] || !r['依據存檔時間'] || ckTime_(r['依據存檔時間']) !== ckTime_(s[timeName])) return;
    r['作答指紋'] = s.fp;
    try { ss.getSheetByName(CK_REVIEW).getRange(r._row, CK_REVIEW_HEADERS.length).setNumberFormat('@').setValue(s.fp); } catch (e) {}
  });
  return { reviews: reviews, checkRequest: ckState_(ss), checkRules: ckRows_(ss, CK_RULES) };
}
/* 請 Claude 細看：只記一筆，不會自動開始 */
function ckRequest_(ss, className) {
  const cls = String(className || '').trim();
  if (!/^[\w\u4E00-\u9FFF-]{0,10}$/.test(cls)) return { ok: false, success: false, error: '班級格式錯誤', message: '班級格式錯誤' };
  const lock = LockService.getDocumentLock(); // 和學生存檔的鎖分開
  if (lock && !lock.tryLock(5000)) return { ok: false, success: false, error: '系統忙碌，請再按一次', message: '系統忙碌，請再按一次' };
  try {
    if (!ckState_(ss).waiting.some(w => !w.className || w.className === cls)) {
      const sh = ckSheet_(ss, CK_REQUEST, CK_REQUEST_HEADERS), row = sh.getLastRow() + 1;
      sh.getRange(row, 1, 1, CK_REQUEST_HEADERS.length).setNumberFormat('@').setValues([[Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm'), cls, '等待中', '', '', '']]);
      SpreadsheetApp.flush();
    }
    return { ok: true, success: true, checkRequest: ckState_(ss) };
  } finally { if (lock) lock.releaseLock(); }
}
/* 老師直接在「學習單檢查」改分類、重點、要補寫時，記下是老師寫的；指紋清空，下次打開主控台再補 */
function ckOnEdit_(e, sheetName, keyName, timeName) {
  try {
    const rg = e.range, sh = rg.getSheet();
    if (sh.getName() !== CK_REVIEW || rg.getColumn() > 6 || rg.getLastColumn() < 4) return;
    const v = e.source.getSheetByName(sheetName).getDataRange().getDisplayValues(), k = v[0].indexOf(keyName), t = v[0].indexOf(timeName), saved = {};
    v.slice(1).forEach(r => { const a = String(r[k]).trim().toLowerCase(); if (a && !(a in saved)) saved[a] = r[t]; });
    for (let i = Math.max(rg.getRow(), 2); i <= rg.getLastRow(); i++) {
      const acc = String(sh.getRange(i, 1).getDisplayValue()).trim().toLowerCase();
      if (acc) sh.getRange(i, 7, 1, 4).setNumberFormat('@').setValues([[saved[acc] || '', Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd'), '老師', '']]);
    }
  } catch (err) { console.error(err); }
}
function withChecks(list) { return Object.assign({ ok: true, data: list }, ckExtras_(getSS(), list, 'account', 'updatedAt', EDITABLE_FIELDS)); }
function onEdit(e) { ckOnEdit_(e, 'Students', 'account', 'updatedAt'); }
