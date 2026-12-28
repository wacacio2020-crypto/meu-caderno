/* =====================================================================
 * Ponte entre cadernos — Fase 5: Meu Caderno ligado à casa comum.
 * ---------------------------------------------------------------------
 * Desenho completo em ponte-cadernos/DESENHO.md (fora do app). Resumo:
 * - Casa comum = projeto Firebase dedicado "ponte-cadernos" (gratuito,
 *   sem cartão), segunda conexão ao lado da conexão normal do Meu
 *   Caderno (API modular, a mesma do firebase-adapter.js).
 * - A chave da ponte nasce DESLIGADA neste aparelho. Desligada, o Meu
 *   Caderno se comporta exatamente como antes desta fase.
 * - Conectar a ponte é dentro do app, depois do PIN/biometria. A tela
 *   de bloqueio continua só com PIN/biometria, sem Google na entrada.
 * - Conectar usa a janela do Google do PRÓPRIO Meu Caderno (authDomain
 *   igual ao domínio do site, fluxo que funciona) e aplica a credencial
 *   fresca na segunda conexão da casa comum (signInWithCredential). O
 *   caminho direto na casa comum (ponte-cadernos.firebaseapp.com) se
 *   perdia entre domínios em 2026-12-21: a janela abria, ele escolhia o
 *   e-mail, caía para a mesma tela (redirect), a página recarregava,
 *   pedia o PIN e voltava sem conta e sem mensagem. Agora não sai desta
 *   tela nem pede PIN de novo; backup/ensaio continuam válidos; e
 *   conectar nunca termina em silêncio: ou conecta no painel, ou o erro
 *   fica gravado e visível no painel (store.connectError), com código,
 *   até conectar de verdade. Volta antiga de redirect ainda é tratada.
 * - O Meu Caderno sincroniza por retrato inteiro (snapshot). A ponte
 *   lê e escreve dentro do mesmo db, sem mudar o formato dele:
 *   exclusão que chega pela ponte entra também no syncDeletedNotes,
 *   para um retrato velho de outro aparelho não ressuscitar a nota na
 *   mescla (mcMergeSnapshot). A trava state.applying evita a ponte
 *   disparar a si mesma ao aplicar o que veio da casa.
 * - Editar a mesma nota em dois cadernos: a edição mais recente fica
 *   na nota e a outra vira cópia "#conflito" — nenhum texto se perde.
 * - Exclusão definitiva só propaga com lápide (tombstone); nota que
 *   simplesmente não está na casa nunca apaga nada aqui. Lixeira
 *   (deleted=true aqui) é estado da nota e viaja como trashed.
 * - Nota com senha (secret) NÃO viaja. Se ganhar senha depois de
 *   viajar, a cópia aberta sai da casa comum e dos outros cadernos.
 * - Anexo: o código do Drive original nunca viaja (drive.file de um
 *   app não abre no outro). A nota viaja com aviso no lugar do anexo;
 *   a cópia do arquivo entra na fase de anexos. O mapa local guarda o
 *   cartão do anexo para recolocar quando a nota voltar.
 * - Prioridade (alta/media/baixa), situação (fazer/fazendo/feito) e
 *   vencimento: desde 2026-12-18 o Meu Caderno cria e edita esses
 *   campos (note.priority/status/dueDate) e eles viajam nos campos
 *   comuns da casa. Nota antiga sem o campo aqui preserva o que veio
 *   da casa — editar aqui nunca apaga o que outro caderno colocou.
 *   O histórico (history) fica só aqui.
 * - O mapa origem<->casa fica FORA das notas (localStorage próprio),
 *   chaveado pelo sharedId da casa.
 * ===================================================================== */
