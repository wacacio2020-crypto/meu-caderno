// Adaptador Firebase modular do Meu Caderno. Não ativa sem configuração real.
const CONFIG = window.MEU_CADERNO_FIREBASE_CONFIG;
const VERSION = "11.10.0";
const state = { ready:false, user:null, app:null, auth:null, db:null, storage:null, error:null };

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
    state.auth = authMod.getAuth(state.app);
    state.db = storeMod.getFirestore(state.app);
    state.storage = storageMod.getStorage(state.app);
    state.ready = true;
    authMod.onAuthStateChanged(state.auth, user => {
      state.user = user || null;
      window.dispatchEvent(new CustomEvent("meu-caderno-auth", {
        detail:{ signedIn:!!user, user:user ? { uid:user.uid, displayName:user.displayName, email:user.email, photoURL:user.photoURL } : null }
      }));
    });
    return { ready:true };
  } catch (error) {
    state.error = error;
    window.dispatchEvent(new CustomEvent("meu-caderno-cloud-error", {detail:{message:error.message}}));
    return { ready:false, reason:"initialization-error", message:error.message };
  }
}

async function signInGoogle() {
  if (!state.ready) throw new Error("Configure o Firebase antes de entrar.");
  const { GoogleAuthProvider, signInWithPopup } = await import(`https://www.gstatic.com/firebasejs/${VERSION}/firebase-auth.js`);
  return signInWithPopup(state.auth, new GoogleAuthProvider());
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
async function uploadAttachment(file, path) {
  if (!state.ready || !state.user) throw new Error("Entre com sua conta Google primeiro.");
  const { ref, uploadBytes, getDownloadURL } = await import(`https://www.gstatic.com/firebasejs/${VERSION}/firebase-storage.js`);
  const safePath = `users/${state.user.uid}/${path || "attachments"}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g,"_")}`;
  const result = await uploadBytes(ref(state.storage, safePath), file);
  return { path:safePath, url:await getDownloadURL(result.ref), name:file.name, size:file.size, contentType:file.type };
}

window.MeuCadernoCloud = { initialize, signInGoogle, signOut, saveDocument, readCollection, uploadAttachment, get state(){return {...state};} };
initialize().then(result => window.dispatchEvent(new CustomEvent("meu-caderno-cloud-ready",{detail:result})));
