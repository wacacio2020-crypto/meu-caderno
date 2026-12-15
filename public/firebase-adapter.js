// Adaptador Firebase modular do Meu Caderno. Não ativa sem configuração real.
const CONFIG = window.MEU_CADERNO_FIREBASE_CONFIG;
const VERSION = "11.10.0";
const state = { ready:false, user:null, app:null, auth:null, authMod:null, db:null, storage:null, error:null };
// Ouvintes de tempo real ativos, para parar todos ao sair da conta.
const snapshotWatchers = new Set();
function stopAllWatchers() {
  for (const stop of [...snapshotWatchers]) { try { stop(); } catch (_) {} }
  snapshotWatchers.clear();
}
function firestoreMod() {
  return import(`https://www.gstatic.com/firebasejs/${VERSION}/firebase-firestore.js`);
}
// Erros sempre em português simples, nunca falha silenciosa: o código
// original é preservado para quem chama poder reagir (ex.: conflito).
const ERROR_MESSAGES = {
  "permission-denied":"A nuvem recusou o acesso. Confira se você entrou com a conta Google certa e tente de novo.",
  "unauthenticated":"Sua conta Google não está conectada neste aparelho. Conecte o Google para sincronizar e tente de novo.",
  "unavailable":"A nuvem está indisponível ou sem internet agora. Confira a conexão e tente de novo; seus dados locais não foram alterados.",
  "deadline-exceeded":"A nuvem demorou demais para responder. Confira a internet e tente de novo.",
  "resource-exhausted":"O limite gratuito da nuvem foi atingido por enquanto. Tente de novo mais tarde; seus dados locais não foram alterados.",
  "cancelled":"A operação na nuvem foi cancelada antes de terminar. Tente de novo.",
  "not-found":"Não encontrei esse dado na nuvem. Ele pode ter sido apagado em outro aparelho.",
  "already-exists":"Esse dado já existe na nuvem.",
  "failed-precondition":"A nuvem não aceitou a operação do jeito que os dados estão agora. Tente sincronizar de novo.",
  "invalid-argument":"A nuvem recusou os dados enviados. Tente de novo; se repetir, avise quem cuida do aplicativo.",
  "internal":"A nuvem teve um problema interno. Tente de novo em alguns minutos.",
  "unknown":"Algo deu errado ao falar com a nuvem. Confira a internet e tente de novo.",
  "auth/popup-closed-by-user":"A janela do Google foi fechada antes de concluir. Toque em Conectar Google para sincronizar e escolha sua conta até o fim.",
  "auth/cancelled-popup-request":"A janela do Google foi interrompida. Toque em Conectar Google para sincronizar e tente de novo.",
  "auth/network-request-failed":"Sem internet para falar com o Google agora. Confira a conexão e tente de novo.",
  "auth/unauthorized-domain":"Este endereço do site não está autorizado no Google. Avise quem cuida do aplicativo.",
  "auth/operation-not-allowed":"O login com Google não está ativado para este aplicativo. Avise quem cuida do aplicativo.",
  "auth/user-disabled":"Esta conta Google está desativada e não pode entrar.",
  "auth/too-many-requests":"Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.",
  "auth/requires-recent-login":"Por segurança, confirme sua conta Google de novo para continuar.",
  "storage/unauthorized":"A nuvem recusou o envio do anexo. Confira se você entrou com a conta Google certa.",
  "storage/quota-exceeded":"O espaço de anexos na nuvem acabou. Apague anexos antigos ou tente um arquivo menor.",
  "storage/retry-limit-exceeded":"O envio do anexo demorou demais e foi interrompido. Confira a internet e tente de novo.",
  "storage/canceled":"O envio do anexo foi cancelado.",
  "storage/invalid-format":"Esse anexo não foi aceito pela nuvem. Tente outro arquivo."
};
function makeError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  error.friendly = true;
  return error;
}
function friendlyError(error, fallback) {
  if (error?.friendly) return error;
  const message = ERROR_MESSAGES[error?.code] || fallback ||
    "Algo deu errado ao falar com a nuvem. Confira a internet e tente de novo; seus dados locais não foram alterados.";
  const wrapped = makeError(message, error?.code || undefined);
  if (error) wrapped.cause = error;
  return wrapped;
}
function reportCloudError(error, fallback) {
  const friendly = friendlyError(error, fallback);
  state.error = friendly;
  window.dispatchEvent(new CustomEvent("meu-caderno-cloud-error", {detail:{message:friendly.message, code:friendly.code || null}}));
  return friendly;
}