(function () {
'use strict';
var PONTE_APP = 'meu';
var PONTE_CONFIG = {
  apiKey: 'AIzaSyD3CptpYPpqsGfme8Uyf5oCChdi2oL8L_A',
  authDomain: 'ponte-cadernos.firebaseapp.com',
  projectId: 'ponte-cadernos',
  storageBucket: 'ponte-cadernos.firebasestorage.app',
  messagingSenderId: '789954540262',
  appId: '1:789954540262:web:febdd1797cd8fd44694127'
};
var PONTE_KEY = 'meu-caderno-ponte-v1';
// Marca de "saí para o Google nesta mesma tela e vou voltar": fica no
// localStorage para sobreviver à ida e à volta (a página recarrega e
// pede o PIN de novo). Backup/ensaio moram no store da ponte, também
// no localStorage, então continuam válidos na volta.
var REDIRECT_FLAG = 'meu-caderno-ponte-login-pendente';
var ALLOWED_EMAIL = 'wacacio2020@gmail.com';
var CDN = 'https://www.gstatic.com/firebasejs/11.10.0/';

function storeDefault() {
  return {
    enabled: false,          // chave deste aparelho; nasce desligada
    backupAt: null,          // backup feito pelo painel da ponte
    dryRunAt: null,          // ensaio sem gravar feito
    dryRun: null,            // relatório do último ensaio
    migratedAt: null,
    lastSyncAt: null,
    lastError: '',
    connectError: null,   // erro de conectar persistente no painel {message, code, at}
    map: {},                 // sharedId -> {localId, baseRev, baseHash, localHash, preserved, appliedReminderAt, driveCards, localImage}
    books: {},               // nome do caderno -> {sharedBookId, baseRev}
    pendingDeletes: [],      // sharedIds aguardando confirmação (guarda de sumiço em massa)
    warnings: { protegida: 0, grande: 0, anexos: 0 }
  };
}
var store = (function () {
  try {
    var raw = JSON.parse(localStorage.getItem(PONTE_KEY) || 'null');
    if (raw && typeof raw === 'object') return Object.assign(storeDefault(), raw);
  } catch (e) { /* segue com o padrão */ }
  return storeDefault();
})();
function saveStore() {
  try { localStorage.setItem(PONTE_KEY, JSON.stringify(store)); }
  catch (e) { console.error('Ponte: não consegui guardar o mapa da ponte:', e); }
}
var state = {
  backend: null,
  user: null,              // {uid, email, name, photo} na casa comum
  configEnabled: true,     // interruptor geral da casa (ponteConfig/main)
  unsubscribers: [],
  listening: false,
  syncing: false,
  syncQueued: false,
  applying: false,         // aplicando o que veio da casa (não ecoar)
  pullPending: false,
  warnedMassDelete: false,
  lastCounts: null
};
function nowIso() { return new Date().toISOString(); }
function fmtDateTime(iso) {
  var d = new Date(iso);
  return isFinite(d.getTime())
    ? d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '';
}
function escP(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function normPriorityP(v) {
  v = String(v || '').toLowerCase();
  if (v === 'alta' || v === 'high') return 'alta';
  if (v === 'media' || v === 'média' || v === 'medium') return 'media';
  if (v === 'baixa' || v === 'low') return 'baixa';
  return null;
}
function normStatusP(v) {
  v = String(v || '').toLowerCase();
  if (v === 'fazer' || v === 'a-fazer' || v === 'a fazer' || v === 'todo') return 'fazer';
  if (v === 'fazendo' || v === 'doing' || v === 'em andamento') return 'fazendo';
  if (v === 'feito' || v === 'feita' || v === 'done') return 'feito';
  return null;
}
function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}
function toastP(msg, ms) {
  try { if (typeof toast === 'function') { toast(msg, ms || 6500); return; } } catch (e) {}
  console.log(msg);
}
function unlocked() {
  var lock = document.getElementById('mcLock');
  if (lock && !lock.hidden) return false;
  var idle = document.getElementById('mcIdleLock');
  if (idle && idle.style.display && idle.style.display !== 'none') return false;
  return true;
}
function notes() { return Array.isArray(db.notes) ? db.notes : []; }
function noteById(localId) {
  return notes().find(function (n) { return String(n.id) === String(localId); }) || null;
}
function persistP() {
  state.applying = true;
  try { persist(); } finally { state.applying = false; }
}
function renderP() { try { if (typeof render === 'function') render(); } catch (e) {} }

/* ---------------- hash do conteúdo (impressão digital) ----------------
 * Idêntico ao dos outros cadernos, para a mesma nota ter a mesma
 * impressão nos cinco (adoção sem duplicar depende disso):
 * - contentText NÃO entra: é texto derivado e cada caderno deriva do
 *   seu jeito; se entrasse, os cadernos ficariam se empurrando.
 * - entra o bookId (estável), não o nome da pasta. */
async function ponteHash(texto) {
  var data = new TextEncoder().encode(String(texto));
  if (window.crypto && crypto.subtle) {
    var digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  var out = '';
  var h1 = 0x811c9dc5, h2 = 0x01000193;
  for (var round = 0; round < 8; round++) {
    for (var i = 0; i < data.length; i++) {
      h1 = Math.imul(h1 ^ data[i], 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (data[i] + round), 0x85ebca6b) >>> 0;
    }
    out += (h1 ^ h2).toString(16).padStart(8, '0');
  }
  return out.slice(0, 64);
}
async function contentHash(draft) {
  var base = {
    title: draft.title || '',
    contentHtml: draft.contentHtml || '',
    bookId: draft.bookId || null,
    tags: (draft.tags || []).slice().sort(),
    favorite: !!draft.favorite,
    pinned: !!draft.pinned,
    archived: !!draft.archived,
    trashed: !!draft.trashed,
    priority: draft.priority || null,
    status: draft.status || null,
    dueDate: draft.dueDate || null,
    reminderAt: draft.reminderAt || null,
    order: draft.order == null ? null : draft.order,
    attachments: (draft.attachments || []).map(function (a) { return a.ponteDriveId || a.nome || ''; })
  };
  return ponteHash(JSON.stringify(base));
}
function slug(nome) {
  return String(nome || 'geral').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'geral';
}
function cleanDoc(doc) {
  var out = {};
  Object.keys(doc || {}).forEach(function (k) { if (doc[k] !== undefined) out[k] = doc[k]; });
  return out;
}
function plainTextOf(html) {
  var div = document.createElement('div');
  div.innerHTML = html || '';
  return (div.textContent || '').replace(/\s+/g, ' ').trim();
}
function sanitizeP(html) {
  try {
    if (window.__mcSanitize) return window.__mcSanitize(html || '');
  } catch (e) {}
  return html || '';
}

/* ---------------- anexos nesta fase ----------------
 * O código do Drive original nunca viaja. No lugar de cada cartão de
 * anexo (data-drive-id) vai um aviso no texto da nota comum; o mapa
 * local guarda o cartão inteiro para recolocar quando a nota voltar
 * editada de outro caderno. A miniatura (note.image) embutida pequena
 * viaja como anexo inline; a original fica guardada no mapa. */
function placeholderHtml(meta, i) {
  var key = slug(meta.nome) + '-' + i;
  var onde = meta.origem === PONTE_APP
    ? 'ficou no Meu Caderno (a cópia pela ponte chega na fase de anexos)'
    : 'ficou em outro caderno (a cópia pela ponte chega na fase de anexos)';
  return '<p data-ponte-anexo="' + key + '">📎 Anexo "' + escP(meta.nome) + '" ' + onde + '.</p>';
}
function stripPlaceholders(html) {
  if (!html || String(html).indexOf('data-ponte-anexo') < 0) return html || '';
  var div = document.createElement('div');
  div.innerHTML = html || '';
  div.querySelectorAll('[data-ponte-anexo]').forEach(function (el) { el.remove(); });
  return div.innerHTML;
}
function draftHtmlAndAtts(note, entry) {
  var div = document.createElement('div');
  div.innerHTML = note.html || '';
  var driveCards = [];
  var metas = [];
  div.querySelectorAll('[data-drive-id]').forEach(function (card) {
    var nome = card.getAttribute('data-drive-name') || 'arquivo';
    driveCards.push({ nome: nome, html: card.outerHTML });
    if (metas.length < 20) {
      metas.push({
        nome: String(nome).slice(0, 200),
        tipo: card.getAttribute('data-drive-type') || 'arquivo',
        tamanho: Number(card.getAttribute('data-drive-size')) || null,
        ponteDriveId: null, origem: PONTE_APP, fonte: 'gdrive',
        kind: card.getAttribute('data-drive-kind') || 'arquivo'
      });
    }
    var p = document.createElement('p');
    p.setAttribute('data-ponte-anexo', slug(nome) + '-' + (metas.length - 1));
    p.textContent = '📎 Anexo "' + nome + '" ficou no Meu Caderno (a cópia pela ponte chega na fase de anexos).';
    card.replaceWith(p);
  });
  var localImage = (typeof note.image === 'string' && note.image) ? note.image : null;
  if (localImage && localImage.indexOf('data:image/') === 0 && localImage.length <= 220000 && metas.length < 20) {
    metas.push({
      nome: 'imagem-da-nota', tipo: 'image/jpeg', tamanho: null,
      ponteDriveId: null, origem: PONTE_APP, fonte: 'inline', dados: localImage
    });
  }
  var html = div.innerHTML;
  var hasPlaceholder = html.indexOf('data-ponte-anexo') >= 0;
  if (!driveCards.length && !localImage) {
    if (entry && entry.preserved && Array.isArray(entry.preserved.attachments) &&
        entry.preserved.attachments.length && hasPlaceholder) {
      // Nota que veio de outro caderno com aviso de anexo: devolve os
      // registros como estavam, para não apagar o anexo da casa.
      return { html: html, metas: entry.preserved.attachments.slice(0, 20), driveCards: driveCards, localImage: null };
    }
    return { html: note.html || '', metas: [], driveCards: driveCards, localImage: null };
  }
  if (localImage && metas.some(function (m) { return m.fonte === 'inline'; }) && !hasPlaceholder) {
    html += placeholderHtml(metas[metas.length - 1], metas.length - 1);
  }
  return { html: html, metas: metas, driveCards: driveCards, localImage: localImage };
}

/* ---------------- tradução Meu Caderno -> formato comum ---------------- */
function noteSkipReason(n) {
  if (n.secret && n.secret.data) return 'protegida';
  if ((n.html || '').length > 900000) return 'grande';
  return null;
}
function isEmptyNote(n) {
  return !String(n.title || '').trim() && !plainTextOf(n.html || '') &&
    !/<img|data-drive-id/.test(n.html || '') && !n.image;
}
async function sharedBookIdForName(name) {
  var entry = store.books[name];
  if (entry && entry.sharedBookId) return entry.sharedBookId;
  var hash = await ponteHash(slug(name));
  return 'livro-' + hash.slice(0, 16);
}
function entryForNote(note) {
  var entries = Object.keys(store.map)
    .map(function (sharedId) { return Object.assign({ sharedId: sharedId }, store.map[sharedId]); })
    .filter(function (e) { return String(e.localId) === String(note.id); });
  if (entries.length <= 1) return entries[0] || null;
  // Id local repetido (ids curtos do Meu Caderno): desempata pelo
  // sharedId determinístico com sufixo, calculado no rascunho.
  return entries;
}
async function buildDraft(note) {
  var entry = entryForNote(note);
  var sameIdCount = notes().filter(function (n) { return String(n.id) === String(note.id); }).length;
  var sharedId;
  if (Array.isArray(entry)) sharedId = null;
  else if (entry) sharedId = entry.sharedId;
  else if (sameIdCount > 1) sharedId = null;
  else sharedId = PONTE_APP + ':' + note.id;
  var singleEntry = Array.isArray(entry) ? null : entry;
  var preserved = (singleEntry && singleEntry.preserved) || {};
  var bookName = String(note.book || (db.books && db.books[0]) || 'Meu Caderno').slice(0, 120);
  var parts = draftHtmlAndAtts(note, singleEntry);
  // Lembrete: a data viaja, mas só o caderno de origem apita. Se o
  // lembrete veio de outro caderno e aqui ninguém mexeu, ele volta
  // como estava (preservado), sem apitar aqui.
  var reminderAt = note.reminder ? String(note.reminder) : null;
  var reminderOriginApp = reminderAt ? PONTE_APP : null;
  if (preserved.reminderOriginApp && preserved.reminderOriginApp !== PONTE_APP &&
      singleEntry && reminderAt === (singleEntry.appliedReminderAt || null)) {
    reminderAt = preserved.reminderAt || null;
    reminderOriginApp = preserved.reminderOriginApp;
  }
  var draft = {
    sharedId: sharedId || PONTE_APP + ':' + note.id,
    schemaVersion: 1,
    title: String(note.title || '').slice(0, 500),
    contentHtml: parts.html,
    contentText: plainTextOf(parts.html).slice(0, 300000),
    bookId: await sharedBookIdForName(bookName),
    bookName: bookName,
    tags: Array.from(new Set((note.tags || []).map(function (t) { return String(t).replace(/^#/, ''); }))).slice(0, 50),
    favorite: !!note.favorite,
    pinned: !!note.pinned,
    archived: !!note.archived,
    trashed: !!note.deleted,
    trashedAt: note.deleted ? (note.trashedAt || note.updated || nowIso()) : null,
    // Prioridade/situação/vencimento: o campo da nota aqui manda
    // (inclusive limpar, que grava null). Nota antiga sem o campo
    // preserva o que veio da casa, sem apagar o de outro caderno.
    priority: ('priority' in note) ? normPriorityP(note.priority) : normPriorityP(preserved.priority),
    status: ('status' in note) ? normStatusP(note.status) : normStatusP(preserved.status),
    dueDate: ('dueDate' in note) ? (note.dueDate ? String(note.dueDate).slice(0, 40) : null)
                                   : (preserved.dueDate || null),
    reminderAt: reminderAt,
    reminderOriginApp: reminderOriginApp,
    order: typeof note.ord === 'number' ? note.ord : null,
    createdAt: note.created || note.updated || nowIso(),
    editedAt: note.updated || nowIso(),
    rev: 1,
    updatedByApp: PONTE_APP,
    contentHash: '',
    attachments: parts.metas,
    origins: { meu: String(note.id) },
    conflictOf: null,
    conflictReason: null
  };
  draft.contentHash = await contentHash(draft);
  if (!sharedId) {
    draft.sharedId = PONTE_APP + ':' + note.id + '-' + draft.contentHash.slice(0, 8);
    if (Array.isArray(entry)) {
      singleEntry = entry.find(function (e) { return e.sharedId === draft.sharedId; }) || null;
    }
  }
  return { draft: draft, entry: singleEntry, driveCards: parts.driveCards, localImage: parts.localImage };
}

/* ---------------- lógica de decisão na casa (transação) ----------------
 * A mesma das fases anteriores e da prova isolada. tx = { getNote,
 * getTombstone, setNote, deleteNote, setTombstone, getBook, setBook }.
 * Todas as leituras acontecem antes das gravações. */
async function txConflictCopy(tx, loser, reason) {
  var copyId = String(loser.sharedId).slice(0, 170) + '--conflito-' + String(loser.contentHash || '').slice(0, 8);
  var existing = await tx.getNote(copyId);
  if (existing) return existing;
  var tags = Array.from(new Set((loser.tags || []).concat(['conflito']))).slice(0, 50);
  if (tags.indexOf('conflito') < 0) tags[tags.length - 1] = 'conflito';
  var copy = Object.assign({}, loser, {
    sharedId: copyId,
    title: (String(loser.title || 'Sem título').slice(0, 470) + ' (cópia de conflito)').slice(0, 500),
    tags: tags,
    rev: 1,
    conflictOf: loser.sharedId,
    conflictReason: reason,
    origins: {}
  });
  copy.contentHash = await contentHash(copy);
  tx.setNote(copy);
  return copy;
}
async function txPutNote(tx, draft, baseRev) {
  var tomb = await tx.getTombstone(draft.sharedId);
  var existing = await tx.getNote(draft.sharedId);
  if (tomb) {
    if (draft.contentHash === tomb.lastHash) return { status: 'bloqueada-por-lapide', main: null, copy: null };
    var copyT = await txConflictCopy(tx, draft, 'exclusao');
    return { status: 'bloqueada-por-lapide-com-copia', main: null, copy: copyT };
  }
  if (!existing) {
    var docNew = Object.assign({}, draft, { rev: 1 });
    tx.setNote(docNew);
    return { status: 'criada', main: docNew, copy: null };
  }
  if (existing.contentHash === draft.contentHash) {
    var origins = Object.assign({}, existing.origins || {}, draft.origins || {});
    if (JSON.stringify(origins) !== JSON.stringify(existing.origins || {})) {
      tx.setNote(Object.assign({}, existing, { origins: origins })); // só metadado, mesma revisão
    }
    return { status: 'sem-mudanca', main: Object.assign({}, existing, { origins: origins }), copy: null };
  }
  if (baseRev === existing.rev) {
    var doc = Object.assign({}, draft, {
      rev: existing.rev + 1,
      origins: Object.assign({}, existing.origins || {}, draft.origins || {})
    });
    tx.setNote(doc);
    return { status: 'atualizada', main: doc, copy: null };
  }
  // Edição simultânea: a mais recente fica, a outra vira cópia.
  var incomingWins = draft.editedAt > existing.editedAt ||
    (draft.editedAt === existing.editedAt && draft.contentHash > existing.contentHash);
  if (incomingWins) {
    var copy = await txConflictCopy(tx, existing, 'edicao');
    var docWin = Object.assign({}, draft, {
      rev: existing.rev + 1,
      origins: Object.assign({}, existing.origins || {}, draft.origins || {})
    });
    tx.setNote(docWin);
    return { status: 'conflito', main: docWin, copy: copy, winner: PONTE_APP };
  }
  var copyLose = await txConflictCopy(tx, draft, 'edicao');
  return { status: 'conflito', main: existing, copy: copyLose, winner: existing.updatedByApp };
}
async function txDeleteNote(tx, sharedId, opts) {
  var o = opts || {};
  var tomb = await tx.getTombstone(sharedId);
  if (tomb) return { status: 'ja-excluida', copy: null };
  var existing = await tx.getNote(sharedId);
  var copy = null;
  // Editou em outro caderno ao mesmo tempo: o texto vira cópia antes
  // de excluir. Exceção: nota que ganhou senha — a cópia aberta tem
  // que sair da casa, sem deixar cópia aberta para trás.
  if (existing && !o.semCopia && o.baseRev !== existing.rev && existing.contentHash !== o.lastHash) {
    copy = await txConflictCopy(tx, existing, 'exclusao');
  }
  var rev = (existing ? existing.rev : (o.baseRev || 0)) + 1;
  tx.setTombstone({
    sharedId: sharedId,
    rev: rev,
    deletedAt: o.deletedAt || nowIso(),
    deletedByApp: PONTE_APP,
    lastHash: existing ? existing.contentHash : (o.lastHash || null),
    reason: o.reason || null
  });
  if (existing) tx.deleteNote(sharedId);
  return { status: 'excluida', copy: copy };
}
async function txPutBook(tx, book, baseRev) {
  var existing = await tx.getBook(book.sharedBookId);
  if (!existing) {
    var docNew = Object.assign({}, book, { rev: 1 });
    tx.setBook(docNew);
    return { status: 'criado', main: docNew };
  }
  var same = existing.name === book.name && (existing.color || null) === (book.color || null) &&
    !!existing.deleted === !!book.deleted &&
    (existing.order == null ? null : existing.order) === (book.order == null ? null : book.order);
  if (same) return { status: 'sem-mudanca', main: existing };
  if (baseRev === existing.rev || String(book.editedAt || '') >= String(existing.editedAt || '')) {
    var doc = Object.assign({}, book, { rev: existing.rev + 1 });
    tx.setBook(doc);
    return { status: 'atualizado', main: doc };
  }
  return { status: 'conflito', main: existing };
}

/* ---------------- conectar com o Google: janelinha ou mesma tela ----------------
 * A janelinha (signInWithPopup) é o caminho normal. Se o navegador
 * bloquear, o ambiente não tiver janelinha, ou a janela fechar sem o
 * resultado chegar aqui (auth/popup-closed-by-user, cancelamento ou
 * retorno sem conta — o retorno entre domínios pode se perder, e foi
 * o que aconteceu em 2026-12-21), o Google abre nesta mesma tela
 * (signInWithRedirect) sem o usuário mexer em configuração nenhuma;
 * na volta, handleRedirectReturn() trata o retorno e reabre o painel
 * depois do PIN. Antes de cair para a mesma tela, confere se a conta
 * já entrou por trás (auth.currentUser): se entrou, conecta direto. */
function redirectFlagAt() {
  try {
    var at = Number(localStorage.getItem(REDIRECT_FLAG) || 0);
    return at > 0 && Date.now() - at < 60 * 60 * 1000 ? at : 0;
  } catch (e) { return 0; }
}
function setRedirectFlag() {
  try { localStorage.setItem(REDIRECT_FLAG, String(Date.now())); } catch (e) {}
}
function clearRedirectFlag() {
  try { localStorage.removeItem(REDIRECT_FLAG); } catch (e) {}
}
function popupReturnLostError(e) {
  var code = e && e.code ? String(e.code) : '';
  return code === 'auth/popup-blocked' ||
    code === 'auth/operation-not-supported-in-this-environment' ||
    code === 'auth/web-storage-unsupported' ||
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    code === 'auth/no-user-after-popup';
}
function redirectSignIn(f, provider) {
  setRedirectFlag();
  toastP('🌉 A janelinha do Google não confirmou a conta aqui. Vou abrir o Google nesta mesma tela; depois você volta para o Meu Caderno, desbloqueia com o PIN e o painel da ponte reabre conectado.', 9000);
  return Promise.resolve()
    .then(function () { return f.authM.signInWithRedirect(f.auth, provider); })
    .then(function () {
      // A página está saindo para o Google: não é erro nem conexão
      // pronta. O aviso acima já explicou; connect() só reconhece.
      var e = new Error('abrindo o Google nesta mesma tela');
      e.code = 'ponte/redirecting';
      throw e;
    }, function (e) {
      clearRedirectFlag();
      throw e;
    });
}
function popupOrRedirect(f) {
  var provider = new f.authM.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account', login_hint: ALLOWED_EMAIL });
  var popup;
  try {
    // Chamado de forma síncrona no clique quando os módulos já estão
    // carregados: é isso que mantém o gesto e evita o bloqueio.
    popup = f.authM.signInWithPopup(f.auth, provider);
  } catch (e) {
    popup = Promise.reject(e);
  }
  return Promise.resolve(popup).then(function (cred) {
    var user = (cred && cred.user) || (f.auth && f.auth.currentUser) || null;
    if (!user) {
      var e = new Error('o Google não confirmou a conta');
      e.code = 'auth/no-user-after-popup';
      throw e;
    }
    return user;
  }).catch(function (e) {
    if (popupReturnLostError(e)) {
      // A conta pode ter entrado por trás mesmo com o retorno da
      // janela perdido: se já há usuário, conecta sem sair da tela.
      if (f.auth && f.auth.currentUser) return f.auth.currentUser;
      return redirectSignIn(f, provider);
    }
    throw e;
  });
}

/* ---------------- backend: casa comum de verdade (Firestore modular) ---------------- */
function realBackend() {
  var fb = null;
  var loading = null;
  function load() {
    if (fb) return Promise.resolve(fb);
    if (!loading) {
      loading = Promise.all([
        import(CDN + 'firebase-app.js'),
        import(CDN + 'firebase-auth.js'),
        import(CDN + 'firebase-firestore.js')
      ]).then(function (mods) {
        var appM = mods[0], authM = mods[1], fsM = mods[2];
        var app = appM.getApps().find(function (a) { return a.name === 'ponte'; }) ||
          appM.initializeApp(PONTE_CONFIG, 'ponte');
        fb = { authM: authM, fsM: fsM, auth: authM.getAuth(app), db: fsM.getFirestore(app) };
        return fb;
      }).catch(function (e) { loading = null; throw e; });
    }
    return loading;
  }
  function refs(f) {
    var base = ['users', state.user.uid];
    return {
      notes: f.fsM.collection.apply(null, [f.db].concat(base, ['sharedNotes'])),
      books: f.fsM.collection.apply(null, [f.db].concat(base, ['sharedBooks'])),
      tombstones: f.fsM.collection.apply(null, [f.db].concat(base, ['tombstones'])),
      config: f.fsM.doc.apply(null, [f.db].concat(base, ['ponteConfig', 'main']))
    };
  }
  return {
    init: function () { return true; },
    onAuth: function (cb) {
      var unsub = null, cancelled = false;
      load().then(function (f) {
        if (!cancelled) unsub = f.authM.onAuthStateChanged(f.auth, cb);
      }).catch(function (e) {
        console.error('Ponte: falha ao iniciar a segunda conexão:', e);
        cb(null);
      });
      return function () { cancelled = true; if (unsub) unsub(); };
    },
    signIn: function () {
      // Com os módulos já carregados (o painel carrega ao abrir), a
      // janelinha abre DIRETO no clique, sem await antes: é o gesto
      // do clique que o navegador exige para não bloquear a janela.
      // Se mesmo assim bloquear (aparelho/aplicativo sem janelinha),
      // cai sozinho para abrir o Google nesta mesma tela.
      if (fb) return popupOrRedirect(fb);
      return load().then(popupOrRedirect);
    },
    signInWithCredential: function (cred) {
      // Aplica na casa comum a credencial fresca capturada pelo Google
      // do Meu Caderno (mesmo domínio do site). Primeiro idToken +
      // accessToken; se a casa recusar a audiência do idToken (ele foi
      // emitido para o cliente do Meu Caderno, não o da casa), tenta só
      // o accessToken. Recusa final vira erro visível no painel, com
      // código — nunca silêncio nem ida para outra tela.
      return load().then(function (f) {
        var attempts = [];
        if (cred && cred.idToken && cred.accessToken) attempts.push([cred.idToken, cred.accessToken], [null, cred.accessToken]);
        else if (cred && cred.idToken) attempts.push([cred.idToken, null]);
        else if (cred && cred.accessToken) attempts.push([null, cred.accessToken]);
        if (!attempts.length) {
          var e = new Error('sem credencial do Google');
          e.code = 'auth/no-user-after-popup';
          throw e;
        }
        var i = 0;
        function tryNext() {
          var a = attempts[i++];
          var credential = f.authM.GoogleAuthProvider.credential(a[0], a[1]);
          return f.authM.signInWithCredential(f.auth, credential).then(function (result) {
            var user = (result && result.user) || (f.auth && f.auth.currentUser) || null;
            if (!user) {
              var e2 = new Error('a casa comum não confirmou a conta');
              e2.code = 'auth/no-user-after-popup';
              throw e2;
            }
            return user;
          }).catch(function (e) {
            if (e && e.code === 'auth/invalid-credential' && i < attempts.length) return tryNext();
            throw e;
          });
        }
        return tryNext();
      });
    },
    redirectResult: function () {
      return load().then(function (f) {
        return f.authM.getRedirectResult(f.auth);
      }).then(function (result) {
        return result && result.user ? result.user : null;
      });
    },
    currentUser: function () {
      return fb && fb.auth.currentUser ? fb.auth.currentUser : null;
    },
    preload: function () { load().catch(function () {}); },
    signOut: function () {
      return load().then(function (f) { return f.authM.signOut(f.auth); });
    },
    listen: function (col, cb, errCb) {
      var unsub = null, cancelled = false;
      load().then(function (f) {
        if (cancelled) return;
        var r = refs(f);
        if (col === 'config') {
          unsub = f.fsM.onSnapshot(r.config, function (snap) {
            cb(snap.exists() ? snap.data() : null);
          }, errCb);
        } else {
          unsub = f.fsM.onSnapshot(r[col], function (snap) {
            cb(snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); }));
          }, errCb);
        }
      }).catch(errCb);
      return function () { cancelled = true; if (unsub) unsub(); };
    },
    transact: function (fn) {
      return load().then(function (f) {
        var r = refs(f);
        return f.fsM.runTransaction(f.db, function (tx) {
          var api = {
            getNote: function (id) {
              return tx.get(f.fsM.doc(r.notes, id)).then(function (s) {
                return s.exists() ? Object.assign({ sharedId: s.id }, s.data()) : null;
              });
            },
            getTombstone: function (id) {
              return tx.get(f.fsM.doc(r.tombstones, id)).then(function (s) {
                return s.exists() ? Object.assign({ sharedId: s.id }, s.data()) : null;
              });
            },
            getBook: function (id) {
              return tx.get(f.fsM.doc(r.books, id)).then(function (s) {
                return s.exists() ? Object.assign({ sharedBookId: s.id }, s.data()) : null;
              });
            },
            setNote: function (doc) { tx.set(f.fsM.doc(r.notes, doc.sharedId), cleanDoc(doc)); },
            deleteNote: function (id) { tx.delete(f.fsM.doc(r.notes, id)); },
            setTombstone: function (doc) { tx.set(f.fsM.doc(r.tombstones, doc.sharedId), cleanDoc(doc)); },
            setBook: function (doc) { tx.set(f.fsM.doc(r.books, doc.sharedBookId), cleanDoc(doc)); }
          };
          return fn(api);
        });
      });
    },
    findByHash: function (hash) {
      return load().then(function (f) {
        var q = f.fsM.query(refs(f).notes, f.fsM.where('contentHash', '==', hash), f.fsM.limit(5));
        return f.fsM.getDocs(q);
      }).then(function (snap) {
        return snap.docs.map(function (d) { return Object.assign({ sharedId: d.id }, d.data()); });
      });
    },
    setConfig: function (enabled) {
      return load().then(function (f) {
        return f.fsM.setDoc(refs(f).config, { enabled: !!enabled, editedAt: nowIso() });
      });
    },
    getAll: function (col) {
      return load().then(function (f) {
        return f.fsM.getDocs(refs(f)[col]);
      }).then(function (snap) {
        return snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      });
    }
  };
}
function backend() {
  if (!state.backend) {
    // Ponto de injeção só para teste isolado (casa em memória).
    state.backend = window.__PONTE_TEST_BACKEND__ || realBackend();
  }
  return state.backend;
}
function errorText(e) {
  var code = e && e.code ? String(e.code) : '';
  if (code.indexOf('permission-denied') >= 0) return 'A casa comum recusou o acesso. Confira se a ponte está conectada com o seu e-mail Google.';
  if (code.indexOf('unauthorized-domain') >= 0) return 'Este endereço ainda não está autorizado na casa comum (Authentication › Domínios autorizados do projeto ponte-cadernos).';
  if (code.indexOf('unavailable') >= 0 || code.indexOf('network') >= 0) return 'Sem conexão com a casa comum agora. As notas ficam neste aparelho e a ponte tenta de novo quando a internet voltar.';
  if (code.indexOf('invalid-argument') >= 0) return 'A casa comum recusou uma nota (grande demais ou campo fora do formato). Ela continua só neste caderno.';
  if (code.indexOf('popup-closed') >= 0 || code.indexOf('cancelled') >= 0) return 'A janela do Google foi fechada antes de conectar a ponte. Toque em "Conectar ponte com o meu Google" e escolha a sua conta até o fim.';
  if (code.indexOf('popup-blocked') >= 0 || code.indexOf('operation-not-supported') >= 0 || code.indexOf('web-storage-unsupported') >= 0) return 'A janela do Google não abriu neste toque. Toque em "Conectar ponte com o meu Google" de novo; nada foi apagado e o backup e o ensaio continuam válidos.';
  if (code.indexOf('no-user') >= 0 || code.indexOf('redirect-no-user') >= 0) return 'O Google não confirmou a conta ao voltar para o Meu Caderno. Toque em "Conectar ponte com o meu Google" e tente de novo; o backup e o ensaio continuam válidos.';
  if (code.indexOf('invalid-credential') >= 0) return 'A casa comum recusou a confirmação vinda do Google do Meu Caderno. Nada foi apagado e o backup e o ensaio continuam válidos; toque em conectar de novo e, se repetir, me mande um print deste aviso.';
  if (code.indexOf('user-mismatch') >= 0) return 'A conta escolhida na janela do Google é diferente da conta conectada no Meu Caderno. Toque em conectar e escolha a sua conta.';
  if (code.indexOf('not-ready') >= 0 || code.indexOf('main-google-unavailable') >= 0) return 'O Google do Meu Caderno ainda está iniciando. Aguarde alguns segundos e toque em conectar de novo.';
  if (code.indexOf('resource-exhausted') >= 0) return 'A cota gratuita da casa comum acabou por hoje. A ponte pausa e volta amanhã; nada se perde.';
  return 'Não foi possível falar com a casa comum agora. Nada foi apagado; tente de novo em instantes.';
}

/* ---------------- conectar / desconectar (só dentro, depois do PIN) ---------------- */
var authStarted = false;
/* Aceita o usuário conectado na hora, sem depender só do ouvinte de
 * autenticação: o Google principal do Meu Caderno já faz assim
 * (announceAuth no firebase-adapter.js) porque o retorno entre
 * domínios pode não disparar o ouvinte — era parte do defeito de
 * 2026-12-21, em que a janela abria, ele escolhia o e-mail e o
 * painel continuava desconectado sem aviso. */
function setConnectError(message, code) {
  // Erro de conectar NÃO é só um aviso que some: fica gravado e visível
  // no painel (com código) até conectar de verdade. Em 2026-12-21 ele
  // voltou do Google, desbloqueou com o PIN e não viu mensagem nenhuma.
  store.connectError = { message: String(message || ''), code: code ? String(code) : '', at: nowIso() };
  saveStore();
  refreshPanel();
}
function clearConnectError() {
  if (store.connectError) { store.connectError = null; saveStore(); }
}
function acceptConnectedUser(user) {
  clearConnectError();
  state.user = { uid: user.uid, email: user.email, name: user.displayName || '', photo: user.photoURL || '' };
  refreshPanel();
  maybeStart();
}
function startAuthWatch() {
  if (authStarted) return;
  authStarted = true;
  backend().onAuth(function (user) {
    if (user) {
      var email = String(user.email || '').toLowerCase();
      if (email !== ALLOWED_EMAIL) {
        Promise.resolve(backend().signOut()).catch(function () {});
        state.user = null;
        // Voltando do Google nesta tela, quem avisa é o tratamento do
        // retorno, depois do PIN (nada aparece atrás da tela de bloqueio).
        if (!redirectFlagAt()) {
          toastP('⚠️ A ponte só aceita a sua conta Google. Desconectei a conta diferente sem sincronizar nada.');
        }
        refreshPanel();
        return;
      }
      state.user = { uid: user.uid, email: user.email, name: user.displayName || '', photo: user.photoURL || '' };
    } else {
      state.user = null;
      stopListeners();
    }
    refreshPanel();
    maybeStart();
  });
  handleRedirectReturn();
}
/* Volta do Google aberto nesta mesma tela (a janelinha tinha sido
 * bloqueada): a página recarregou e pede o PIN de novo. O resultado
 * fica guardado e só aparece DEPOIS de desbloquear — o painel reabre
 * sozinho mostrando conectado (ou o erro, em português simples,
 * nunca silêncio). Backup/ensaio continuam válidos: moram no store. */
var redirectOutcome = null; // { ok: bool, message: string }
var redirectHandled = false;
function showRedirectOutcome() {
  if (!redirectOutcome || !unlocked()) return;
  var outcome = redirectOutcome;
  redirectOutcome = null;
  openPanel();
  toastP(outcome.message, 9000);
}
function handleRedirectReturn() {
  if (redirectHandled) return;
  redirectHandled = true;
  var be = backend();
  if (!be.redirectResult) { clearRedirectFlag(); return; }
  var pending = redirectFlagAt();
  Promise.resolve()
    .then(function () { return be.redirectResult(); })
    .then(function (user) {
      if (!pending || user) return user;
      // A volta pode entregar a conta só pela sessão guardada, que
      // demora um instante para aparecer: espera um pouco antes de
      // declarar que o Google não confirmou (nunca erro falso).
      return new Promise(function (resolve) {
        var tries = 0;
        var timer = setInterval(function () {
          var current = state.user || (be.currentUser && be.currentUser());
          if (current || ++tries >= 15) { clearInterval(timer); resolve(current || null); }
        }, 200);
      });
    })
    .then(function (user) {
      if (!pending) return; // abertura normal, sem volta do Google
      clearRedirectFlag();
      if (user && String(user.email || '').toLowerCase() === ALLOWED_EMAIL) {
        clearConnectError();
        if (user.uid) acceptConnectedUser(user);
        redirectOutcome = { ok: true, message: '🌉 Ponte conectada com a sua conta Google. O backup e o ensaio continuam válidos — é só ligar a ponte.' };
      } else if (user) {
        Promise.resolve(be.signOut()).catch(function () {});
        state.user = null;
        redirectOutcome = { ok: false, message: '⚠️ A ponte só aceita a sua conta Google. Desconectei a conta diferente sem sincronizar nada. Toque em "Conectar ponte com o meu Google" e escolha a sua conta.' };
        setConnectError(redirectOutcome.message, 'ponte/conta-diferente');
      } else if (state.user || (be.currentUser && be.currentUser())) {
        // A sessão já estava guardada neste aparelho: conectado.
        redirectOutcome = { ok: true, message: '🌉 Ponte conectada com a sua conta Google. O backup e o ensaio continuam válidos — é só ligar a ponte.' };
      } else {
        var e = new Error('volta do Google sem conta confirmada');
        e.code = 'auth/redirect-no-user';
        redirectOutcome = { ok: false, message: '⚠️ ' + errorText(e) + ' (código do erro: ' + e.code + ')' };
        setConnectError(redirectOutcome.message, e.code);
      }
      refreshPanel();
      showRedirectOutcome();
    })
    .catch(function (e) {
      if (!pending) return;
      clearRedirectFlag();
      console.error('Ponte: volta do Google falhou:', e);
      redirectOutcome = { ok: false, message: '⚠️ ' + errorText(e) + (e && e.code ? ' (código do erro: ' + e.code + ')' : '') };
      setConnectError(redirectOutcome.message, e && e.code);
      refreshPanel();
      showRedirectOutcome();
    });
}

/* Volta do Google aberto nesta mesma tela pelo domínio do próprio Meu
 * Caderno (a janela não abriu neste navegador, ex.: Edge): a credencial
 * ficou só em memória no adaptador e só é aplicada na casa comum
 * DEPOIS do PIN (Google só dentro). Erro na volta fica fixo no painel. */
var applyingRedirectCred = false;
async function applyPonteRedirectCredential() {
  if (applyingRedirectCred || !unlocked()) return;
  var cloud = window.MeuCadernoCloud;
  if (!cloud || typeof cloud.takePonteRedirectCredential !== 'function') return;
  var cred = cloud.takePonteRedirectCredential();
  if (!cred) return;
  applyingRedirectCred = true;
  try {
    if (cred.errorCode || (!cred.idToken && !cred.accessToken)) {
      var e = new Error('volta do Google sem conta confirmada');
      e.code = cred.errorCode || 'auth/redirect-no-user';
      var msgErro = '⚠️ ' + errorText(e) + ' (código do erro: ' + e.code + ')';
      setConnectError(msgErro, e.code);
      openPanel();
      toastP(msgErro, 12000);
      return;
    }
    if (String(cred.email || '').toLowerCase() !== ALLOWED_EMAIL) {
      var msgConta = '⚠️ A ponte só aceita a sua conta Google. Não conectei nada. Toque em "Conectar ponte com o meu Google" e escolha a sua conta.';
      setConnectError(msgConta, 'ponte/conta-diferente');
      openPanel();
      toastP(msgConta, 12000);
      return;
    }
    startAuthWatch();
    var user = await backend().signInWithCredential(cred);
    if (!user || String(user.email || '').toLowerCase() !== ALLOWED_EMAIL) {
      try { await backend().signOut(); } catch (e2) {}
      var msgCasa = '⚠️ A ponte só aceita a sua conta Google. Desconectei a conta diferente sem sincronizar nada.';
      setConnectError(msgCasa, 'ponte/conta-diferente');
      openPanel();
      toastP(msgCasa, 12000);
      return;
    }
    acceptConnectedUser(user);
    openPanel();
    toastP('🌉 Ponte conectada com a sua conta Google. O backup e o ensaio continuam válidos — é só ligar a ponte.', 9000);
  } catch (e3) {
    console.error('Ponte: aplicar credencial da volta falhou:', e3);
    var msg = '⚠️ ' + errorText(e3) + (e3 && e3.code ? ' (código do erro: ' + e3.code + ')' : '');
    setConnectError(msg, e3 && e3.code);
    openPanel();
    toastP(msg, 12000);
  } finally {
    applyingRedirectCred = false;
    refreshPanel();
  }
}
function captureMainCredential() {
  // Janela do Google do próprio Meu Caderno, aberta DIRETO no clique:
  // é o fluxo que funciona neste domínio. Nada de sair desta tela.
  var cloud = window.MeuCadernoCloud;
  if (!cloud || typeof cloud.getGoogleCredentialForPonte !== 'function') {
    var e = new Error('Google do Meu Caderno indisponível');
    e.code = 'ponte/main-google-unavailable';
    throw e;
  }
  return cloud.getGoogleCredentialForPonte(ALLOWED_EMAIL);
}
async function connectInner() {
  if (!unlocked()) { toastP('Desbloqueie o Meu Caderno com o PIN primeiro.'); return; }
  var be = backend();
  startAuthWatch();
  // Caminho principal: janela do Google do PRÓPRIO Meu Caderno
  // (authDomain igual ao domínio do site), chamada de forma síncrona
  // neste clique, e a credencial fresca aplicada na casa comum.
  // O caminho direto na casa comum (ponte-cadernos.firebaseapp.com a
  // partir de meu-caderno-app-fb5f2.web.app) se perde entre domínios
  // nos navegadores atuais: a janela abre, ele escolhe o e-mail, o
  // retorno não chega (popup fechado/sem conta), cai para redirect e
  // a volta vem sem usuário (auth/redirect-no-user) — foi o que
  // aconteceu em 2026-12-21 e de novo em 2026-12-27, na versão
  // 2026-12-27-2, que tinha colocado o direto como principal.
  // O direto fica só como reserva, se a casa recusar a credencial.
  var credPromise;
  try { credPromise = captureMainCredential(); }
  catch (e0) { credPromise = Promise.reject(e0); }
  try {
    var cred = await credPromise;
    if (!cred || String(cred.email || '').toLowerCase() !== ALLOWED_EMAIL) {
      var msgConta = '⚠️ A ponte só aceita a sua conta Google. Não conectei nada. Toque em "Conectar ponte com o meu Google" e escolha a sua conta.';
      setConnectError(msgConta, 'ponte/conta-diferente');
      toastP(msgConta, 12000);
      refreshPanel();
      return;
    }
    var user = be.signInWithCredential
      ? await be.signInWithCredential(cred)
      : await be.signIn();
    if (!user) {
      var semConta = new Error('a casa comum não confirmou a conta');
      semConta.code = 'auth/no-user-after-popup';
      throw semConta;
    }
    if (String(user.email || '').toLowerCase() !== ALLOWED_EMAIL) {
      try { await be.signOut(); } catch (e3) { /* já desconectado */ }
      state.user = null;
      var msgCasa = '⚠️ A ponte só aceita a sua conta Google. Desconectei a conta diferente sem sincronizar nada.';
      setConnectError(msgCasa, 'ponte/conta-diferente');
      toastP(msgCasa, 12000);
      refreshPanel();
      return;
    }
    acceptConnectedUser(user);
    toastP('🌉 Ponte conectada com a sua conta Google. O backup e o ensaio continuam válidos — é só ligar a ponte.', 9000);
    refreshPanel();
    return;
  } catch (mainError) {
    var mcode = mainError && mainError.code ? String(mainError.code) : '';
    if (mcode === 'ponte/redirecting') { toastP('🌉 A janela do Google não abriu aqui. Vou abrir o Google nesta mesma tela; na volta, desbloqueie com o PIN e o painel reabre conectado.', 9000); return; }
    // Janela fechada pela pessoa ou conta diferente: não abrir outra
    // janela por cima nem trocar de caminho em silêncio.
    if (mcode.indexOf('popup-closed') >= 0 || mcode.indexOf('cancelled-popup') >= 0 ||
        mcode === 'auth/user-mismatch' || mcode === 'ponte/conta-diferente') {
      var msgFechou = '⚠️ ' + errorText(mainError) + (mcode ? ' (código do erro: ' + mcode + ')' : '');
      setConnectError(msgFechou, mcode);
      toastP(msgFechou, 12000);
      refreshPanel();
      return;
    }
    console.warn('Ponte: credencial do Google principal não serviu, tentando direto na casa comum:', mainError);
  }
  // Reserva: janela do Google direto na casa comum.
  try {
    var user2 = await be.signIn();
    if (!user2) {
      var semConta2 = new Error('a casa comum não confirmou a conta');
      semConta2.code = 'auth/no-user-after-popup';
      throw semConta2;
    }
    if (String(user2.email || '').toLowerCase() !== ALLOWED_EMAIL) {
      try { await be.signOut(); } catch (e4) { /* já desconectado */ }
      state.user = null;
      var msgCasa2 = '⚠️ A ponte só aceita a sua conta Google. Desconectei a conta diferente sem sincronizar nada.';
      setConnectError(msgCasa2, 'ponte/conta-diferente');
      toastP(msgCasa2, 12000);
      refreshPanel();
      return;
    }
    acceptConnectedUser(user2);
    toastP('🌉 Ponte conectada com a sua conta Google. O backup e o ensaio continuam válidos — é só ligar a ponte.', 9000);
  } catch (e) {
    if (e && e.code === 'ponte/redirecting') { toastP('🌉 A janela do Google não abriu aqui. Vou abrir o Google nesta mesma tela; na volta, desbloqueie com o PIN e o painel reabre conectado.', 9000); return; }
    console.error('Ponte: conectar falhou:', e);
    var msg = '⚠️ ' + errorText(e) + (e && e.code ? ' (código do erro: ' + e.code + ')' : '');
    setConnectError(msg, e && e.code);
    toastP(msg, 12000);
  }
  refreshPanel();
}
/* Conectar com o bloqueio por inatividade pausado: o tempo na
 * janela do Google não conta como inatividade (o padrão é bloquear
 * com 1 minuto, e a tela do PIN aparecia no meio do login). A marca
 * é limpa ao terminar, dê certo ou não; o bloqueio volta ao normal. */
async function connect() {
  window.__mcGoogleLoginInProgress = true;
  try { await connectInner(); }
  finally {
    window.__mcGoogleLoginInProgress = false;
    // O tempo na janela do Google não é inatividade: o relógio do
    // bloqueio recomeça ao voltar, senão a tela do PIN aparece logo
    // depois de conectar. Fora do login, a proteção segue normal.
    try { if (typeof mcResetIdleTimer === 'function') mcResetIdleTimer(); } catch (e) {}
    document.body.classList.remove('mc-away-blur');
  }
}
async function disconnect() {
  stopListeners();
  try { await backend().signOut(); } catch (e) { /* já desconectado */ }
  state.user = null;
  clearConnectError();
  toastP('Ponte desconectada neste aparelho. Nada foi apagado.');
  refreshPanel();
}

/* ---------------- aplicar o que vem da casa ---------------- */
function bookNameForId(bookId, fallbackName) {
  if (bookId) {
    var names = Object.keys(store.books);
    for (var i = 0; i < names.length; i++) {
      if (store.books[names[i]].sharedBookId === bookId) return names[i];
    }
  }
  return fallbackName || (db.books && db.books[0]) || 'Meu Caderno';
}
function ensureBook(name, sharedBookId, color) {
  if (!Array.isArray(db.books) || !db.books.length) db.books = ['Meu Caderno'];
  var existing = db.books.find(function (b) { return norm(b) === norm(name); });
  if (!existing) {
    db.books.push(name);
    db.bookMeta = db.bookMeta || {};
    if (!db.bookMeta[name]) db.bookMeta[name] = { parent: '', icon: '▣', color: color || '#16a36a' };
    existing = name;
  }
  if (sharedBookId && !store.books[existing]) {
    store.books[existing] = { sharedBookId: sharedBookId, baseRev: 0 };
    saveStore();
  }
  return existing;
}
async function applyRemoteNote(doc, localId) {
  var sharedId = doc.sharedId || doc.id;
  var entry = store.map[sharedId] || {};
  var existing = noteById(localId);
  var originOther = doc.reminderOriginApp && doc.reminderOriginApp !== PONTE_APP;
  var bookName = ensureBook(bookNameForId(doc.bookId, doc.bookName), doc.bookId, doc.color);

  // Anexos: os nossos voltam de verdade (cartão do Drive e miniatura);
  // os de outro caderno ficam como aviso no texto, sem inventar anexo
  // que não abre aqui. Imagem embutida/link viram imagem/link de verdade.
  var metas = Array.isArray(doc.attachments) ? doc.attachments : [];
  var driveCards = Array.isArray(entry.driveCards) ? entry.driveCards : [];
  var div = document.createElement('div');
  div.innerHTML = doc.contentHtml || '';
  var placeholders = Array.prototype.slice.call(div.querySelectorAll('[data-ponte-anexo]'));
  placeholders.forEach(function (el, i) {
    var meta = metas[i];
    var card = meta && driveCards.find(function (c) { return slug(c.nome) === slug(meta.nome); });
    if (card) {
      var wrap = document.createElement('div');
      wrap.innerHTML = card.html;
      if (wrap.firstChild) { el.replaceWith(wrap.firstChild); return; }
    }
    if (meta && meta.fonte === 'inline' && typeof meta.dados === 'string' && meta.dados.indexOf('data:image/') === 0) {
      var im = document.createElement('img');
      im.setAttribute('src', meta.dados);
      im.setAttribute('alt', meta.nome || '');
      el.replaceWith(im);
    } else if (meta && meta.fonte === 'url' && typeof meta.url === 'string' && /^https:\/\//i.test(meta.url)) {
      var p = document.createElement('p');
      var a = document.createElement('a');
      a.setAttribute('href', meta.url);
      a.textContent = '📎 ' + (meta.nome || 'Mídia vinculada');
      p.appendChild(a);
      el.replaceWith(p);
    }
    // senão, o aviso fica visível no texto
  });
  var html = sanitizeP(div.innerHTML);
  var note = existing || {
    id: String(localId), tags: [], favorite: false, deleted: false,
    pinned: false, archived: false, inbox: false, history: [], linkedNoteIds: []
  };
  note.title = doc.title || '';
  note.html = html;
  note.book = bookName;
  note.tags = Array.isArray(doc.tags) ? doc.tags.slice(0, 50) : [];
  note.favorite = !!doc.favorite;
  note.pinned = !!doc.pinned;
  note.archived = !!doc.archived;
  note.deleted = !!doc.trashed;
  note.priority = normPriorityP(doc.priority);
  note.status = normStatusP(doc.status);
  note.dueDate = doc.dueDate ? String(doc.dueDate).slice(0, 40) : null;
  if (doc.trashed) note.trashedAt = doc.trashedAt || doc.editedAt || nowIso();
  else delete note.trashedAt;
  if (originOther || !doc.reminderAt) {
    note.reminder = null;
    note.reminderAlerted = false;
  } else {
    if (note.reminder !== doc.reminderAt) note.reminderAlerted = false;
    note.reminder = doc.reminderAt;
  }
  if (typeof doc.order === 'number') note.ord = doc.order;
  else if (typeof note.ord !== 'number') note.ord = Date.now();
  note.created = doc.createdAt || note.created || nowIso();
  note.updated = doc.editedAt || nowIso();
  if (!Array.isArray(note.history)) note.history = [];
  if (!Array.isArray(note.linkedNoteIds)) note.linkedNoteIds = [];
  if (entry.localImage) note.image = entry.localImage;
  else {
    var inline = metas.find(function (m) {
      return m.fonte === 'inline' && typeof m.dados === 'string' && m.dados.indexOf('data:image/') === 0;
    });
    if (inline) note.image = inline.dados;
  }
  if (!existing) db.notes.unshift(note);
  // Nota que voltou pela ponte não pode estar na lista de apagadas,
  // senão a mescla do retrato a apagaria de novo.
  if (Array.isArray(db.syncDeletedNotes)) {
    db.syncDeletedNotes = db.syncDeletedNotes.filter(function (x) { return String(x) !== String(localId); });
  }
  persistP();
  store.map[sharedId] = {
    localId: String(localId),
    baseRev: doc.rev,
    baseHash: doc.contentHash,
    localHash: null,
    preserved: {
      reminderAt: doc.reminderAt || null,
      reminderOriginApp: doc.reminderOriginApp || null,
      attachments: metas,
      priority: doc.priority || null,
      status: doc.status || null,
      dueDate: doc.dueDate || null
    },
    appliedReminderAt: originOther ? null : (doc.reminderAt || null),
    driveCards: driveCards,
    localImage: note.image || null
  };
  // Hash do que ficou AQUI (após a limpeza de HTML): se nada mudar
  // localmente, o envio reconhece e não ecoa de volta.
  if (!noteSkipReason(note)) {
    try {
      var built = await buildDraft(note);
      store.map[sharedId].localHash = built.draft.contentHash;
      if (built.driveCards.length) store.map[sharedId].driveCards = built.driveCards;
      if (built.localImage) store.map[sharedId].localImage = built.localImage;
    } catch (e) { /* hash local é só otimização anti-eco */ }
  }
  saveStore();
  renderP();
  try {
    if (typeof id !== 'undefined' && String(id) === String(localId) && typeof open === 'function') open(localId);
  } catch (e) {}
}
function removeLocalNote(sharedId) {
  var entry = store.map[sharedId];
  var localId = entry ? String(entry.localId) : null;
  if (localId) {
    var before = notes().length;
    db.notes = notes().filter(function (n) { return String(n.id) !== localId; });
    // A exclusão entra também no syncDeletedNotes: é isso que impede
    // um retrato velho de outro aparelho de ressuscitar a nota na
    // mescla do Meu Caderno.
    db.syncDeletedNotes = Array.from(new Set([].concat(db.syncDeletedNotes || [], [localId])));
    if (db.notes.length !== before) persistP();
    try {
      if (typeof id !== 'undefined' && String(id) === localId) id = null;
    } catch (e) {}
  }
  delete store.map[sharedId];
  store.pendingDeletes = store.pendingDeletes.filter(function (x) { return x !== sharedId; });
  saveStore();
  renderP();
}
async function onRemoteNotes(docs) {
  if (!store.enabled || !unlocked()) return;
  var changed = false;
  for (var di = 0; di < docs.length; di++) {
    var doc = docs[di];
    var sharedId = doc.sharedId || doc.id;
    if (store.pendingDeletes.indexOf(sharedId) >= 0) continue;
    var entry = store.map[sharedId];
    var originId = doc.origins && doc.origins.meu ? String(doc.origins.meu) : null;
    var localId = entry ? String(entry.localId)
      : (originId && noteById(originId) ? originId : null);
    if (!localId) {
      // Nota idêntica já existe aqui (ex.: mesma nota nos dois
      // cadernos antes da ponte): adota em vez de duplicar.
      var adopted = null;
      var cands = notes();
      for (var ci = 0; ci < cands.length; ci++) {
        var cand = cands[ci];
        if (cand.title !== doc.title || noteSkipReason(cand)) continue;
        var mapped = Object.values(store.map).some(function (e) { return String(e.localId) === String(cand.id); });
        if (mapped) continue;
        var builtCand = await buildDraft(cand);
        if (builtCand.draft.contentHash === doc.contentHash) { adopted = cand; break; }
      }
      if (adopted) {
        store.map[sharedId] = {
          localId: String(adopted.id), baseRev: doc.rev, baseHash: doc.contentHash,
          localHash: doc.contentHash,
          preserved: {
            reminderAt: doc.reminderAt || null,
            reminderOriginApp: doc.reminderOriginApp || null,
            attachments: Array.isArray(doc.attachments) ? doc.attachments : [],
            priority: doc.priority || null,
            status: doc.status || null,
            dueDate: doc.dueDate || null
          },
          appliedReminderAt: adopted.reminder || null,
          driveCards: [],
          localImage: adopted.image || null
        };
        saveStore();
        try {
          await backend().transact(async function (tx) {
            var existingDoc = await tx.getNote(sharedId);
            if (existingDoc && !(existingDoc.origins && existingDoc.origins.meu)) {
              tx.setNote(Object.assign({}, existingDoc, {
                origins: Object.assign({}, existingDoc.origins || {}, { meu: String(adopted.id) })
              }));
            }
          });
        } catch (e) { console.error('Ponte: registrar origem da nota adotada falhou:', e); }
        continue;
      }
      // Nota nova vinda de outro caderno (ou cópia de conflito). Se o
      // id de origem já foi apagado de vez aqui, nasce com id novo —
      // o syncDeletedNotes não pode apagar a nota que acabou de chegar.
      var deletedIds = (db.syncDeletedNotes || []).map(String);
      localId = originId && !noteById(originId) && deletedIds.indexOf(originId) < 0
        ? originId
        : (typeof uid === 'function' ? uid() : 'ponte' + Math.random().toString(36).slice(2, 10));
      await applyRemoteNote(doc, localId);
      changed = true;
      continue;
    }
    var local = noteById(localId);
    if (!local) continue;
    if (entry && entry.baseRev === doc.rev && entry.baseHash === doc.contentHash) continue;
    if (noteSkipReason(local)) continue; // senha manda: o envio resolve com lápide
    var built = await buildDraft(local);
    if (built.draft.contentHash === doc.contentHash) {
      store.map[sharedId] = Object.assign({}, entry || {}, {
        localId: localId, baseRev: doc.rev, baseHash: doc.contentHash, localHash: built.draft.contentHash
      });
      saveStore();
      continue;
    }
    // Mudou aqui desde a última sincronização E mudou na casa: não
    // sobrescreve — o envio resolve e preserva cópia de conflito.
    if (entry && built.draft.contentHash !== entry.baseHash &&
        built.draft.contentHash !== entry.localHash && doc.rev !== entry.baseRev) {
      scheduleSync('conflito');
      continue;
    }
    // Editando esta nota agora: não puxa o tapete; tenta de novo depois.
    try {
      var content = document.getElementById('content');
      if (typeof id !== 'undefined' && String(id) === localId && content &&
          document.activeElement === content) {
        state.pullPending = true;
        scheduleSync('editor-aberto');
        continue;
      }
    } catch (e) {}
    await applyRemoteNote(doc, localId);
    changed = true;
  }
  if (changed) refreshPanel();
}
function onRemoteBooks(docs) {
  if (!store.enabled || !unlocked()) return;
  var changed = false;
  docs.forEach(function (doc) {
    var sharedBookId = doc.sharedBookId || doc.id;
    var localName = null;
    Object.keys(store.books).forEach(function (name) {
      if (store.books[name].sharedBookId === sharedBookId) localName = name;
    });
    if (doc.deleted) {
      if (localName && db.books.indexOf(localName) >= 0 && db.books.length > 1) {
        // Caderno excluído em outro app: notas caem no primeiro caderno.
        var target = db.books.find(function (b) { return b !== localName; });
        notes().forEach(function (n) {
          if (n.book === localName) { n.book = target; n.updated = nowIso(); }
        });
        db.books = db.books.filter(function (b) { return b !== localName; });
        if (db.bookMeta) delete db.bookMeta[localName];
        db.syncDeletedBooks = db.syncDeletedBooks || {};
        db.syncDeletedBooks[localName] = nowIso();
        persistP();
        changed = true;
      }
      if (localName) delete store.books[localName];
      saveStore();
      return;
    }
    if (!localName) {
      var byName = (db.books || []).find(function (b) { return norm(b) === norm(doc.name) && !store.books[b]; });
      localName = byName || ensureBook(String(doc.name || 'Sem nome').slice(0, 120), sharedBookId, doc.color);
      changed = true;
    } else if (localName !== doc.name && db.books.indexOf(doc.name) < 0) {
      // Renomeado em outro caderno: o nome escrito nas notas acompanha.
      db.books = db.books.map(function (b) { return b === localName ? doc.name : b; });
      notes().forEach(function (n) { if (n.book === localName) n.book = doc.name; });
      db.bookMeta = db.bookMeta || {};
      if (db.bookMeta[localName]) {
        db.bookMeta[doc.name] = db.bookMeta[localName];
        delete db.bookMeta[localName];
      }
      delete store.books[localName];
      localName = doc.name;
      persistP();
      changed = true;
    }
    if (doc.color && db.bookMeta && db.bookMeta[localName] && db.bookMeta[localName].color !== doc.color) {
      db.bookMeta[localName].color = doc.color;
      persistP();
      changed = true;
    }
    store.books[localName] = { sharedBookId: sharedBookId, baseRev: doc.rev };
    saveStore();
  });
  if (changed) renderP();
}
async function onRemoteTombstones(docs) {
  if (!store.enabled || !unlocked()) return;
  var changed = false;
  for (var i = 0; i < docs.length; i++) {
    var doc = docs[i];
    var sharedId = doc.sharedId || doc.id;
    var entry = store.map[sharedId];
    if (!entry) continue;
    var local = noteById(entry.localId);
    if (!local) { delete store.map[sharedId]; saveStore(); continue; }
    if (!noteSkipReason(local)) {
      var built = await buildDraft(local);
      if (built.draft.contentHash !== entry.baseHash &&
          built.draft.contentHash !== entry.localHash &&
          built.draft.contentHash !== doc.lastHash) {
        // Editou aqui sem saber da exclusão: o envio preserva o texto
        // como cópia de conflito e só então a nota sai daqui.
        scheduleSync('lapide');
        continue;
      }
    }
    removeLocalNote(sharedId);
    changed = true;
    toastP('🌉 Uma nota excluída em outro caderno também saiu daqui.');
  }
  if (changed) refreshPanel();
}

/* ---------------- enviar o que mudou aqui ---------------- */
function canSync() { return store.enabled && state.user && unlocked() && state.configEnabled; }
var syncTimer = null;
function scheduleSync(reason) {
  if (!store.enabled) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(function () { syncNow(reason).catch(function () {}); }, 1200);
}
async function pushBooks(counts) {
  var be = backend();
  var books = (db.books || []).slice();
  for (var i = 0; i < books.length; i++) {
    var name = books[i];
    var sharedBookId = await sharedBookIdForName(name);
    var entry = store.books[name];
    var meta = (db.bookMeta && db.bookMeta[name]) || {};
    var doc = {
      sharedBookId: sharedBookId,
      name: String(name).slice(0, 120),
      color: meta.color || null,
      order: i,
      rev: 1,
      deleted: false,
      editedAt: (db.bookStamps && db.bookStamps[name]) || nowIso(),
      updatedByApp: PONTE_APP
    };
    var result = await be.transact(function (tx) { return txPutBook(tx, doc, entry ? entry.baseRev : 0); });
    store.books[name] = { sharedBookId: result.main.sharedBookId, baseRev: result.main.rev };
    if (result.status === 'criado' || result.status === 'atualizado') counts.cadernos++;
    if (result.status === 'conflito' && result.main.name !== name && db.books.indexOf(result.main.name) < 0) {
      db.books = db.books.map(function (b) { return b === name ? result.main.name : b; });
      notes().forEach(function (n) { if (n.book === name) n.book = result.main.name; });
      delete store.books[name];
      store.books[result.main.name] = { sharedBookId: result.main.sharedBookId, baseRev: result.main.rev };
      persistP();
    }
  }
  // Caderno que sumiu daqui: marca excluído na casa (nota nenhuma some).
  var mappedNames = Object.keys(store.books);
  for (var j = 0; j < mappedNames.length; j++) {
    var goneName = mappedNames[j];
    if ((db.books || []).indexOf(goneName) >= 0) continue;
    var goneEntry = store.books[goneName];
    var goneDoc = {
      sharedBookId: goneEntry.sharedBookId,
      name: String(goneName).slice(0, 120),
      color: null, order: null, rev: 1, deleted: true,
      editedAt: nowIso(), updatedByApp: PONTE_APP
    };
    await be.transact(function (tx) { return txPutBook(tx, goneDoc, goneEntry.baseRev); });
    delete store.books[goneName];
    counts.cadernos++;
  }
  saveStore();
}
function preservedOf(main) {
  return {
    reminderAt: main.reminderAt || null,
    reminderOriginApp: main.reminderOriginApp || null,
    attachments: Array.isArray(main.attachments) ? main.attachments : [],
    priority: main.priority || null,
    status: main.status || null,
    dueDate: main.dueDate || null
  };
}
async function pushNote(note, counts, forceDeletes) {
  var be = backend();
  var entry = entryForNote(note);
  if (Array.isArray(entry)) entry = null; // id repetido: o rascunho desempata
  var skip = noteSkipReason(note);
  if (skip) {
    counts[skip]++;
    if (entry && skip === 'protegida') {
      // Ganhou senha depois de viajar: a cópia aberta sai da casa.
      await be.transact(function (tx) {
        return txDeleteNote(tx, entry.sharedId, {
          baseRev: entry.baseRev, lastHash: entry.baseHash, reason: 'protegida', semCopia: true
        });
      });
      delete store.map[entry.sharedId];
      saveStore();
      counts.saiuPorProtecao++;
    }
    return;
  }
  if (!entry && isEmptyNote(note)) return; // nota vazia recém-criada não viaja
  var built = await buildDraft(note);
  var draft = built.draft;
  entry = built.entry;
  if (draft.attachments.length) counts.anexos += draft.attachments.length;
  if (entry && (entry.baseHash === draft.contentHash || entry.localHash === draft.contentHash)) {
    counts.iguais++;
    return;
  }
  if (!entry) {
    // Migração: nota idêntica já trazida por outro caderno não duplica.
    var iguais = await be.findByHash(draft.contentHash);
    var adotavel = iguais.find(function (d) {
      return d.title === draft.title &&
        !(d.origins && d.origins.meu && String(d.origins.meu) !== String(note.id)) &&
        !store.map[d.sharedId || d.id];
    });
    if (adotavel) {
      var sharedIdAdopt = adotavel.sharedId || adotavel.id;
      var mainAdopt = await be.transact(async function (tx) {
        var existingDoc = await tx.getNote(sharedIdAdopt);
        if (!existingDoc) return null;
        var origins = Object.assign({}, existingDoc.origins || {}, { meu: String(note.id) });
        tx.setNote(Object.assign({}, existingDoc, { origins: origins }));
        return Object.assign({}, existingDoc, { origins: origins });
      });
      if (mainAdopt) {
        store.map[sharedIdAdopt] = {
          localId: String(note.id), baseRev: mainAdopt.rev, baseHash: draft.contentHash,
          localHash: draft.contentHash,
          preserved: preservedOf(mainAdopt),
          appliedReminderAt: note.reminder || null,
          driveCards: built.driveCards,
          localImage: built.localImage
        };
        saveStore();
        counts.adotadas++;
        return;
      }
    }
  }
  var result = await be.transact(function (tx) {
    return txPutNote(tx, draft, entry ? entry.baseRev : 0);
  });
  if (result.status === 'bloqueada-por-lapide' || result.status === 'bloqueada-por-lapide-com-copia') {
    // Excluída de verdade em outro caderno: sai daqui e entra no
    // syncDeletedNotes para o retrato velho não ressuscitar.
    if (!store.map[draft.sharedId]) {
      store.map[draft.sharedId] = { localId: String(note.id) };
    }
    removeLocalNote(draft.sharedId);
    counts.excluidas++;
    if (result.copy) counts.conflitos++;
    return;
  }
  var main = result.main;
  if (result.status === 'conflito') {
    counts.conflitos++;
    if (result.winner !== PONTE_APP) {
      // A edição do outro caderno venceu: aplica aqui (a nossa está na cópia).
      store.map[main.sharedId] = Object.assign({}, store.map[main.sharedId] || {}, {
        localId: String(note.id),
        driveCards: built.driveCards,
        localImage: built.localImage
      });
      await applyRemoteNote(main, note.id);
      return;
    }
  }
  store.map[main.sharedId] = {
    localId: String(note.id),
    baseRev: main.rev,
    baseHash: main.contentHash,
    localHash: draft.contentHash,
    preserved: preservedOf(main),
    appliedReminderAt: note.reminder || null,
    driveCards: built.driveCards,
    localImage: built.localImage
  };
  saveStore();
  if (result.status === 'criada') counts.criadas++;
  else if (result.status === 'atualizada' || result.status === 'conflito') counts.atualizadas++;
  else counts.iguais++;
}
async function pushMissingDeletes(counts, forceDeletes) {
  var be = backend();
  var deletedIds = (db.syncDeletedNotes || []).map(String);
  var missing = Object.keys(store.map).filter(function (sharedId) {
    return !noteById(store.map[sharedId].localId);
  });
  for (var i = 0; i < missing.length; i++) {
    var sharedId = missing[i];
    if (store.pendingDeletes.indexOf(sharedId) >= 0 && !forceDeletes) continue;
    var entry = store.map[sharedId];
    // Só vira lápide o que foi apagado de vez aqui (está no
    // syncDeletedNotes) ou o que a guarda de sumiço confirmou.
    // Nota que só sumiu da lista sem registro não apaga nada lá fora
    // sem a confirmação dele no painel.
    var confirmed = deletedIds.indexOf(String(entry.localId)) >= 0 || forceDeletes;
    if (!confirmed) {
      if (store.pendingDeletes.indexOf(sharedId) < 0) store.pendingDeletes.push(sharedId);
      continue;
    }
    var result = await be.transact(function (tx) {
      return txDeleteNote(tx, sharedId, { baseRev: entry.baseRev, lastHash: entry.baseHash });
    });
    if (result.copy) counts.conflitos++;
    delete store.map[sharedId];
    counts.excluidas++;
  }
  if (forceDeletes) store.pendingDeletes = [];
  saveStore();
}
// Guarda: sumiço em massa pode ser falha de leitura, não exclusão.
function guardMassDelete(forceDeletes) {
  var deletable = Object.keys(store.map).filter(function (sharedId) {
    return !noteById(store.map[sharedId].localId);
  });
  var mapped = Object.keys(store.map).length;
  if (!forceDeletes && deletable.length > Math.max(5, Math.ceil(mapped / 2))) {
    store.pendingDeletes = deletable;
    saveStore();
    if (!state.warnedMassDelete) {
      state.warnedMassDelete = true;
      toastP('⚠️ Muitas notas sumiram de uma vez aqui (' + deletable.length + '). Por segurança, a ponte NÃO excluiu nada nos outros cadernos. Confira no painel da ponte.');
    }
    return deletable.length;
  }
  state.warnedMassDelete = false;
  return store.pendingDeletes.length;
}
async function syncNow(reason, forceDeletes) {
  if (!canSync()) return null;
  if (state.syncing) { state.syncQueued = true; return null; }
  state.syncing = true;
  var counts = { criadas: 0, atualizadas: 0, adotadas: 0, iguais: 0, excluidas: 0, conflitos: 0,
    protegida: 0, grande: 0, anexos: 0, cadernos: 0, saiuPorProtecao: 0, pendentesExclusao: 0, erros: 0 };
  try {
    counts.pendentesExclusao = guardMassDelete(!!forceDeletes);
    await pushBooks(counts);
    var snapshot = notes().slice();
    for (var i = 0; i < snapshot.length; i++) {
      try { await pushNote(snapshot[i], counts, !!forceDeletes); }
      catch (e) {
        counts.erros++;
        console.error('Ponte: erro ao enviar nota:', e);
        store.lastError = errorText(e);
      }
    }
    await pushMissingDeletes(counts, !!forceDeletes);
    counts.pendentesExclusao = store.pendingDeletes.length;
    store.lastSyncAt = nowIso();
    if (!counts.erros) store.lastError = '';
    store.warnings = { protegida: counts.protegida, grande: counts.grande, anexos: counts.anexos };
    saveStore();
    state.lastCounts = counts;
    if (counts.conflitos) {
      toastP('🌉 Edição ao mesmo tempo em dois cadernos: a mais recente ficou na nota e a outra virou cópia com etiqueta #conflito. Nenhum texto se perdeu.');
    }
    if (counts.saiuPorProtecao) {
      toastP('🔐 Nota que ganhou senha saiu da ponte: a cópia aberta foi retirada da casa comum.');
    }
    if (counts.erros) toastP('⚠️ ' + store.lastError);
    renderP();
    refreshPanel();
    return counts;
  } catch (e) {
    console.error('Ponte: sincronização falhou:', e);
    store.lastError = errorText(e);
    saveStore();
    toastP('⚠️ ' + store.lastError);
    refreshPanel();
    return counts;
  } finally {
    state.syncing = false;
    if (state.syncQueued) {
      state.syncQueued = false;
      scheduleSync('fila');
    }
  }
}

/* ---------------- ouvintes da casa ---------------- */
function startListeners() {
  if (state.listening || !state.user) return;
  var be = backend();
  function onErr(e) {
    console.error('Ponte: erro ao ouvir a casa comum:', e);
    store.lastError = errorText(e);
    saveStore();
    refreshPanel();
  }
  state.unsubscribers = [
    be.listen('books', onRemoteBooks, onErr),
    be.listen('notes', function (docs) { onRemoteNotes(docs).catch(onErr); }, onErr),
    be.listen('tombstones', function (docs) { onRemoteTombstones(docs).catch(onErr); }, onErr),
    be.listen('config', function (cfg) {
      var enabled = !cfg || cfg.enabled !== false;
      if (enabled !== state.configEnabled) {
        state.configEnabled = enabled;
        toastP(enabled ? '🌉 Ponte retomada em todos os cadernos.' : '🌉 Ponte pausada em todos os cadernos (interruptor geral). Nada foi apagado.');
        refreshPanel();
        if (enabled) scheduleSync('retomada');
      }
    }, onErr)
  ];
  state.listening = true;
}
function stopListeners() {
  state.unsubscribers.forEach(function (u) { try { u(); } catch (e) { /* já parado */ } });
  state.unsubscribers = [];
  state.listening = false;
}
async function pullAll() {
  if (!store.enabled || !state.user || !unlocked()) return;
  var be = backend();
  if (!be.getAll) return;
  state.pullPending = false;
  onRemoteBooks(await be.getAll('books'));
  await onRemoteNotes(await be.getAll('notes'));
  await onRemoteTombstones(await be.getAll('tombstones'));
}
function maybeStart() {
  if (!store.enabled || !unlocked()) return;
  startAuthWatch();
  if (state.user) {
    startListeners();
    scheduleSync('abertura');
  }
}

/* ---------------- ensaio sem gravar (dry-run) ---------------- */
function dryRun() {
  var list = notes();
  var report = { total: list.length, viajam: 0, protegida: 0, grande: 0,
    cadernos: (db.books || []).length, anexos: 0, titulosRepetidos: 0 };
  var titles = {};
  list.forEach(function (n) {
    var skip = noteSkipReason(n);
    if (skip) report[skip]++;
    else if (!isEmptyNote(n) || entryForNote(n)) report.viajam++;
    if (/data-drive-id/.test(n.html || '')) report.anexos++;
    var t = String(n.title || '').trim().toLowerCase();
    if (t) titles[t] = (titles[t] || 0) + 1;
  });
  report.titulosRepetidos = Object.values(titles).filter(function (c) { return c > 1; }).length;
  store.dryRun = report;
  store.dryRunAt = nowIso();
  saveStore();
  return report;
}

/* ---------------- ligar / desligar ---------------- */
async function enable() {
  if (!unlocked()) { toastP('Desbloqueie o Meu Caderno com o PIN primeiro.'); return; }
  if (!state.user) { toastP('Conecte a ponte com o seu Google primeiro (botão no painel).'); return; }
  if (!store.backupAt) { toastP('Faça o backup primeiro (botão no painel). Sem backup conferido, a ponte não migra.'); return; }
  if (!store.dryRunAt) { toastP('Faça o ensaio sem gravar primeiro, para ver o que vai viajar.'); return; }
  var ok = confirm(
    'Ligar a ponte neste aparelho?\n\n' +
    'As notas sem senha do Meu Caderno vão para a casa comum e passam a conversar com os outros cadernos. ' +
    'Nada é apagado aqui. Nota com senha fica fora. Desligar depois é um toque e não apaga nada.');
  if (!ok) return;
  store.enabled = true;
  if (!store.migratedAt) store.migratedAt = nowIso();
  saveStore();
  startListeners();
  refreshPanel();
  var counts = await syncNow('migracao');
  await pullAll().catch(function () {});
  if (counts) {
    toastP('🌉 Ponte ligada: ' + (counts.criadas + counts.atualizadas) + ' nota(s) enviada(s), ' +
      counts.adotadas + ' já estava(m) na casa, ' + counts.protegida + ' com senha ficou(aram) fora.');
  }
  refreshPanel();
}
function disable() {
  store.enabled = false;
  saveStore();
  stopListeners();
  toastP('Ponte desligada neste aparelho. Nada foi apagado; religar alcança o que mudou no meio-tempo.');
  refreshPanel();
}

/* ---------------- painel da ponte (sem poluição visual) ----------------
 * Botão recolhido em Mais ferramentas; o painel usa só as variáveis
 * do tema ativo (--mc-*), então acompanha os 50 temas sem destoar. */
function statusText() {
  if (!store.enabled) return 'Desligada neste aparelho — o Meu Caderno está como sempre foi.';
  if (!state.user) return 'Ligada, mas sem conectar com o Google neste aparelho.';
  if (!state.configEnabled) return 'Pausada pelo interruptor geral (vale para todos os cadernos).';
  var parts = ['Ligada e conectada (' + state.user.email + ').'];
  if (store.lastSyncAt) parts.push('Última sincronização: ' + fmtDateTime(store.lastSyncAt) + '.');
  var w = store.warnings || {};
  if (w.protegida) parts.push(w.protegida + ' nota(s) com senha fora da ponte.');
  if (w.grande) parts.push(w.grande + ' nota(s) grande(s) demais fora da ponte.');
  if (store.pendingDeletes.length) parts.push(store.pendingDeletes.length + ' exclusão(ões) aguardando a sua confirmação.');
  if (store.lastError) parts.push('Último aviso: ' + store.lastError);
  return parts.join(' ');
}
function panelButton(label, primary, fn) {
  var b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.style.cssText = 'display:block;width:100%;margin:8px 0;padding:11px 14px;border-radius:9px;cursor:pointer;font-size:14px;text-align:center;' +
    (primary
      ? 'border:0;background:var(--mc-accent,var(--green,#16a36a));color:var(--mc-accent-text,#fff);font-weight:700;'
      : 'border:1px solid var(--mc-line,var(--line,#ddd));background:var(--mc-card,var(--panel,#fff));color:var(--mc-text,inherit);');
  b.addEventListener('click', fn);
  return b;
}
function panelText(text, strong) {
  var p = document.createElement('p');
  p.style.cssText = 'margin:8px 0;line-height:1.55;font-size:13px;color:var(--mc-text,inherit);';
  if (strong) {
    var s = document.createElement('strong');
    s.textContent = text;
    p.appendChild(s);
  } else p.textContent = text;
  return p;
}
function renderPanel(wrap) {
  wrap.innerHTML = '';
  wrap.appendChild(panelText('Editou uma nota num caderno, muda nos outros. A ponte usa uma "casa comum" gratuita no Firebase, só com a sua conta Google. Nota com senha não viaja. Desligar não apaga nada.'));
  var status = panelText(statusText());
  status.id = 'ponte-status';
  status.style.cssText += 'padding:10px 12px;border-radius:9px;background:var(--mc-accent-soft,var(--bg,#f5f6f5));';
  wrap.appendChild(status);

  if (!state.user && store.connectError && store.connectError.message) {
    var errBox = panelText(store.connectError.message);
    errBox.id = 'ponte-connect-error';
    errBox.style.cssText += 'padding:10px 12px;border-radius:9px;border:1px solid var(--mc-line,var(--line,#ddd));background:var(--mc-accent-soft,var(--bg,#f5f6f5));';
    wrap.appendChild(errBox);
  }
  if (!state.user) {
    wrap.appendChild(panelButton('🌉 Conectar ponte com o meu Google', true, connect));
    wrap.appendChild(panelText('A janela do Google abre pelo Google do próprio Meu Caderno e a confirmação é aplicada na casa comum sem sair desta tela — sem pedir o PIN de novo. Se algo falhar, o erro fica escrito aqui no painel.'));
  } else {
    wrap.appendChild(panelText('Conectado na casa comum como ' + state.user.email + '.'));
  }

  if (!store.enabled) {
    wrap.appendChild(panelText('Antes de ligar:', true));
    wrap.appendChild(panelText('1) Backup — ' + (store.backupAt ? 'feito pelo painel em ' + fmtDateTime(store.backupAt) + ' ✓' : 'ainda não feito pelo painel.')));
    wrap.appendChild(panelText('2) Ensaio sem gravar — ' + (store.dryRunAt ? 'feito em ' + fmtDateTime(store.dryRunAt) + ' ✓' : 'ainda não feito.')));
    wrap.appendChild(panelButton('💾 Fazer backup agora', false, function () {
      var ok = confirm('O backup é um arquivo comum, sem senha: quem tiver o arquivo lê suas notas. Guarde em lugar seguro. Baixar mesmo assim?');
      if (!ok) return;
      var payload = { app: 'Meu Caderno', backupVersion: 3, exportedAt: nowIso(), data: JSON.parse(JSON.stringify(db)) };
      var url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
      var a = document.createElement('a');
      a.href = url;
      a.download = 'meu-caderno-backup-' + nowIso().slice(0, 10) + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      store.backupAt = nowIso();
      saveStore();
      refreshPanel();
    }));
    wrap.appendChild(panelButton('🔎 Ensaiar sem gravar nada', false, function () {
      var r = dryRun();
      refreshPanel();
      toastP('Ensaio: ' + r.viajam + ' nota(s) viajam, ' + r.protegida + ' com senha fora, ' +
        r.grande + ' grande(s) fora, ' + r.cadernos + ' caderno(s). Nada foi gravado.');
    }));
    if (store.dryRun) {
      var r = store.dryRun;
      wrap.appendChild(panelText('Ensaio: ' + r.total + ' nota(s) no total · ' + r.viajam + ' viajam · ' +
        r.protegida + ' com senha ficam fora · ' + r.grande + ' grande(s) demais ficam fora · ' +
        r.cadernos + ' caderno(s) · ' + r.anexos + ' nota(s) com anexo (viajam com aviso no lugar do anexo, por enquanto)' +
        (r.titulosRepetidos ? ' · ' + r.titulosRepetidos + ' título(s) repetido(s) — nota parecida não é fundida sozinha.' : '.')));
    }
    var enableBtn = panelButton('🌉 Ligar a ponte neste aparelho', true, enable);
    enableBtn.disabled = !state.user || !store.backupAt || !store.dryRunAt;
    if (enableBtn.disabled) {
      enableBtn.style.opacity = '.55';
      enableBtn.style.cursor = 'not-allowed';
      enableBtn.title = 'Conecte a ponte, faça o backup e o ensaio primeiro.';
    }
    wrap.appendChild(enableBtn);
  } else {
    wrap.appendChild(panelButton('☁ Sincronizar a ponte agora', true, async function () {
      await pullAll().catch(function () {});
      var counts = await syncNow('manual');
      if (counts) toastP('🌉 Ponte sincronizada.');
      refreshPanel();
    }));
    if (store.pendingDeletes.length) {
      wrap.appendChild(panelButton('🗑️ Confirmar as ' + store.pendingDeletes.length + ' exclusões pendentes', false, async function () {
        var ok = confirm('Confirmar que essas notas foram excluídas de verdade aqui? Elas sairão também dos outros cadernos.');
        if (ok) await syncNow('exclusoes-confirmadas', true);
        refreshPanel();
      }));
    }
    wrap.appendChild(panelButton(
      state.configEnabled ? '⏸️ Pausar a ponte em todos os cadernos' : '▶️ Retomar a ponte em todos os cadernos',
      false, async function () {
        try {
          await backend().setConfig(!state.configEnabled);
          toastP(state.configEnabled ? 'Ponte pausada em todos os cadernos.' : 'Ponte retomada em todos os cadernos.');
        } catch (e) { toastP('⚠️ ' + errorText(e)); }
        refreshPanel();
      }));
    wrap.appendChild(panelButton('Desligar a ponte neste aparelho', false, disable));
  }
  if (state.user) {
    wrap.appendChild(panelButton('Desconectar a ponte neste aparelho', false, disconnect));
  }
}
function refreshPanel() {
  var wrap = document.getElementById('ponte-panel-body');
  if (wrap) renderPanel(wrap);
}
function openPanel() {
  if (!unlocked()) { toastP('Desbloqueie o Meu Caderno com o PIN primeiro.'); return; }
  startAuthWatch();
  // Carrega os módulos da casa comum já ao abrir o painel (e tenta de
  // novo se uma carga anterior falhou): no clique de conectar, a
  // janelinha do Google abre direto, sem espera de rede no meio.
  if (backend().preload) backend().preload();
  // Pré-carga do Google principal também ao abrir o painel: no clique
  // de conectar, nada carrega antes da janela abrir.
  if (window.MeuCadernoCloud && window.MeuCadernoCloud.prepareGoogleForPonte) {
    try { window.MeuCadernoCloud.prepareGoogleForPonte(); } catch (e) { /* conectar avisa */ }
  }
  if (typeof modal !== 'function') return;
  modal('🌉 Ponte entre cadernos', '<div id="ponte-panel-body"></div>', function () {});
  var okBtn = document.getElementById('ok');
  if (okBtn) okBtn.style.display = 'none';
  var cancelBtn = document.getElementById('cancel');
  if (cancelBtn) cancelBtn.textContent = 'Fechar';
  refreshPanel();
}

/* ---------------- encaixe no Meu Caderno ----------------
 * - Botão visível na lateral, acima de Mais ferramentas (no celular,
 *   atalho no ☰ Mais).
 * - persist() é o caminho de toda gravação local: depois dele, a
 *   ponte agenda o envio (o hash decide o que realmente mudou).
 *   Aplicando o que veio da casa, state.applying impede o eco.
 * - Bloqueou: para de ouvir a casa. Desbloqueou: retoma. */
function ensureButton() {
  if (document.getElementById('mcPonteBtn')) return true;
  var foot = document.querySelector('.side .sidefoot');
  var body = document.getElementById('mcToolsBody');
  if (!foot && !body) return false;
  var b = document.createElement('button');
  b.type = 'button';
  b.id = 'mcPonteBtn';
  b.textContent = '🌉 Ponte entre cadernos';
  b.title = 'Editou uma nota num caderno, muda nos outros';
  b.addEventListener('click', openPanel);
  // Visível na lateral do computador, logo acima de Mais ferramentas
  // (no celular continua no ☰ Mais, pelo atalho que já existia).
  var toggle = document.getElementById('mcToolsToggle');
  if (foot && toggle && toggle.parentNode === foot) foot.insertBefore(b, toggle);
  else if (foot) foot.appendChild(b);
  else body.appendChild(b);
  return true;
}
function init() {
  if (!ensureButton()) {
    var tries = 0;
    var timer = setInterval(function () {
      if (ensureButton() || ++tries > 40) clearInterval(timer);
    }, 500);
  }
  if (typeof persist === 'function' && !persist.__mcPonteWrapped) {
    var originalPersist = persist;
    var wrappedPersist = function () {
      var result = originalPersist.apply(this, arguments);
      if (store.enabled && !state.applying) scheduleSync('persist');
      return result;
    };
    wrappedPersist.__mcPonteWrapped = true;
    persist = wrappedPersist;
  }
  window.addEventListener('meu-caderno-ponte-credencial', function () { applyPonteRedirectCredential(); });
  window.addEventListener('mc-unlocked', function () {
    maybeStart();
    // Voltou do Google nesta tela: agora que desbloqueou, o painel
    // reabre mostrando o resultado (conectado ou o erro explicado).
    setTimeout(showRedirectOutcome, 350);
    setTimeout(applyPonteRedirectCredential, 400);
  });
  // Bloqueio por inatividade ou "Bloquear agora": para de ouvir a casa.
  setInterval(function () {
    if (!unlocked() && state.listening) stopListeners();
    if (store.enabled && state.user && unlocked() && !state.applying) {
      if (state.pullPending) pullAll().catch(function () {});
      scheduleSync('rotina');
    }
  }, 20000);
  startAuthWatch();
  maybeStart();
}
window.MeuCadernoPonte = {
  openPanel: openPanel,
  status: statusText,
  syncNow: function () { return syncNow('teste'); },
  pullAll: pullAll,
  dryRun: dryRun,
  store: function () { return JSON.parse(JSON.stringify(store)); },
  _tx: { putNote: txPutNote, deleteNote: txDeleteNote, putBook: txPutBook },
  _hash: contentHash
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
})();
