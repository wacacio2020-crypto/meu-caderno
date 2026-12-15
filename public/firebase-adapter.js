// Adaptador Firebase modular do Meu Caderno. Não ativa sem configuração real.
const CONFIG = window.MEU_CADERNO_FIREBASE_CONFIG;
const VERSION = "11.10.0";
const state = { ready:false, user:null, app:null, auth:null, authMod:null, db:null, storage:null, error:null };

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
        const error = new Error("O Google não confirmou a conta ao voltar para o Meu Caderno. Toque em Conectar Google para sincronizar e tente de novo; se repetir, permita popups e cookies deste site no navegador.");
        error.code = "auth/redirect-no-user";
        state.error = error;
        window.dispatchEvent(new CustomEvent("meu-caderno-auth-error", {detail:{message:error.message, code:error.code}}));
      }
    }).catch(error => {
      sessionStorage.removeItem("meu-caderno-login-pendente");
      state.error = error;
      window.dispatchEvent(new CustomEvent("meu-caderno-auth-error", {detail:{message:error.message, code:error.code}}));
    });
    return { ready:true };
  } catch (error) {
    state.error = error;
    window.dispatchEvent(new CustomEvent("meu-caderno-cloud-error", {detail:{message:error.message}}));
    return { ready:false, reason:"initialization-error", message:error.message };
  }
}