async function initialize() {
  if (!CONFIG || !CONFIG.apiKey || !CONFIG.projectId || !CONFIG.appId) {
    return { ready:false, reason:"missing-config" };
  }
  try {
    const base = `https://www.gstatic.com/firebasejs/${VERSION}`;
    const [appMod, authMod, storeMod, storageMod] = await Promise.all([
      import(`${base}/firebase-app.js`),
      import(`${base}/firebase-auth.js`),
      import(`${base}/firebase-firestore.js`),
      import(`${base}/firebase-storage.js`)
    ]);
    state.app = appMod.initializeApp(CONFIG);
    // Mantém o módulo Auth carregado antes do clique do usuário. Assim,
    // signInWithPopup é chamado diretamente durante o gesto de clique,
    // sem um await de import() que faça o navegador bloquear a janela.
    state.authMod = authMod;
    state.auth = authMod.getAuth(state.app);
    state.db = storeMod.getFirestore(state.app);
    state.storage = storageMod.getStorage(state.app);
    // Sessão guardada neste navegador, para continuar conectado ao reabrir.
    try { await authMod.setPersistence(state.auth, authMod.browserLocalPersistence); } catch (_) {}
    state.ready = true;
    authMod.onAuthStateChanged(state.auth, user => announceAuth(user));
    // Conclui eventual login iniciado por redirecionamento. Se voltamos de um
    // redirecionamento e nenhuma conta veio, isso é erro visível, nunca silêncio:
    // era exatamente o sintoma "parece conectar, mas nada acontece".
    authMod.getRedirectResult(state.auth).then(result => {
      const pending = sessionStorage.getItem("meu-caderno-login-pendente");
      sessionStorage.removeItem("meu-caderno-login-pendente");
      if (result?.user) announceAuth(result.user);
      else if (pending && !state.auth.currentUser) {
        const error = makeError("O Google não confirmou a conta ao voltar para o Meu Caderno. Toque em Conectar Google para sincronizar e tente de novo; se repetir, permita popups e cookies deste site no navegador.", "auth/redirect-no-user");
        state.error = error;
        window.dispatchEvent(new CustomEvent("meu-caderno-auth-error", {detail:{message:error.message, code:error.code}}));
      }
    }).catch(error => {
      sessionStorage.removeItem("meu-caderno-login-pendente");
      const friendly = friendlyError(error, "Não consegui concluir a entrada com o Google. Toque em Conectar Google para sincronizar e tente de novo.");
      state.error = friendly;
      window.dispatchEvent(new CustomEvent("meu-caderno-auth-error", {detail:{message:friendly.message, code:friendly.code || null}}));
    });
    return { ready:true };
  } catch (error) {
    const friendly = reportCloudError(error, "Não consegui iniciar a conexão com a nuvem. Confira a internet, recarregue a página e tente de novo; seus dados locais não foram alterados.");
    return { ready:false, reason:"initialization-error", message:friendly.message };
  }
}