// Avisa a interface na hora, sem depender só do ouvinte de autenticação.
function announceAuth(user) {
  state.user = user || null;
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
      const error = new Error("O Google não confirmou a conta. Toque em Conectar Google para sincronizar e tente de novo; se repetir, permita popups e cookies deste site no navegador.");
      error.code = "auth/no-user-after-popup";
      throw error;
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
    throw error;
  }
}
function signInGoogle() {
  if (!state.ready || !state.authMod) throw new Error("O Firebase ainda está iniciando. Aguarde alguns segundos e tente novamente.");
  const { signInWithPopup, signInWithRedirect } = state.authMod;
  const provider = googleProvider("select_account");
  return popupOrRedirect(
    () => signInWithPopup(state.auth, provider),
    () => signInWithRedirect(state.auth, provider)
  );
}
async function reauthenticateGoogle() {
  if (!state.ready || !state.authMod) throw new Error("O Firebase ainda está iniciando. Aguarde alguns segundos e tente novamente.");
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
  if (!state.ready || !state.authMod) throw new Error("O Firebase ainda está iniciando. Tente novamente.");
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
async function getUnlockPin() {
  const records = await readCollection("security");
  return records.find(item => item.id === "unlock") || null;
}
async function setUnlockPin(pin) {
  if (!/^\d{6}$/.test(String(pin))) throw new Error("O PIN deve ter exatamente 6 números.");
  if (!state.user) throw new Error("Entre com sua conta Google para salvar o PIN na nuvem.");
  const existing = await getUnlockPin();
  if (existing) throw new Error("Já existe um PIN cadastrado para esta conta. Use o PIN atual para desbloquear.");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const verifier = await derivePinVerifier(String(pin), salt);
  await saveDocument("security", "unlock", {version:1, salt:pinHex(salt), verifier, iterations:PIN_ITERATIONS});
  return true;
}
async function verifyUnlockPin(pin) {
  if (!/^\d{6}$/.test(String(pin))) return false;
  if (!state.user) throw new Error("Este dispositivo ainda não está vinculado à sua conta Google. Use a opção Google para vinculá-lo primeiro.");
  const record = await getUnlockPin();
  if (!record) return null;
  const salt = new Uint8Array((record.salt.match(/.{2}/g)||[]).map(value => parseInt(value,16)));
  const candidate = await derivePinVerifier(String(pin), salt, Number(record.iterations)||PIN_ITERATIONS);
  return candidate === record.verifier;
}
async function signOut() {
  if (!state.ready) return;
  const { signOut: firebaseSignOut } = await import(`https://www.gstatic.com/firebasejs/${VERSION}/firebase-auth.js`);
  return firebaseSignOut(state.auth);
}
function userCollection(collectionName) {
  if (!state.ready || !state.user) throw new Error("Entre com sua conta Google primeiro.");
  // Todos os dados ficam sob o UID autenticado.
  return `users/${state.user.uid}/${collectionName}`;
}
async function saveDocument(collectionName, documentId, data) {
  const { doc, setDoc, serverTimestamp } = await import(`https://www.gstatic.com/firebasejs/${VERSION}/firebase-firestore.js`);
  const safeData = { ...data, updatedAt:serverTimestamp() };
  return setDoc(doc(state.db, userCollection(collectionName), documentId), safeData, {merge:true});
}
async function readCollection(collectionName) {
  const { collection, getDocs } = await import(`https://www.gstatic.com/firebasejs/${VERSION}/firebase-firestore.js`);
  const snap = await getDocs(collection(state.db, userCollection(collectionName)));
  return snap.docs.map(d => ({ id:d.id, ...d.data() }));
}
// Snapshot versionado em blocos para respeitar o limite de tamanho por documento.
const SNAPSHOT_CHUNK_BYTES = 500 * 1024;
const SNAPSHOT_MAX_BYTES = 24 * 1024 * 1024;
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
async function saveSnapshot(snapshot, expectedGeneration = null) {
  if (!state.ready || !state.user) throw new Error("Entre com sua conta Google primeiro.");
  const { collection, doc, getDocs, setDoc, deleteDoc, serverTimestamp, runTransaction } =
    await import(`https://www.gstatic.com/firebasejs/${VERSION}/firebase-firestore.js`);
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot));
  if (bytes.length > SNAPSHOT_MAX_BYTES) {
    throw new Error("Seus dados ultrapassam 24 MB. Os anexos grandes precisam de armazenamento próprio antes da sincronização.");
  }
  const checksum = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
    .map(value => value.toString(16).padStart(2, "0")).join("");
  const generation = crypto.randomUUID();
  const chunksRef = collection(state.db, userCollection("syncChunks"));
  const oldSnapshot = await getDocs(chunksRef);
  const total = Math.ceil(bytes.length / SNAPSHOT_CHUNK_BYTES);
  // Se qualquer bloco falhar, remove todos os blocos provisórios já enviados.
  try {
    for (let index = 0; index < total; index++) {
      const part = bytes.subarray(index * SNAPSHOT_CHUNK_BYTES, Math.min(bytes.length, (index + 1) * SNAPSHOT_CHUNK_BYTES));
      await setDoc(doc(chunksRef, generation + "_" + index), {
        generation, index, total, payload: bytesToBase64(part)
      });
    }
  } catch (error) {
    for (let index = 0; index < total; index++) {
      await deleteDoc(doc(chunksRef, generation + "_" + index)).catch(() => {});
    }
    throw error;
  }
  // Publica a nova geração somente se a versão lida ainda for a atual.
  const manifestRef = doc(state.db, userCollection("syncMeta"), "current");
  try {
    await runTransaction(state.db, async transaction => {
      const current = await transaction.get(manifestRef);
      const currentGeneration = current.exists() ? current.data().generation : null;
      if (currentGeneration !== expectedGeneration) {
        const conflict = new Error("A nuvem foi alterada por outro dispositivo durante a sincronização. Tente sincronizar novamente para combinar as versões.");
        conflict.code = "sync/generation-conflict";
        throw conflict;
      }
      transaction.set(manifestRef, {
        generation, total, byteLength: bytes.length, checksum, schema: 2, updatedAt: serverTimestamp()
      });
    });
  } catch (error) {
    for (let index = 0; index < total; index++) {
      await deleteDoc(doc(chunksRef, generation + "_" + index)).catch(() => {});
    }
    throw error;
  }
  // A limpeza antiga é secundária: falhas aqui não invalidam a geração publicada.
  const obsolete = oldSnapshot.docs.filter(item => item.data().generation !== generation);
  for (const item of obsolete) await deleteDoc(item.ref).catch(() => {});
  // Confirma a geração publicada por uma leitura independente antes de reportar sucesso.
  const verified = await readSnapshot();
  if (!verified || verified.generation !== generation || verified.checksum !== checksum) {
    const error = new Error("A sincronização foi enviada, mas a conferência de integridade não confirmou a mesma versão. Tente sincronizar novamente.");
    error.code = "sync/integrity-check-failed";
    throw error;
  }
  return { generation, chunks: total, bytes: bytes.length, checksum, verified: true };
}
async function readSnapshot() {
  if (!state.ready || !state.user) throw new Error("Entre com sua conta Google primeiro.");
  const { collection, doc, getDoc, getDocs, query, where } =
    await import(`https://www.gstatic.com/firebasejs/${VERSION}/firebase-firestore.js`);
  const manifestRef = doc(state.db, userCollection("syncMeta"), "current");
  const chunksRef = collection(state.db, userCollection("syncChunks"));
  // A geração antiga pode ser limpa enquanto um leitor ainda a carrega.
  // Nesse caso, relê o manifesto e tenta uma vez com a geração mais recente.
  for (let attempt = 0; attempt < 2; attempt++) {
    const manifest = await getDoc(manifestRef);
    if (!manifest.exists()) return null;
    const meta = manifest.data();
    if (!Number.isInteger(meta.total) || meta.total < 1 || meta.total > 64 || !meta.generation) {
      throw new Error("O índice da sincronização está inválido. Seus dados locais não foram alterados.");
    }
    const snap = await getDocs(query(chunksRef, where("generation", "==", meta.generation)));
    const parts = new Array(meta.total);
    snap.forEach(item => {
      const data = item.data();
      if (Number.isInteger(data.index) && data.index >= 0 && data.index < meta.total) parts[data.index] = data.payload;
    });
    const incomplete = parts.some(part => typeof part !== "string");
    if (incomplete) {
      const latest = await getDoc(manifestRef);
      if (attempt === 0 && latest.exists() && latest.data().generation !== meta.generation) continue;
      throw new Error("A cópia na nuvem está incompleta. Seus dados locais não foram alterados.");
    }
    const decoded = parts.map(base64ToBytes);
    const size = decoded.reduce((sum, part) => sum + part.length, 0);
    if (size !== meta.byteLength || size > SNAPSHOT_MAX_BYTES) {
      const latest = await getDoc(manifestRef);
      if (attempt === 0 && latest.exists() && latest.data().generation !== meta.generation) continue;
      throw new Error("A cópia na nuvem falhou na verificação de integridade. Seus dados locais não foram alterados.");
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    decoded.forEach(part => { bytes.set(part, offset); offset += part.length; });
    const checksum = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
      .map(value => value.toString(16).padStart(2, "0")).join("");
    if (meta.checksum && checksum !== meta.checksum) {
      const latest = await getDoc(manifestRef);
      if (attempt === 0 && latest.exists() && latest.data().generation !== meta.generation) continue;
      throw new Error("A cópia na nuvem não passou na verificação SHA-256. Seus dados locais não foram alterados.");
    }
    return { generation: meta.generation, snapshot: JSON.parse(new TextDecoder().decode(bytes)), updatedAt: meta.updatedAt || null, checksum };
  }
  throw new Error("Não foi possível obter uma versão estável da cópia na nuvem. Tente novamente.");
}
async function uploadAttachment(file, path) {
  if (!state.ready || !state.user) throw new Error("Entre com sua conta Google primeiro.");
  const { ref, uploadBytes, getDownloadURL } = await import(`https://www.gstatic.com/firebasejs/${VERSION}/firebase-storage.js`);
  const safePath = `users/${state.user.uid}/${path || "attachments"}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g,"_")}`;
  const result = await uploadBytes(ref(state.storage, safePath), file);
  return { path:safePath, url:await getDownloadURL(result.ref), name:file.name, size:file.size, contentType:file.type };
}

window.MeuCadernoCloud = { initialize, signInGoogle, signInGoogleForUnlock, reauthenticateGoogle, signOut, saveDocument, readCollection, getUnlockPin, setUnlockPin, verifyUnlockPin, saveSnapshot, readSnapshot, uploadAttachment, get state(){return {...state};} };
initialize().then(result => window.dispatchEvent(new CustomEvent("meu-caderno-cloud-ready",{detail:result})));