// Avisa a interface na hora, sem depender só do ouvinte de autenticação.
function announceAuth(user) {
  state.user = user || null;
  if (!user) stopAllWatchers();
  window.dispatchEvent(new CustomEvent("meu-caderno-auth", {
    detail:{ signedIn:!!user, user:user ? { uid:user.uid, displayName:user.displayName, email:user.email, photoURL:user.photoURL } : null }
  }));
}
function googleProvider(prompt) {
  const { GoogleAuthProvider } = state.authMod;
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt });
  return provider;
}
// Entrada com janela popup, igual ao NotaViva: o redirecionamento entre
// domínios diferentes (web.app -> firebaseapp.com) é bloqueado pelos
// navegadores atuais e o login nunca concluía. O redirecionamento fica
// só como reserva, se a janela for bloqueada.
async function popupOrRedirect(popupFn, redirectFn) {
  try {
    const result = await popupFn();
    // Janela fechou "com sucesso" mas sem conta: nunca fingir que conectou.
    const user = result?.user || state.auth?.currentUser || null;
    if (!user) {
      throw makeError("O Google não confirmou a conta. Toque em Conectar Google para sincronizar e tente de novo; se repetir, permita popups e cookies deste site no navegador.", "auth/no-user-after-popup");
    }
    announceAuth(user);
    return result;
  } catch (error) {
    const fallback = ["auth/popup-blocked", "auth/operation-not-supported-in-this-environment", "auth/web-storage-unsupported"];
    if (fallback.includes(error?.code)) {
      // Marca que saímos para o Google: na volta, sem conta = erro visível.
      try { sessionStorage.setItem("meu-caderno-login-pendente", "1"); } catch (_) {}
      return redirectFn();
    }
    throw friendlyError(error, "Não consegui concluir a entrada com o Google. Toque em Conectar Google para sincronizar e tente de novo; se repetir, permita popups e cookies deste site no navegador.");
  }
}
function signInGoogle() {
  if (!state.ready || !state.authMod) throw makeError("O Firebase ainda está iniciando. Aguarde alguns segundos e tente novamente.");
  const { signInWithPopup, signInWithRedirect } = state.authMod;
  const provider = googleProvider("select_account");
  return popupOrRedirect(
    () => signInWithPopup(state.auth, provider),
    () => signInWithRedirect(state.auth, provider)
  );
}
async function reauthenticateGoogle() {
  if (!state.ready || !state.authMod) throw makeError("O Firebase ainda está iniciando. Aguarde alguns segundos e tente novamente.");
  const { reauthenticateWithPopup, reauthenticateWithRedirect, signInWithPopup, signInWithRedirect } = state.authMod;
  const provider = googleProvider("login select_account");
  if (!state.user) {
    return popupOrRedirect(
      () => signInWithPopup(state.auth, provider),
      () => signInWithRedirect(state.auth, provider)
    );
  }
  return popupOrRedirect(
    () => reauthenticateWithPopup(state.user, provider),
    () => reauthenticateWithRedirect(state.user, provider)
  );
}
async function signInGoogleForUnlock() {
  if (!state.ready || !state.authMod) throw makeError("O Firebase ainda está iniciando. Tente novamente.");
  const { signInWithPopup, signInWithRedirect } = state.authMod;
  const provider = googleProvider("login select_account");
  return popupOrRedirect(
    () => signInWithPopup(state.auth, provider),
    () => signInWithRedirect(state.auth, provider)
  );
}
const PIN_ITERATIONS = 310000;
function pinHex(bytes) {
  return Array.from(new Uint8Array(bytes)).map(value => value.toString(16).padStart(2,"0")).join("");
}
async function derivePinVerifier(pin, salt, iterations = PIN_ITERATIONS) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({name:"PBKDF2", salt, iterations, hash:"SHA-256"}, material, 256);
  return pinHex(bits);
}
const PIN_PATTERN = /^\d{4,12}$/;
async function getUnlockPin() {
  if (!state.ready || !state.user) throw makeError("Entre com sua conta Google primeiro.");
  try {
    const { doc, getDoc } = await firestoreMod();
    const snap = await getDoc(doc(state.db, userCollection("security"), "unlock"));
    return snap.exists() ? { id:"unlock", ...snap.data() } : null;
  } catch (error) {
    throw friendlyError(error, "Não consegui conferir o PIN guardado na nuvem. Confira a internet e tente de novo.");
  }
}
// Sem options.replace, recusa se já houver PIN (cadastro inicial). Com
// replace:true, substitui — só deve ser chamado após prova de identidade
// (Google) ou na troca de PIN dentro do aplicativo já desbloqueado.
async function writeUnlockPinRecord(record, options = {}) {
  if (!state.ready || !state.user) throw makeError("Entre com sua conta Google para salvar o PIN na nuvem.");
  try {
    const { doc, runTransaction, serverTimestamp } = await firestoreMod();
    const ref = doc(state.db, userCollection("security"), "unlock");
    await runTransaction(state.db, async transaction => {
      const existing = await transaction.get(ref);
      if (existing.exists() && options?.replace !== true) {
        throw makeError("Já existe um PIN cadastrado para esta conta. Para trocar o PIN, confirme sua identidade com o Google primeiro.", "pin/already-exists");
      }
      transaction.set(ref, { ...record, updatedAtClient:Date.now(), updatedAt:serverTimestamp() });
    });
  } catch (error) {
    throw friendlyError(error, "Não consegui salvar o PIN na nuvem. Confira a internet e tente de novo.");
  }
  return true;
}
async function setUnlockPin(pin, options = {}) {
  const pinText = String(pin ?? "");
  if (!PIN_PATTERN.test(pinText)) throw makeError("O PIN deve ter de 4 a 12 números.", "pin/invalid-format");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const verifier = await derivePinVerifier(pinText, salt);
  return writeUnlockPinRecord({
    version:2, salt:pinHex(salt), verifier, iterations:PIN_ITERATIONS, pinLength:pinText.length
  }, options);
}
// Prova já derivada neste aparelho (PIN pendente guardado sem o PIN puro):
// só aceita o formato exato que verifyUnlockPin sabe conferir.
async function setUnlockPinVerifier(record, options = {}) {
  const salt = record?.salt, verifier = record?.verifier;
  const iterations = Number(record?.iterations), pinLength = Number(record?.pinLength);
  if (typeof salt !== "string" || !/^[0-9a-f]{32}$/i.test(salt) ||
      typeof verifier !== "string" || !/^[0-9a-f]{64}$/i.test(verifier) ||
      !Number.isFinite(iterations) || iterations < 100000 || iterations > 2000000 ||
      !Number.isInteger(pinLength) || pinLength < 4 || pinLength > 12) {
    throw makeError("A prova do PIN guardada neste aparelho está incompleta. Troque o PIN de novo dentro do caderno.", "pin/record-incomplete");
  }
  return writeUnlockPinRecord({
    version:2, salt:salt.toLowerCase(), verifier:verifier.toLowerCase(), iterations, pinLength
  }, options);
}
// Retorna true (PIN certo), false (PIN errado ou fora do formato) ou
// null (ainda não há PIN na nuvem).
async function verifyUnlockPin(pin) {
  const pinText = String(pin ?? "");
  if (!PIN_PATTERN.test(pinText)) return false;
  if (!state.ready || !state.user) throw makeError("Este dispositivo ainda não está vinculado à sua conta Google. Use a opção Google para vinculá-lo primeiro.");
  const record = await getUnlockPin();
  if (!record) return null;
  if (typeof record.salt !== "string" || typeof record.verifier !== "string" ||
      !/^[0-9a-fA-F]+$/.test(record.salt) || record.salt.length % 2 !== 0 || !record.verifier) {
    throw makeError("O PIN guardado na nuvem está incompleto. Confirme sua identidade com o Google e cadastre um PIN novo.", "pin/record-incomplete");
  }
  const salt = new Uint8Array((record.salt.match(/.{2}/g)||[]).map(value => parseInt(value,16)));
  const storedIterations = Number(record.iterations);
  const iterations = Number.isFinite(storedIterations) && storedIterations > 0
    ? Math.min(storedIterations, 2000000) : PIN_ITERATIONS;
  const candidate = await derivePinVerifier(pinText, salt, iterations);
  if (candidate.length !== record.verifier.length) return false;
  let difference = 0;
  for (let i = 0; i < candidate.length; i++) difference |= candidate.charCodeAt(i) ^ record.verifier.charCodeAt(i);
  return difference === 0;
}
// Aparelhos com digital: documento único security/devices, mesclado por id
// em transação, sem apagar os outros aparelhos.
function sanitizeDevice(entry) {
  if (!entry || typeof entry.id !== "string" || !entry.id.trim()) return null;
  const disabled = entry.disabled === true;
  return {
    id: entry.id.trim().slice(0, 128),
    name: (typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : "Aparelho sem nome").slice(0, 80),
    bio: entry.bio === true && !disabled,
    disabled,
    updatedAtClient: Number.isFinite(entry.updatedAtClient) ? entry.updatedAtClient : null
  };
}
function sanitizeDeviceList(list) {
  if (!Array.isArray(list)) return [];
  const byId = new Map();
  for (const entry of list) {
    const device = sanitizeDevice(entry);
    if (device) byId.set(device.id, device);
  }
  return [...byId.values()];
}
async function updateDevices(mutator) {
  if (!state.ready || !state.user) throw makeError("Entre com sua conta Google primeiro.");
  let result;
  try {
    const { doc, runTransaction, serverTimestamp } = await firestoreMod();
    const ref = doc(state.db, userCollection("security"), "devices");
    await runTransaction(state.db, async transaction => {
      const snap = await transaction.get(ref);
      const list = sanitizeDeviceList(snap.exists() ? snap.data().list : []);
      result = mutator(list);
      // Teto de segurança: guarda os 100 aparelhos mais recentes da lista.
      transaction.set(ref, { list:result.list.slice(-100), updatedAtClient:Date.now(), updatedAt:serverTimestamp() });
    });
  } catch (error) {
    throw friendlyError(error, "Não consegui atualizar a lista de aparelhos na nuvem. Confira a internet e tente de novo.");
  }
  return result.value;
}
async function registerDevice(device) {
  const id = typeof device?.id === "string" ? device.id.trim().slice(0, 128) : "";
  if (!id) throw makeError("Não consegui identificar este aparelho para registrá-lo na nuvem.", "device/invalid");
  const name = typeof device.name === "string" ? device.name.trim().slice(0, 80) : "";
  return updateDevices(list => {
    const index = list.findIndex(item => item.id === id);
    const existing = index >= 0 ? list[index] : null;
    // Aparelho desligado à distância continua desligado ao se registrar de
    // novo; religar a digital é papel de setDeviceBio(id, true).
    const disabled = existing ? existing.disabled === true : false;
    const entry = {
      id,
      name: name || existing?.name || "Aparelho sem nome",
      bio: disabled ? false : (device.bio === undefined ? !!(existing && existing.bio) : device.bio === true),
      disabled,
      updatedAtClient: Date.now()
    };
    const next = [...list];
    if (index >= 0) next[index] = entry; else next.push(entry);
    return { list:next, value:{ ...entry } };
  });
}
async function listDevices() {
  if (!state.ready || !state.user) throw makeError("Entre com sua conta Google primeiro.");
  try {
    const { doc, getDoc } = await firestoreMod();
    const snap = await getDoc(doc(state.db, userCollection("security"), "devices"));
    return snap.exists() ? sanitizeDeviceList(snap.data().list) : [];
  } catch (error) {
    throw friendlyError(error, "Não consegui ler a lista de aparelhos da nuvem. Confira a internet e tente de novo.");
  }
}
// Desligar a digital de um aparelho: bio:false e disabled:true, para o
// aparelho saber que deve apagar a credencial guardada nele.
async function setDeviceBio(deviceId, bio) {
  const id = typeof deviceId === "string" ? deviceId.trim().slice(0, 128) : "";
  if (!id) throw makeError("Não consegui identificar o aparelho para mudar a digital.", "device/invalid");
  return updateDevices(list => {
    const index = list.findIndex(item => item.id === id);
    if (index < 0) throw makeError("Não encontrei esse aparelho na lista da nuvem. Atualize a lista e tente de novo.", "device/not-found");
    const entry = { ...list[index], bio:bio === true, disabled:bio !== true, updatedAtClient:Date.now() };
    const next = [...list];
    next[index] = entry;
    return { list:next, value:{ ...entry } };
  });
}
async function signOut() {
  stopAllWatchers();
  if (!state.ready) return;
  try {
    const firebaseSignOut = state.authMod?.signOut ||
      (await import(`https://www.gstatic.com/firebasejs/${VERSION}/firebase-auth.js`)).signOut;
    await firebaseSignOut(state.auth);
    state.user = null;
  } catch (error) {
    throw friendlyError(error, "Não consegui sair da conta Google neste aparelho. Tente de novo.");
  }
}
function userCollection(collectionName) {
  if (!state.ready || !state.user) throw makeError("Entre com sua conta Google primeiro.");
  // Todos os dados ficam sob o UID autenticado.
  return `users/${state.user.uid}/${collectionName}`;
}
async function saveDocument(collectionName, documentId, data) {
  try {
    const { doc, setDoc, serverTimestamp } = await firestoreMod();
    const safeData = { ...data, updatedAt:serverTimestamp() };
    return await setDoc(doc(state.db, userCollection(collectionName), documentId), safeData, {merge:true});
  } catch (error) {
    throw friendlyError(error, "Não consegui salvar na nuvem. Confira a internet e tente de novo; seus dados locais não foram alterados.");
  }
}
async function readCollection(collectionName) {
  try {
    const { collection, getDocs } = await firestoreMod();
    const snap = await getDocs(collection(state.db, userCollection(collectionName)));
    return snap.docs.map(d => ({ id:d.id, ...d.data() }));
  } catch (error) {
    throw friendlyError(error, "Não consegui ler os dados da nuvem. Confira a internet e tente de novo; seus dados locais não foram alterados.");
  }
}
// Snapshot versionado em blocos para respeitar o limite de tamanho por documento.
// Blocos endereçados pelo conteúdo: o id é o resumo do próprio pedaço, então
// pedaços iguais entre gerações (ou dentro da mesma) são enviados uma vez só
// e compartilhados. O manifesto (syncMeta/current) guarda a lista ordenada
// de blocos; as 2 gerações anteriores ficam em syncMeta/versions como rede
// de segurança (atual + 2 anteriores = 3 cópias).
const SNAPSHOT_CHUNK_BYTES = 500 * 1024;
const SNAPSHOT_MAX_BYTES = 24 * 1024 * 1024;
const SNAPSHOT_KEPT_VERSIONS = 3;
function bytesToBase64(bytes) {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}
function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
async function sha256Hex(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
    .map(value => value.toString(16).padStart(2, "0")).join("");
}
// Manifesto limpo, só com os campos conhecidos; null se estiver inválido.
function sanitizeManifest(data) {
  if (!data || typeof data.generation !== "string" || !data.generation) return null;
  if (!Number.isInteger(data.total) || data.total < 1 || data.total > 64) return null;
  if (!Number.isInteger(data.byteLength) || data.byteLength < 0 || data.byteLength > SNAPSHOT_MAX_BYTES) return null;
  const manifest = {
    generation: data.generation,
    total: data.total,
    byteLength: data.byteLength,
    checksum: typeof data.checksum === "string" ? data.checksum : null,
    schema: Number.isInteger(data.schema) ? data.schema : 2
  };
  if (Array.isArray(data.chunks)) manifest.chunks = data.chunks.filter(id => typeof id === "string");
  if (data.updatedAt) manifest.updatedAt = data.updatedAt;
  if (Number.isFinite(data.updatedAtClient)) manifest.updatedAtClient = data.updatedAtClient;
  return manifest;
}
function manifestAt(manifest) {
  if (Number.isFinite(manifest.updatedAtClient)) return manifest.updatedAtClient;
  const updatedAt = manifest.updatedAt;
  if (updatedAt && typeof updatedAt.toMillis === "function") {
    try { return updatedAt.toMillis(); } catch (_) {}
  }
  if (Number.isFinite(updatedAt?.seconds)) return updatedAt.seconds * 1000;
  if (Number.isFinite(updatedAt)) return updatedAt;
  return null;
}
// Cópias anteriores a guardar ao publicar/restaurar: a atual que está
// saindo primeiro, depois as já guardadas, sem repetir geração e sem a
// geração que vai virar atual. No máximo 2 (atual + 2 = 3 cópias).
function previousManifests(becomingCurrentGeneration, currentData, versionsData) {
  const list = [];
  const seen = new Set([becomingCurrentGeneration]);
  const push = raw => {
    const manifest = sanitizeManifest(raw);
    if (manifest && !seen.has(manifest.generation)) {
      seen.add(manifest.generation);
      list.push(manifest);
    }
  };
  push(currentData);
  if (Array.isArray(versionsData?.list)) versionsData.list.forEach(push);
  return list.slice(0, SNAPSHOT_KEPT_VERSIONS - 1);
}
async function saveSnapshot(snapshot, expectedGeneration = null) {
  if (!state.ready || !state.user) throw makeError("Entre com sua conta Google primeiro.");
  if (snapshot === undefined) throw makeError("Não há dados para sincronizar agora.", "sync/empty-snapshot");
  const { collection, doc, getDoc, getDocs, setDoc, deleteDoc, serverTimestamp, runTransaction } = await firestoreMod();
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot));
  if (!bytes.length) throw makeError("Não há dados para sincronizar agora.", "sync/empty-snapshot");
  if (bytes.length > SNAPSHOT_MAX_BYTES) {
    throw makeError("Seus dados ultrapassam 24 MB. Os anexos grandes precisam de armazenamento próprio antes da sincronização.", "sync/snapshot-too-large");
  }
  const checksum = await sha256Hex(bytes);
  const generation = crypto.randomUUID();
  const total = Math.ceil(bytes.length / SNAPSHOT_CHUNK_BYTES);
  const parts = [];
  for (let index = 0; index < total; index++) {
    parts.push(bytes.subarray(index * SNAPSHOT_CHUNK_BYTES, Math.min(bytes.length, (index + 1) * SNAPSHOT_CHUNK_BYTES)));
  }
  // Id do bloco pelo conteúdo: pedaço igual = mesmo id, em qualquer geração.
  const chunkIds = await Promise.all(parts.map(async part => "c_" + (await sha256Hex(part)).slice(0, 40)));
  const chunksRef = collection(state.db, userCollection("syncChunks"));
  const manifestRef = doc(state.db, userCollection("syncMeta"), "current");
  const versionsRef = doc(state.db, userCollection("syncMeta"), "versions");
  // O que já existe na nuvem sai dos manifestos (atual + cópias guardadas):
  // são 2 documentos pequenos, sem baixar todos os blocos inteiros só para
  // saber o que mudou. Bloco enviado numa tentativa que falhou não está em
  // manifesto nenhum: ele é reenviado por cima do mesmo id (endereçado pelo
  // conteúdo, não faz mal) e nunca é apagado pela limpeza, que só apaga
  // bloco que algum manifesto já referenciou. Só no formato antigo (sem
  // lista de blocos no manifesto) a lista completa ainda é lida uma vez.
  let existingDocs;
  try {
    const [currentSnap, versionsSnap] = await Promise.all([getDoc(manifestRef), getDoc(versionsRef)]);
    const manifests = [];
    if (currentSnap.exists()) manifests.push(currentSnap.data());
    if (versionsSnap.exists() && Array.isArray(versionsSnap.data().list)) manifests.push(...versionsSnap.data().list);
    const knownIds = new Set();
    let oldFormat = false;
    for (const raw of manifests) {
      const manifest = sanitizeManifest(raw);
      if (!manifest) continue;
      if (Array.isArray(manifest.chunks)) manifest.chunks.forEach(id => knownIds.add(id));
      else oldFormat = true;
    }
    if (oldFormat) {
      existingDocs = (await getDocs(chunksRef)).docs.map(item => ({ id:item.id, generation:item.data().generation || null, ref:item.ref }));
    } else {
      existingDocs = [...knownIds].map(id => ({ id, generation:null, ref:doc(chunksRef, id) }));
    }
  } catch (error) {
    throw friendlyError(error, "Não consegui conferir o que já está na nuvem para sincronizar. Confira a internet e tente de novo; seus dados locais não foram alterados.");
  }
  const existingIds = new Set(existingDocs.map(item => item.id));
  const missing = [];
  const queued = new Set();
  chunkIds.forEach((id, index) => {
    if (!existingIds.has(id) && !queued.has(id)) { queued.add(id); missing.push({ id, part:parts[index] }); }
  });
  try {
    for (const { id, part } of missing) {
      await setDoc(doc(chunksRef, id), {
        payload: bytesToBase64(part), byteLength: part.length,
        contentAddressed: true, createdAtClient: Date.now()
      });
    }
  } catch (error) {
    // Blocos já enviados ficam na nuvem e são aproveitados na próxima
    // tentativa (são endereçados pelo conteúdo, não atrapalham ninguém).
    throw friendlyError(error, "Não consegui enviar parte dos dados para a nuvem. Confira a internet e tente sincronizar de novo; o que já subiu será aproveitado e seus dados locais não foram alterados.");
  }
  const manifest = {
    generation, total, byteLength: bytes.length, checksum, schema: 3,
    chunks: chunkIds, updatedAtClient: Date.now()
  };
  // Publica a nova geração somente se a versão lida ainda for a atual, e
  // empurra a geração que sai para a rede de segurança (versions).
  let keptPrevious = [];
  try {
    await runTransaction(state.db, async transaction => {
      const [current, versions] = await Promise.all([transaction.get(manifestRef), transaction.get(versionsRef)]);
      const currentData = current.exists() ? current.data() : null;
      const currentGeneration = currentData ? currentData.generation : null;
      if (currentGeneration !== expectedGeneration) {
        throw makeError("A nuvem foi alterada por outro dispositivo durante a sincronização. Tente sincronizar novamente para combinar as versões.", "sync/generation-conflict");
      }
      keptPrevious = previousManifests(generation, currentData, versions.exists() ? versions.data() : null);
      transaction.set(manifestRef, { ...manifest, updatedAt: serverTimestamp() });
      transaction.set(versionsRef, { list: keptPrevious, updatedAtClient: Date.now(), updatedAt: serverTimestamp() });
    });
  } catch (error) {
    throw friendlyError(error, "Não consegui publicar a nova cópia na nuvem. Confira a internet e tente sincronizar de novo; seus dados locais não foram alterados.");
  }
  // Limpeza: só apaga bloco que nenhuma das 3 cópias mantidas referencia.
  // Bloco do formato antigo é referenciado pela geração do manifesto;
  // bloco novo, pela lista chunks. Falha aqui não desfaz a sincronização,
  // mas também não é silenciosa: avisa e a próxima sincronização limpa.
  const referencedIds = new Set(chunkIds);
  const referencedGenerations = new Set([generation]);
  for (const kept of keptPrevious) {
    referencedGenerations.add(kept.generation);
    if (Array.isArray(kept.chunks)) kept.chunks.forEach(id => referencedIds.add(id));
  }
  let cleanupFailures = 0;
  for (const item of existingDocs) {
    if (referencedIds.has(item.id)) continue;
    if (item.generation && referencedGenerations.has(item.generation)) continue;
    try { await deleteDoc(item.ref); } catch (_) { cleanupFailures++; }
  }
  if (cleanupFailures > 0) {
    reportCloudError(makeError(
      `A sincronização deu certo, mas não consegui apagar ${cleanupFailures} bloco(s) antigo(s) da nuvem. Eles serão limpos numa próxima sincronização.`,
      "sync/cleanup-failed"));
  }
  // Conferência leve pós-envio: relê só o manifesto, não o snapshot inteiro.
  let published;
  try {
    published = await getDoc(manifestRef);
  } catch (error) {
    throw friendlyError(error, "A sincronização foi enviada, mas não consegui conferir o resultado na nuvem. Confira a internet e sincronize de novo para confirmar.");
  }
  const publishedData = published.exists() ? published.data() : null;
  if (publishedData && publishedData.generation !== generation) {
    throw makeError("Outro dispositivo sincronizou logo em seguida. Sincronize novamente para combinar as versões.", "sync/generation-conflict");
  }
  if (!publishedData || publishedData.checksum !== checksum ||
      !Array.isArray(publishedData.chunks) || publishedData.chunks.length !== total) {
    throw makeError("A sincronização foi enviada, mas a conferência de integridade não confirmou a mesma versão. Tente sincronizar novamente.", "sync/integrity-check-failed");
  }
  return {
    generation, chunks: total, bytes: bytes.length, checksum, verified: true,
    uploadedChunks: missing.length, reusedChunks: queued.size ? total - missing.length : total
  };
}
async function readSnapshot() {
  if (!state.ready || !state.user) throw makeError("Entre com sua conta Google primeiro.");
  const { collection, doc, getDoc, getDocs, query, where } = await firestoreMod();
  const manifestRef = doc(state.db, userCollection("syncMeta"), "current");
  const chunksRef = collection(state.db, userCollection("syncChunks"));
  // A geração antiga pode ser limpa enquanto um leitor ainda a carrega.
  // Nesse caso, relê o manifesto e tenta uma vez com a geração mais recente.
  for (let attempt = 0; attempt < 2; attempt++) {
    let manifest;
    try {
      manifest = await getDoc(manifestRef);
    } catch (error) {
      throw friendlyError(error, "Não consegui ler a cópia da nuvem. Confira a internet e tente de novo; seus dados locais não foram alterados.");
    }
    if (!manifest.exists()) return null;
    const meta = manifest.data();
    let problem = null;
    let parts = null;
    if (!sanitizeManifest(meta)) {
      problem = "O índice da sincronização está inválido. Seus dados locais não foram alterados.";
    } else if (Array.isArray(meta.chunks)) {
      // Formato novo: blocos endereçados pelo conteúdo, na ordem do manifesto.
      if (meta.chunks.length !== meta.total || meta.chunks.some(id => typeof id !== "string" || !/^c_[0-9a-f]{40}$/.test(id))) {
        problem = "O índice da sincronização está inválido. Seus dados locais não foram alterados.";
      } else {
        try {
          const fetched = new Map();
          await Promise.all([...new Set(meta.chunks)].map(async id => {
            const snap = await getDoc(doc(chunksRef, id));
            fetched.set(id, snap.exists() ? snap.data().payload : null);
          }));
          parts = meta.chunks.map(id => fetched.get(id));
          if (parts.some(part => typeof part !== "string")) {
            parts = null;
            problem = "A cópia na nuvem está incompleta. Seus dados locais não foram alterados.";
          }
        } catch (error) {
          throw friendlyError(error, "Não consegui baixar a cópia da nuvem. Confira a internet e tente de novo; seus dados locais não foram alterados.");
        }
      }
    } else {
      // Formato antigo: blocos com a geração gravada em cada documento.
      try {
        const snap = await getDocs(query(chunksRef, where("generation", "==", meta.generation)));
        parts = new Array(meta.total);
        snap.forEach(item => {
          const data = item.data();
          if (Number.isInteger(data.index) && data.index >= 0 && data.index < meta.total) parts[data.index] = data.payload;
        });
        if (parts.some(part => typeof part !== "string")) {
          parts = null;
          problem = "A cópia na nuvem está incompleta. Seus dados locais não foram alterados.";
        }
      } catch (error) {
        throw friendlyError(error, "Não consegui baixar a cópia da nuvem. Confira a internet e tente de novo; seus dados locais não foram alterados.");
      }
    }
    let snapshot = null;
    let checksum = null;
    if (!problem && parts) {
      try {
        const decoded = parts.map(base64ToBytes);
        const size = decoded.reduce((sum, part) => sum + part.length, 0);
        if (size !== meta.byteLength || size > SNAPSHOT_MAX_BYTES) {
          problem = "A cópia na nuvem falhou na verificação de integridade. Seus dados locais não foram alterados.";
        } else {
          const bytes = new Uint8Array(size);
          let offset = 0;
          decoded.forEach(part => { bytes.set(part, offset); offset += part.length; });
          checksum = await sha256Hex(bytes);
          if (meta.checksum && checksum !== meta.checksum) {
            problem = "A cópia na nuvem não passou na verificação SHA-256. Seus dados locais não foram alterados.";
          } else {
            snapshot = JSON.parse(new TextDecoder().decode(bytes));
          }
        }
      } catch (_) {
        problem = "A cópia na nuvem falhou na verificação de integridade. Seus dados locais não foram alterados.";
      }
    }
    if (problem) {
      let latest = null;
      try { latest = await getDoc(manifestRef); } catch (_) {}
      if (attempt === 0 && latest?.exists() && latest.data().generation !== meta.generation) continue;
      throw makeError(problem, "sync/integrity-check-failed");
    }
    return { generation: meta.generation, snapshot, updatedAt: meta.updatedAt || null, checksum };
  }
  throw makeError("Não foi possível obter uma versão estável da cópia na nuvem. Tente novamente.", "sync/integrity-check-failed");
}
// Rede de segurança: lista as cópias guardadas (atual primeiro, até 3).
async function listCloudVersions() {
  if (!state.ready || !state.user) throw makeError("Entre com sua conta Google primeiro.");
  try {
    const { doc, getDoc } = await firestoreMod();
    const [current, versions] = await Promise.all([
      getDoc(doc(state.db, userCollection("syncMeta"), "current")),
      getDoc(doc(state.db, userCollection("syncMeta"), "versions"))
    ]);
    const kept = [];
    const seen = new Set();
    const push = raw => {
      const manifest = sanitizeManifest(raw);
      if (manifest && !seen.has(manifest.generation)) { seen.add(manifest.generation); kept.push(manifest); }
    };
    if (current.exists()) push(current.data());
    if (versions.exists() && Array.isArray(versions.data().list)) versions.data().list.forEach(push);
    return kept.slice(0, SNAPSHOT_KEPT_VERSIONS)
      .map(manifest => ({ generation:manifest.generation, byteLength:manifest.byteLength, at:manifestAt(manifest) }));
  } catch (error) {
    throw friendlyError(error, "Não consegui listar as cópias guardadas na nuvem. Confira a internet e tente de novo.");
  }
}
// Republica uma cópia guardada como atual. A cópia que sai da frente entra
// na rede de segurança, então restaurar também pode ser desfeito. Devolve o
// manifesto restaurado; quem chama relê com readSnapshot() para pegar os dados.
async function restoreCloudVersion(generation) {
  if (!state.ready || !state.user) throw makeError("Entre com sua conta Google primeiro.");
  if (typeof generation !== "string" || !generation) {
    throw makeError("Não consegui identificar qual cópia da nuvem restaurar.", "sync/version-invalid");
  }
  const { doc, getDoc, runTransaction, serverTimestamp } = await firestoreMod();
  const manifestRef = doc(state.db, userCollection("syncMeta"), "current");
  const versionsRef = doc(state.db, userCollection("syncMeta"), "versions");
  let initialCurrentGeneration;
  try {
    const current = await getDoc(manifestRef);
    initialCurrentGeneration = current.exists() ? current.data().generation : null;
  } catch (error) {
    throw friendlyError(error, "Não consegui conferir a cópia atual da nuvem para restaurar. Confira a internet e tente de novo; seus dados locais não foram alterados.");
  }
  let restored = null;
  try {
    await runTransaction(state.db, async transaction => {
      const [current, versions] = await Promise.all([transaction.get(manifestRef), transaction.get(versionsRef)]);
      const currentData = current.exists() ? current.data() : null;
      const versionsData = versions.exists() ? versions.data() : null;
      const currentGeneration = currentData ? currentData.generation : null;
      if (currentGeneration !== initialCurrentGeneration) {
        throw makeError("A nuvem foi alterada por outro dispositivo. Atualize a lista de cópias e tente restaurar de novo.", "sync/generation-conflict");
      }
      if (currentGeneration === generation) {
        restored = sanitizeManifest(currentData);
        if (!restored) throw makeError("A cópia atual da nuvem está inválida e não pode ser restaurada.", "sync/version-invalid");
        return;
      }
      const target = (Array.isArray(versionsData?.list) ? versionsData.list : [])
        .map(sanitizeManifest).find(manifest => manifest && manifest.generation === generation);
      if (!target) {
        throw makeError("Não encontrei essa cópia guardada na nuvem. Ela pode já ter saído da rede de segurança; atualize a lista e tente de novo.", "sync/version-not-found");
      }
      const now = Date.now();
      restored = { ...target, updatedAtClient: now, restoredAtClient: now };
      const keptPrevious = previousManifests(generation, currentData, versionsData);
      transaction.set(manifestRef, { ...restored, updatedAt: serverTimestamp() });
      transaction.set(versionsRef, { list: keptPrevious, updatedAtClient: now, updatedAt: serverTimestamp() });
    });
  } catch (error) {
    throw friendlyError(error, "Não consegui restaurar essa cópia da nuvem. Confira a internet e tente de novo; seus dados locais não foram alterados.");
  }
  return restored;
}
// Tempo real: avisa quando a geração atual muda na nuvem (outro aparelho
// sincronizou). Retorna a função para parar de escutar; sem usuário, retorna
// função vazia sem quebrar. Para sozinho ao sair da conta.
function watchSnapshot(callback) {
  if (typeof callback !== "function") {
    throw makeError("Não consegui escutar a nuvem: falta a função que recebe os avisos de sincronização.", "sync/watch-invalid-callback");
  }
  if (!state.ready || !state.user) return () => {};
  const uid = state.user.uid;
  let stopped = false;
  let unsubscribe = null;
  let lastGeneration; // undefined = ainda não ouviu nada
  const stop = () => {
    if (stopped) return;
    stopped = true;
    snapshotWatchers.delete(stop);
    if (unsubscribe) { try { unsubscribe(); } catch (_) {} unsubscribe = null; }
  };
  snapshotWatchers.add(stop);
  firestoreMod().then(({ doc, onSnapshot }) => {
    if (stopped) return;
    if (state.user?.uid !== uid) { stop(); return; }
    unsubscribe = onSnapshot(doc(state.db, `users/${uid}/syncMeta`, "current"), snap => {
      if (stopped) return;
      const generation = snap.exists() ? snap.data().generation || null : null;
      if (generation === lastGeneration) return;
      const firstEmpty = lastGeneration === undefined && !generation;
      lastGeneration = generation;
      if (firstEmpty) return;
      try { callback({ generation }); }
      catch (error) { reportCloudError(error, "Algo deu errado ao receber o aviso de sincronização da nuvem."); }
    }, error => {
      if (!stopped) reportCloudError(error, "Parei de receber avisos de sincronização da nuvem. Confira a internet e tente sincronizar manualmente.");
    });
  }).catch(error => {
    if (!stopped) reportCloudError(error, "Não consegui escutar avisos de sincronização da nuvem. Confira a internet e tente sincronizar manualmente.");
  });
  return stop;
}
async function uploadAttachment(file, path) {
  if (!state.ready || !state.user) throw makeError("Entre com sua conta Google primeiro.");
  if (!file) throw makeError("Não consegui identificar o anexo para enviar à nuvem.", "storage/invalid-file");
  try {
    const { ref, uploadBytes, getDownloadURL } = await import(`https://www.gstatic.com/firebasejs/${VERSION}/firebase-storage.js`);
    const safeName = String(file.name || "anexo").replace(/[^a-zA-Z0-9._-]/g,"_");
    const safePath = `users/${state.user.uid}/${path || "attachments"}/${Date.now()}-${safeName}`;
    const result = await uploadBytes(ref(state.storage, safePath), file);
    return { path:safePath, url:await getDownloadURL(result.ref), name:file.name, size:file.size, contentType:file.type };
  } catch (error) {
    throw friendlyError(error, "Não consegui enviar o anexo para a nuvem. Confira a internet e tente de novo.");
  }
}

window.MeuCadernoCloud = { initialize, signInGoogle, signInGoogleForUnlock, reauthenticateGoogle, signOut, saveDocument, readCollection, getUnlockPin, setUnlockPin, setUnlockPinVerifier, verifyUnlockPin, registerDevice, listDevices, setDeviceBio, saveSnapshot, readSnapshot, listCloudVersions, restoreCloudVersion, watchSnapshot, uploadAttachment, get state(){return {...state};} };
initialize().then(result => window.dispatchEvent(new CustomEvent("meu-caderno-cloud-ready",{detail:result})));
