// Adaptador Firebase modular do Meu Caderno. Não ativa sem configuração real.
const CONFIG = window.MEU_CADERNO_FIREBASE_CONFIG;
const VERSION = "11.10.0";
const state = { ready:false, user:null, app:null, auth:null, authMod:null, db:null, storage:null, error:null };
// Credencial capturada na volta do Google aberto nesta mesma tela para a
// ponte (só em memória, nunca guardada): a ponte consome depois do PIN.
let ponteRedirectCredential = null;
const GOOGLE_LOGIN_MARKER = "meu-caderno-login-em-andamento";
const GOOGLE_LOGIN_MARKER_TTL = 10 * 60 * 1000;
function markGoogleLoginInProgress() {
  try { sessionStorage.setItem(GOOGLE_LOGIN_MARKER, String(Date.now())); } catch (_) {}
  window.__mcGoogleLoginInProgress = true;
}
function clearGoogleLoginInProgress() {
  try { sessionStorage.removeItem(GOOGLE_LOGIN_MARKER); } catch (_) {}
  window.__mcGoogleLoginInProgress = false;
}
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
  // O aviso em português simples sempre carrega o código original do
  // erro no fim, para a próxima falha ser identificável no aviso e no
  // histórico de sincronização (ex.: "código do erro: invalid-argument").
  const text = String(message || "");
  const shown = code && !text.includes(code)
    ? `${text} (código do erro: ${code})`
    : text;
  const error = new Error(shown);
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
    state.app = appMod.getApps().find(app => app.name === '[DEFAULT]') || appMod.initializeApp(CONFIG);
    // Mantém o módulo Auth carregado antes do clique do usuário. Assim,
    // signInWithPopup é chamado diretamente durante o gesto de clique,
    // sem um await de import() que faça o navegador bloquear a janela.
    state.authMod = authMod;
    // Igual ao fluxo da ponte que funciona: resolvedor da janela do
    // Google criado JÁ na inicialização (não preguiçoso no clique) e
    // sessão guardada neste navegador. Com getAuth() puro, o resolvedor
    // (iframe do authDomain) só acordava no clique de conectar; a espera
    // vencia o gesto do toque e a janela voltava auth/popup-blocked,
    // mesmo com o clique chamando signInWithPopup direto e o endereço
    // de login acessível. Era a diferença para o botão da ponte, que
    // pré-carrega e aquece ao abrir o painel.
    try {
      state.auth = authMod.initializeAuth(state.app, {
        persistence: authMod.browserLocalPersistence,
        popupRedirectResolver: authMod.browserPopupRedirectResolver
      });
    } catch (_) {
      state.auth = authMod.getAuth(state.app);
      try { await authMod.setPersistence(state.auth, authMod.browserLocalPersistence); } catch (_) {}
    }
    state.db = storeMod.getFirestore(state.app);
    state.storage = storageMod.getStorage(state.app);
    state.ready = true;
    // Aquece o resolvedor da janela já ao ficar pronto, sem esperar o
    // clique: getRedirectResult inicializa o mesmo iframe sem abrir
    // janela nenhuma (mesmo aquecimento que a ponte faz ao abrir o painel).
    try { authMod.getRedirectResult(state.auth).catch(() => {}); } catch (_) {}
    authMod.onAuthStateChanged(state.auth, user => announceAuth(user));
    // Conclui eventual login iniciado por redirecionamento. Se voltamos de um
    // redirecionamento e nenhuma conta veio, isso é erro visível, nunca silêncio:
    // era exatamente o sintoma "parece conectar, mas nada acontece".
    authMod.getRedirectResult(state.auth).then(result => {
      const pending = sessionStorage.getItem("meu-caderno-login-pendente");
      sessionStorage.removeItem("meu-caderno-login-pendente");
      const pontePending = sessionStorage.getItem("meu-caderno-ponte-credencial-pendente");
      sessionStorage.removeItem("meu-caderno-ponte-credencial-pendente");
      if (pontePending) {
        // Volta do Google aberto nesta mesma tela para a ponte (a janela
        // não abriu neste navegador, ex.: Edge com pop-up barrado para
        // este site): guarda a credencial só em memória e avisa a ponte,
        // que aplica na casa comum depois do PIN. Sem conta na volta =
        // erro guardado para o painel mostrar, nunca silêncio.
        const credential = result?.user
          ? (authMod.GoogleAuthProvider.credentialFromResult(result) || result.credential || null)
          : null;
        ponteRedirectCredential = (result?.user && credential && (credential.idToken || credential.accessToken))
          ? { email: result.user.email || "", idToken: credential.idToken || null, accessToken: credential.accessToken || null }
          : { errorCode: "auth/redirect-no-user" };
        window.dispatchEvent(new CustomEvent("meu-caderno-ponte-credencial"));
      }
      if (result?.user) announceAuth(result.user);
      else if (pending && !state.auth.currentUser) {
        const error = makeError("O Google voltou para o Meu Caderno, mas o navegador não deixou confirmar a conta no redirecionamento. Permita pop-ups e cookies para este site (ícone de cadeado na barra de endereço) e toque em Conectar Google novamente.", "auth/redirect-no-user");
        state.error = error;
        window.dispatchEvent(new CustomEvent("meu-caderno-auth-error", {detail:{message:error.message, code:error.code}}));
      }
      if (!pontePending) {
        try {
          if (sessionStorage.getItem(GOOGLE_LOGIN_MARKER)) clearGoogleLoginInProgress();
        } catch (_) {
          window.__mcGoogleLoginInProgress = false;
        }
      }
    }).catch(error => {
      sessionStorage.removeItem("meu-caderno-login-pendente");
      const pontePending = sessionStorage.getItem("meu-caderno-ponte-credencial-pendente");
      if (pontePending) {
        sessionStorage.removeItem("meu-caderno-ponte-credencial-pendente");
        ponteRedirectCredential = { errorCode: error?.code || "auth/redirect-no-user" };
        window.dispatchEvent(new CustomEvent("meu-caderno-ponte-credencial"));
      } else {
        clearGoogleLoginInProgress();
      }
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

// Durante a captura de credencial para a ponte, o aviso à interface
// fica segurado: se a janela voltar com conta diferente, ela é
// recusada e desfeita ANTES de a interface reagir (sem o modal de
// "conta diferente" do caderno tomar o painel da ponte).
let ponteCapture = false;
let ponteCaptureSeq = 0;
function finishPonteCapture(finalUser) {
  // O ouvinte de autenticação avisa de forma assíncrona e pode chegar
  // depois da validação: segura o aviso mais um instante e só então
  // anuncia o estado final (conta certa ou desconectado).
  const seq = ponteCaptureSeq;
  setTimeout(() => {
    if (seq !== ponteCaptureSeq) return;
    ponteCapture = false;
    announceAuth(state.auth?.currentUser || finalUser || null);
  }, 1200);
}
// Avisa a interface na hora, sem depender só do ouvinte de autenticação.
function announceAuth(user) {
  if (ponteCapture) return;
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
function popupOrRedirect(popupFn, redirectFn) {
  // Chama signInWithPopup de forma SÍNCRONA no clique (mesmo padrão que já
  // funciona na ponte e nos outros cadernos), antes de qualquer await ou
  // gravação em storage, para não perder o gesto do clique no Edge.
  let promise;
  try {
    promise = popupFn();
  } catch (syncError) {
    promise = Promise.reject(syncError);
  }
  markGoogleLoginInProgress();
  let redirecting = false;
  return Promise.resolve(promise).then(result => {
    const user = result?.user || state.auth?.currentUser || null;
    if (!user) {
      throw makeError("O Google não confirmou a conta. Toque em Conectar Google para sincronizar e tente de novo; se repetir, permita popups e cookies deste site no navegador.", "auth/no-user-after-popup");
    }
    announceAuth(user);
    return result;
  }).catch(async error => {
    // A conta pode ter entrado por trás mesmo com o retorno da janela perdido
    // (comum em Edge/Chrome entre domínios): aceita sem abrir outra janela.
    if (state.auth?.currentUser) {
      announceAuth(state.auth.currentUser);
      return { user: state.auth.currentUser };
    }
    const sameOriginAuth = CONFIG?.authDomain && window.location.hostname === CONFIG.authDomain;
    const fallback = ["auth/popup-blocked", "auth/operation-not-supported-in-this-environment", "auth/web-storage-unsupported"];
    if (fallback.includes(error?.code)) {
      if (sameOriginAuth) {
        redirecting = true;
        try { sessionStorage.setItem("meu-caderno-login-pendente", "1"); } catch (_) {}
        markGoogleLoginInProgress();
        return redirectFn();
      }
      // Diagnóstico rápido: diferencia bloqueio de rede no authDomain de
      // bloqueio/perda do gesto no navegador (sem ficar no chute).
      let domainStatus = "desconhecido";
      if (CONFIG?.authDomain) {
        try {
          await fetch(`https://${CONFIG.authDomain}/__/auth/iframe`, { mode: "no-cors", cache: "no-store" });
          domainStatus = "acessível";
        } catch (_) {
          domainStatus = "bloqueado pela rede";
        }
      }
      console.error("Meu Caderno login popup error:", error, "authDomain:", CONFIG?.authDomain, domainStatus);
      const detalhe = error?.message ? ` Detalhe: ${error.message}` : "";
      throw makeError(
        `A janelinha do Google não abriu (${error.code}). Endereço de login ${CONFIG?.authDomain}: ${domainStatus}.${detalhe}`,
        error.code
      );
    }
    throw friendlyError(error, "Não consegui concluir a entrada com o Google. Toque em Conectar Google para sincronizar e tente de novo; se repetir, permita popups e cookies deste site no navegador.");
  }).finally(() => {
    if (!redirecting) clearGoogleLoginInProgress();
  });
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
// Pré-carga para o painel da ponte: garante módulo/Auth prontos ANTES
// do clique de conectar, para a janela nascer dentro do gesto do toque.
function prepareGoogleSignIn() {
  if (!(state.ready && state.authMod && state.auth)) return false;
  // Aquece o resolvedor de janela do Firebase (iframe do gapi) já ao
  // abrir o painel: por dentro, signInWithPopup espera esse iframe
  // antes de window.open; se ele só carregar no clique, a espera pode
  // vencer o gesto do toque no Edge e a janela volta popup-blocked,
  // mesmo com o clique chamando direto. getRedirectResult inicializa
  // o mesmo resolvedor sem abrir janela nenhuma.
  try { state.authMod.getRedirectResult(state.auth).catch(() => {}); } catch (_) {}
  return true;
}
function takePonteRedirectCredential() {
  const cred = ponteRedirectCredential;
  ponteRedirectCredential = null;
  return cred;
}
// Credencial Google fresca pelo fluxo que funciona neste domínio
// (authDomain igual ao do site), para a ponte entre cadernos aplicar na
// segunda conexão (casa comum em outro domínio, cujo retorno de janela/
// redirecionamento se perdia entre domínios em 2026-12-21). A janela abre
// DIRETO nesta chamada, sem await antes e sem reserva de redirecionamento:
// sair desta tela faria a página recarregar e pedir o PIN de novo. Quem
// chama valida o e-mail antes de usar; os tokens não são guardados aqui.
//
// SEMPRE signInWithPopup — o mesmo caminho do Google principal e dos
// outros cadernos, que abre direto no clique. A versão anterior usava
// reauthenticateWithPopup quando já havia conta conectada, e foi só
// esse caminho que voltou auth/popup-blocked no aparelho dele
// (2026-12-21): a reautenticação faz trabalho assíncrono sobre o
// usuário guardado antes de abrir a janela, e o gesto do toque se
// perde. Conta diferente escolhida na janela é recusada por quem
// chama (e-mail validado antes de aplicar na casa comum).
function getGoogleCredentialForPonte(emailHint) {
  if (!state.ready || !state.authMod) throw makeError("O Google do Meu Caderno ainda está iniciando. Aguarde alguns segundos e toque em conectar de novo.", "auth/not-ready");
  const { GoogleAuthProvider, signInWithPopup, signInWithRedirect } = state.authMod;
  const provider = new GoogleAuthProvider();
  const params = { prompt: "select_account" };
  if (emailHint) params.login_hint = emailHint;
  provider.setCustomParameters(params);
  const wasSignedIn = !!state.user;
  const previousEmail = state.user ? (state.user.email || "") : "";
  ponteCapture = true;
  ponteCaptureSeq++;
  const popup = signInWithPopup(state.auth, provider);
  return Promise.resolve(popup).then(async result => {
    const user = result?.user || state.auth?.currentUser || null;
    const credential = (GoogleAuthProvider.credentialFromResult
      ? GoogleAuthProvider.credentialFromResult(result)
      : null) || result?.credential || null;
    if (!user || !credential || (!credential.idToken && !credential.accessToken)) {
      throw makeError("O Google não confirmou a conta na janela. Toque em conectar e escolha a sua conta até o fim.", "auth/no-user-after-popup");
    }
    if (emailHint && String(user.email || "").toLowerCase() !== String(emailHint).toLowerCase()) {
      // Conta diferente: desfaz a entrada dela antes de avisar a
      // interface — nada sincroniza e o painel da ponte continua.
      try { await state.authMod.signOut(state.auth); } catch (_) {}
      finishPonteCapture(null);
      throw makeError("A conta escolhida na janela do Google é diferente da sua conta. Toque em conectar e escolha a sua conta.", "auth/user-mismatch");
    }
    finishPonteCapture(user);
    return {
      email: user.email || "",
      idToken: credential.idToken || null,
      accessToken: credential.accessToken || null,
      wasSignedIn,
      previousEmail
    };
  }).catch(async error => {
    if (ponteCapture) finishPonteCapture(state.auth?.currentUser || null);
    // Janela não abriu neste navegador (ex.: Edge barrando pop-up deste
    // site, mesmo com o clique direto — nos outros cadernos, de outro
    // endereço, abre): abre o Google NESTA MESMA TELA pelo domínio do
    // próprio Meu Caderno, cuja volta é confiável (a volta que se
    // perdia era a da casa comum, em outro domínio). Na volta, a
    // credencial fica em memória e a ponte aplica depois do PIN.
    const blocked = ["auth/popup-blocked", "auth/operation-not-supported-in-this-environment", "auth/web-storage-unsupported"];
    if (blocked.includes(error?.code)) {
      try { sessionStorage.setItem("meu-caderno-ponte-credencial-pendente", "1"); } catch (_) {}
      await signInWithRedirect(state.auth, provider);
      const going = makeError("Abrindo o Google nesta mesma tela.", "ponte/redirecting");
      throw going;
    }
    if (error?.friendly) throw error;
    throw friendlyError(error, "Não consegui confirmar a sua conta na janela do Google. Toque em conectar e tente de novo.");
  });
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
// Versão do PIN (pinVersion): sobe a cada troca, para um aparelho saber que
// o PIN que ele conhecia foi revogado/trocado em outro aparelho. Registro
// antigo, sem pinVersion válido, vale 0; a primeira gravação versionada
// dele vira 1.
function normalizePinVersion(value) {
  return Number.isInteger(value) && value > 0 ? value : 0;
}
function nextPinVersion(existingData) {
  return normalizePinVersion(existingData?.pinVersion) + 1;
}
function unlockPinRecordView(data) {
  if (!data || typeof data !== "object") return null;
  return { id:"unlock", ...data, pinVersion:normalizePinVersion(data.pinVersion) };
}
async function getUnlockPin() {
  if (!state.ready || !state.user) throw makeError("Entre com sua conta Google primeiro.");
  try {
    const { doc, getDoc } = await firestoreMod();
    const snap = await getDoc(doc(state.db, userCollection("security"), "unlock"));
    return snap.exists() ? unlockPinRecordView(snap.data()) : null;
  } catch (error) {
    throw friendlyError(error, "Não consegui conferir o PIN guardado na nuvem. Confira a internet e tente de novo.");
  }
}
// Tempo real do PIN: chama logo com o registro atual (ou null, se ainda não
// há PIN) e de novo a cada troca, sempre com pinVersion. Quem chama compara
// o pinVersion com o que conhecia para tratar revogação. Retorna a função
// para parar de escutar; para sozinho ao sair da conta, como watchSnapshot.
function watchUnlockPin(callback) {
  if (typeof callback !== "function") {
    throw makeError("Não consegui escutar o PIN da nuvem: falta a função que recebe os avisos de troca de PIN.", "pin/watch-invalid-callback");
  }
  if (!state.ready || !state.user) return () => {};
  const uid = state.user.uid;
  let stopped = false;
  let unsubscribe = null;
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
    unsubscribe = onSnapshot(doc(state.db, `users/${uid}/security`, "unlock"), snap => {
      if (stopped) return;
      if (state.user?.uid !== uid) { stop(); return; }
      try { callback(snap.exists() ? unlockPinRecordView(snap.data()) : null); }
      catch (error) { reportCloudError(error, "Algo deu errado ao receber o aviso de troca de PIN da nuvem."); }
    }, error => {
      if (state.user?.uid !== uid) { stop(); return; }
      if (!stopped) reportCloudError(error, "Parei de receber avisos de troca de PIN da nuvem. Confira a internet e tente de novo.");
    });
  }).catch(error => {
    if (!stopped) reportCloudError(error, "Não consegui escutar avisos de troca de PIN da nuvem. Confira a internet e tente de novo.");
  });
  return stop;
}
// Sem options.replace, recusa se já houver PIN (cadastro inicial). Com
// replace:true, substitui — só deve ser chamado após prova de identidade
// (Google) ou na troca de PIN dentro do aplicativo já desbloqueado.
// O pinVersion é calculado dentro da transação (existente + 1, inicial 1),
// então trocas simultâneas em dois aparelhos não repetem a mesma versão.
// Retorna o registro gravado (com pinVersion e updatedAtClient), objeto
// verdadeiro para quem só conferia o sucesso da gravação.
async function writeUnlockPinRecord(record, options = {}) {
  if (!state.ready || !state.user) throw makeError("Entre com sua conta Google para salvar o PIN na nuvem.");
  let saved = null;
  try {
    const { doc, runTransaction, serverTimestamp } = await firestoreMod();
    const ref = doc(state.db, userCollection("security"), "unlock");
    await runTransaction(state.db, async transaction => {
      const existing = await transaction.get(ref);
      if (existing.exists() && options?.replace !== true) {
        throw makeError("Já existe um PIN cadastrado para esta conta. Para trocar o PIN, confirme sua identidade com o Google primeiro.", "pin/already-exists");
      }
      saved = {
        ...record,
        pinVersion: nextPinVersion(existing.exists() ? existing.data() : null),
        updatedAtClient: Date.now()
      };
      transaction.set(ref, { ...saved, updatedAt:serverTimestamp() });
    });
  } catch (error) {
    throw friendlyError(error, "Não consegui salvar o PIN na nuvem. Confira a internet e tente de novo.");
  }
  return { ok:true, id:"unlock", ...saved };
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
// Retorna { valid, record }: valid é true (PIN certo), false (PIN errado
// ou fora do formato) ou null (ainda não há PIN na nuvem); record é o
// registro conferido, com pinVersion, para quem precisa saber qual versão
// do PIN foi testada (ex.: detectar PIN revogado). PIN fora do formato nem
// chega à nuvem, então record vem null nesse caso.
async function verifyUnlockPinDetailed(pin) {
  const pinText = String(pin ?? "");
  if (!PIN_PATTERN.test(pinText)) return { valid:false, record:null };
  if (!state.ready || !state.user) throw makeError("Este dispositivo ainda não está vinculado à sua conta Google. Use a opção Google para vinculá-lo primeiro.");
  const record = await getUnlockPin();
  if (!record) return { valid:null, record:null };
  if (typeof record.salt !== "string" || typeof record.verifier !== "string" ||
      !/^[0-9a-fA-F]+$/.test(record.salt) || record.salt.length % 2 !== 0 || !record.verifier) {
    const error = makeError("O PIN guardado na nuvem está incompleto. Confirme sua identidade com o Google e cadastre um PIN novo.", "pin/record-incomplete");
    error.record = record;
    throw error;
  }
  const salt = new Uint8Array((record.salt.match(/.{2}/g)||[]).map(value => parseInt(value,16)));
  const storedIterations = Number(record.iterations);
  const iterations = Number.isFinite(storedIterations) && storedIterations > 0
    ? Math.min(storedIterations, 2000000) : PIN_ITERATIONS;
  const candidate = await derivePinVerifier(pinText, salt, iterations);
  if (candidate.length !== record.verifier.length) return { valid:false, record };
  let difference = 0;
  for (let i = 0; i < candidate.length; i++) difference |= candidate.charCodeAt(i) ^ record.verifier.charCodeAt(i);
  return { valid:difference === 0, record };
}
// Retorna true (PIN certo), false (PIN errado ou fora do formato) ou
// null (ainda não há PIN na nuvem).
async function verifyUnlockPin(pin) {
  return (await verifyUnlockPinDetailed(pin)).valid;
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
// Google Drive do dono: permissão limitada (drive.file — o aplicativo só
// enxerga os arquivos que ele mesmo cria). O token fica SÓ em memória:
// ao recarregar a página ele some e pode ser preciso reconectar tocando
// num botão do Drive. Nunca é gravado em localStorage nem enviado a
// nenhum servidor além do próprio Google.
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
let driveToken = "";
let driveTokenExpiresAt = 0;
let driveTokenPromise = null;
function driveTokenValid() { return !!driveToken && Date.now() < driveTokenExpiresAt; }
function clearDriveToken() { driveToken = ""; driveTokenExpiresAt = 0; }
async function getDriveAccessToken(options = {}) {
  if (driveTokenValid() && !options.forceConsent) return driveToken;
  if (driveTokenPromise) return driveTokenPromise;
  if (!state.ready || !state.authMod) throw makeError("O Firebase ainda está iniciando. Aguarde alguns segundos e tente novamente.", "drive/not-ready");
  if (!state.user) throw makeError("Conecte o Google dentro do caderno primeiro para usar o seu Drive.", "drive/login");
  if (!navigator.onLine) throw makeError("Sem internet para falar com o Google Drive. Confira a conexão e tente de novo.", "drive/offline");
  const { GoogleAuthProvider, reauthenticateWithPopup } = state.authMod;
  const provider = new GoogleAuthProvider();
  provider.addScope(DRIVE_SCOPE);
  if (options.forceConsent) provider.setCustomParameters({ prompt:"consent" });
  driveTokenPromise = (async () => {
    let timer = null;
    try {
      const cred = await Promise.race([
        reauthenticateWithPopup(state.user, provider),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(makeError(
            "A janela do Google demorou demais e pode ter ficado em branco. Feche a janela do Google, permita popups e cookies deste site e toque de novo.",
            "drive/popup-timeout")), 90000);
        })
      ]);
      const token = cred?.credential?.accessToken;
      if (!token) throw makeError("O Google não liberou a permissão do Drive. Toque de novo e, na janela do Google, aceite (marque) a permissão do Google Drive antes de continuar.", "drive/no-token");
      driveToken = token;
      driveTokenExpiresAt = Date.now() + 55 * 60 * 1000; // token do Google dura ~1 hora
      return token;
    } catch (error) {
      if (!driveTokenValid()) clearDriveToken();
      if (error?.friendly) throw error;
      const messages = {
        "auth/popup-closed-by-user":"A janela do Google foi fechada antes de concluir. Toque de novo e aceite a permissão do Google Drive até o fim.",
        "auth/cancelled-popup-request":"A janela do Google foi interrompida. Toque de novo para conectar ao Drive.",
        "auth/popup-blocked":"O navegador bloqueou a janela do Google. Permita popups deste site e toque de novo.",
        "auth/network-request-failed":"Sem internet para falar com o Google agora. Confira a conexão e tente de novo.",
        "auth/user-mismatch":"A conta escolhida na janela do Google é diferente da conta conectada no caderno. Escolha a mesma conta para usar o Drive dela.",
        "auth/requires-recent-login":"Por segurança, confirme sua conta Google de novo para liberar o Drive."
      };
      throw makeError(messages[error?.code] || "Não consegui a permissão do Google Drive. Toque de novo e aceite a permissão do Drive na janela do Google.", error?.code || "drive/auth");
    } finally {
      clearTimeout(timer);
      driveTokenPromise = null;
    }
  })();
  return driveTokenPromise;
}

async function signOut() {
  clearDriveToken();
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
// Conferência de blocos sem baixar os payloads: o manifesto dizer que um
// bloco existe não prova que o documento dele continua na nuvem. A prova
// vem de consultas de agregação por id (documentId "in", no máximo 30 por
// consulta): contagem de documentos e, quando o tamanho esperado de cada
// bloco é conhecido, soma do byteLength gravado. Lote que bate inteiro
// está íntegro nessa conferência; lote que não bate é dividido ao meio até
// isolar exatamente quais blocos sumiram ou estão com o tamanho errado,
// sem baixar conteúdo nenhum. Limite honesto: se só o campo payload tiver
// sido apagado/corrompido e o byteLength continuar certo, esta conferência
// não vê — quem pega isso é a leitura (hash do bloco + SHA-256 do todo),
// que cai para uma cópia anterior e manda republicar/reparar.
const CHUNK_QUERY_BATCH = 30;
function chunkIdBatches(ids, size = CHUNK_QUERY_BATCH) {
  const batches = [];
  for (let index = 0; index < ids.length; index += size) batches.push(ids.slice(index, index + size));
  return batches;
}
// Tamanho esperado de cada bloco de um manifesto novo, pela posição dele.
// null se a lista de blocos estiver inconsistente (tamanho errado, id fora
// do padrão ou o mesmo id com dois tamanhos diferentes).
function manifestChunkLengths(manifest) {
  if (!manifest || !Array.isArray(manifest.chunks) || manifest.chunks.length !== manifest.total) return null;
  const lengths = new Map();
  for (let index = 0; index < manifest.chunks.length; index++) {
    const id = manifest.chunks[index];
    if (typeof id !== "string" || !/^c_[0-9a-f]{40}$/.test(id)) return null;
    const length = Math.min(SNAPSHOT_CHUNK_BYTES, manifest.byteLength - index * SNAPSHOT_CHUNK_BYTES);
    if (length < 0) return null;
    if (lengths.has(id) && lengths.get(id) !== length) return null;
    lengths.set(id, length);
  }
  return lengths;
}
// Isola os blocos ruins usando só a sonda probeBatch(lote) -> {count,
// totalBytes}. Com expectedLengths (Map id -> bytes), confere contagem e
// soma de tamanhos; sem ele, confere só a existência (contagem).
async function locateBadChunkIds(ids, expectedLengths, probeBatch) {
  const bad = [];
  async function inspect(batch) {
    if (!batch.length) return;
    const result = await probeBatch(batch);
    const countOk = result && result.count === batch.length;
    const bytesOk = !expectedLengths ||
      (result && result.totalBytes === batch.reduce((sum, id) => sum + (expectedLengths.get(id) || 0), 0));
    if (countOk && bytesOk) return;
    if (batch.length === 1) { bad.push(batch[0]); return; }
    const middle = Math.ceil(batch.length / 2);
    await inspect(batch.slice(0, middle));
    await inspect(batch.slice(middle));
  }
  for (const batch of chunkIdBatches(ids)) await inspect(batch);
  return bad;
}
function chunkBatchProbe(firestore, chunksRef, validateBytes) {
  const { query, where, documentId, getCountFromServer, getAggregateFromServer, count, sum, getDoc, getDocs, doc } = firestore;
  // Reserva: se a consulta de agregação responder erro (invalid-argument
  // ou qualquer outra falha dela), a conferência cai automaticamente
  // para a leitura direta dos documentos do lote, um a um, e a
  // sincronização segue sem travar. Existência e tamanho (byteLength)
  // continuam conferidos do mesmo jeito nos dois caminhos. Depois da
  // primeira falha, os lotes seguintes já vão direto pela reserva, sem
  // repetir a agregação que falhou. Se a leitura direta também falhar
  // (ex.: permissão negada), esse erro sobe — ele é o erro de verdade.
  let aggregateFailed = false;
  async function directProbe(batch) {
    let items;
    if (typeof getDoc === "function" && typeof doc === "function") {
      const snaps = await Promise.all(batch.map(id => getDoc(doc(chunksRef, id))));
      items = snaps.map((snap, index) => {
        const exists = typeof snap?.exists === "function" ? snap.exists() : !!snap?.exists;
        return exists ? { id:batch[index], data:typeof snap.data === "function" ? snap.data() : snap.data } : null;
      }).filter(Boolean);
    } else {
      const snap = await getDocs(query(chunksRef, where(documentId(), "in", batch)));
      const wanted = new Set(batch);
      items = (snap.docs || [])
        .filter(item => wanted.has(item.id))
        .map(item => ({ id:item.id, data:typeof item.data === "function" ? item.data() : item.data }));
    }
    let totalBytes = 0;
    let bytesKnown = true;
    for (const item of items) {
      const length = item.data?.byteLength;
      if (Number.isFinite(length)) totalBytes += length;
      else bytesKnown = false;
    }
    // byteLength ausente/errado: totalBytes null nunca bate com a soma
    // esperada, então o lote é dividido até isolar o bloco ruim.
    return { count:items.length, totalBytes:bytesKnown ? totalBytes : null };
  }
  return async batch => {
    if (!aggregateFailed) {
      try {
        const byIds = query(chunksRef, where(documentId(), "in", batch));
        if (validateBytes) {
          const data = (await getAggregateFromServer(byIds, { docs:count(), totalBytes:sum("byteLength") })).data();
          return { count:data.docs, totalBytes:data.totalBytes };
        }
        const data = (await getCountFromServer(byIds)).data();
        return { count:data.count, totalBytes:null };
      } catch (_) {
        aggregateFailed = true;
      }
    }
    return directProbe(batch);
  };
}
// Blocos da lista que sumiram da nuvem (ou, com expectedLengths, também os
// que estão com byteLength ausente/errado). Lista vazia = todos presentes.
async function findBadChunkIds(firestore, chunksRef, ids, expectedLengths = null) {
  const uniqueIds = [...new Set(ids)];
  if (!uniqueIds.length) return [];
  return locateBadChunkIds(uniqueIds, expectedLengths, chunkBatchProbe(firestore, chunksRef, !!expectedLengths));
}
// Primeira cópia que serve, na ordem dada: reader(manifesto) devolve
// {ok:true, ...} ou {ok:false, problem, missingChunks, code}. Erro de rede
// do reader sobe como exceção, não vira "cópia ruim".
async function firstUsableSnapshot(candidates, reader) {
  let lastFailure = null;
  for (const candidate of candidates) {
    const result = await reader(candidate);
    if (result?.ok) return { candidate, result, lastFailure };
    lastFailure = result;
  }
  return { candidate:null, result:null, lastFailure };
}
function missingChunkError(message, missingChunks) {
  const error = makeError(message, "sync/missing-chunk");
  error.missingChunks = Array.isArray(missingChunks) ? [...missingChunks] : [];
  return error;
}
async function saveSnapshot(snapshot, expectedGeneration = null) {
  if (!state.ready || !state.user) throw makeError("Entre com sua conta Google primeiro.");
  if (snapshot === undefined) throw makeError("Não há dados para sincronizar agora.", "sync/empty-snapshot");
  const firestore = await firestoreMod();
  const { collection, doc, getDoc, getDocs, setDoc, deleteDoc, serverTimestamp, runTransaction } = firestore;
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
  // Os candidatos a reaproveitar saem dos manifestos (atual + cópias
  // guardadas): são 2 documentos pequenos, sem baixar todos os blocos
  // inteiros só para saber o que mudou — e a existência de cada candidato
  // reaproveitado é conferida de verdade logo abaixo, também sem baixar
  // payload. Bloco enviado numa tentativa que falhou não está em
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
  // Bloco que o manifesto referencia pode ter sumido da nuvem (apagado por
  // fora, limpeza errada de outro aparelho...). Reaproveitar no escuro
  // publicaria uma geração apontando para um bloco que não existe. Então os
  // blocos reaproveitados são conferidos de verdade, sem baixar payload:
  // contagem + soma de byteLength por id, em lotes (findBadChunkIds). Os que
  // sumiram ou estão com tamanho errado entram na fila de envio de novo —
  // como o id é o resumo do conteúdo, reenviar por cima conserta o bloco
  // para todas as gerações que o referenciam. Bloco que só uma cópia
  // anterior referencia e esta sincronização não usa não é reenviado: o
  // conteúdo dele não está neste aparelho para recriar; quem detecta isso é
  // a leitura/restauração daquela cópia.
  const reusedIds = [...new Set(chunkIds)].filter(id => existingIds.has(id));
  const expectedLengths = new Map();
  chunkIds.forEach((id, index) => { if (!expectedLengths.has(id)) expectedLengths.set(id, parts[index].length); });
  let repairedChunkIds = [];
  try {
    repairedChunkIds = await findBadChunkIds(firestore, chunksRef, reusedIds, expectedLengths);
  } catch (error) {
    throw friendlyError(error, "Não consegui conferir se todos os blocos já enviados continuam íntegros na nuvem. Confira a internet e tente sincronizar de novo; seus dados locais não foram alterados.");
  }
  for (const id of repairedChunkIds) {
    if (!queued.has(id)) {
      queued.add(id);
      missing.push({ id, part:parts[chunkIds.indexOf(id)] });
    }
  }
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
    uploadedChunks: missing.length,
    reusedChunks: chunkIds.filter(id => !queued.has(id)).length,
    // Blocos referenciados que tinham sumido/estavam errados na nuvem e
    // foram reenviados nesta sincronização (reparo).
    repairedChunks: repairedChunkIds.length,
    repairedChunkIds: [...repairedChunkIds]
  };
}
// Tenta ler uma cópia (manifesto) inteira e conferir a integridade dela.
// Devolve {ok:true, snapshot, checksum, missingChunks:[]} ou
// {ok:false, problem, code, missingChunks} — missingChunks traz os ids dos
// blocos que faltam ou estão corrompidos (no formato antigo, "indice-N").
// Erro de rede/permissão sobe como exceção amigável, nunca vira "cópia
// ruim": sem internet não dá para dizer que bloco sumiu.
async function tryReadManifest(rawMeta, firestore, chunksRef) {
  const { doc, getDoc, getDocs, query, where } = firestore;
  const meta = sanitizeManifest(rawMeta);
  if (!meta) {
    return { ok:false, code:"sync/integrity-check-failed", missingChunks:[],
      problem:"O índice da sincronização está inválido. Seus dados locais não foram alterados." };
  }
  let parts = null;
  const missingChunks = [];
  if (Array.isArray(meta.chunks)) {
    // Formato novo: blocos endereçados pelo conteúdo, na ordem do manifesto.
    if (!manifestChunkLengths(meta)) {
      return { ok:false, code:"sync/integrity-check-failed", missingChunks:[],
        problem:"O índice da sincronização está inválido. Seus dados locais não foram alterados." };
    }
    try {
      const fetched = new Map();
      await Promise.all([...new Set(meta.chunks)].map(async id => {
        const snap = await getDoc(doc(chunksRef, id));
        fetched.set(id, snap.exists() ? snap.data().payload : null);
      }));
      parts = meta.chunks.map(id => fetched.get(id));
      for (const id of new Set(meta.chunks)) {
        if (typeof fetched.get(id) !== "string") missingChunks.push(id);
      }
    } catch (error) {
      throw friendlyError(error, "Não consegui baixar a cópia da nuvem. Confira a internet e tente de novo; seus dados locais não foram alterados.");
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
      parts.forEach((part, index) => { if (typeof part !== "string") missingChunks.push(`indice-${index}`); });
    } catch (error) {
      throw friendlyError(error, "Não consegui baixar a cópia da nuvem. Confira a internet e tente de novo; seus dados locais não foram alterados.");
    }
  }
  if (missingChunks.length) {
    return { ok:false, code:"sync/missing-chunk", missingChunks,
      problem:`Falta(m) ${missingChunks.length} bloco(s) desta cópia na nuvem. Seus dados locais não foram alterados.` };
  }
  const partLabel = index => Array.isArray(meta.chunks) ? meta.chunks[index] : `indice-${index}`;
  const decoded = [];
  for (let index = 0; index < parts.length; index++) {
    try { decoded.push(base64ToBytes(parts[index])); }
    catch (_) {
      const badId = partLabel(index);
      return { ok:false, code:"sync/missing-chunk", missingChunks:[badId],
        problem:"Um bloco desta cópia na nuvem está corrompido. Seus dados locais não foram alterados." };
    }
  }
  const size = decoded.reduce((sum, part) => sum + part.length, 0);
  if (size !== meta.byteLength || size > SNAPSHOT_MAX_BYTES) {
    // Tamanho total errado: no formato novo, o hash de cada bloco diz
    // exatamente quais blocos não são o conteúdo que o id promete.
    const corruptChunks = await corruptChunkIds(meta, decoded);
    return { ok:false, missingChunks:corruptChunks,
      code:corruptChunks.length ? "sync/missing-chunk" : "sync/integrity-check-failed",
      problem:"A cópia na nuvem falhou na verificação de integridade. Seus dados locais não foram alterados." };
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  decoded.forEach(part => { bytes.set(part, offset); offset += part.length; });
  const checksum = await sha256Hex(bytes);
  if (meta.checksum && checksum !== meta.checksum) {
    const corruptChunks = await corruptChunkIds(meta, decoded);
    return { ok:false, missingChunks:corruptChunks,
      code:corruptChunks.length ? "sync/missing-chunk" : "sync/integrity-check-failed",
      problem:"A cópia na nuvem não passou na verificação SHA-256. Seus dados locais não foram alterados." };
  }
  if (!meta.checksum) {
    // Sem SHA-256 do todo no manifesto, o hash de cada bloco é a prova.
    const corruptChunks = await corruptChunkIds(meta, decoded);
    if (corruptChunks.length) {
      return { ok:false, code:"sync/missing-chunk", missingChunks:corruptChunks,
        problem:"Um ou mais blocos desta cópia na nuvem estão corrompidos. Seus dados locais não foram alterados." };
    }
  }
  try {
    return { ok:true, snapshot:JSON.parse(new TextDecoder().decode(bytes)), checksum, missingChunks:[] };
  } catch (_) {
    return { ok:false, code:"sync/integrity-check-failed", missingChunks:[],
      problem:"A cópia na nuvem falhou na verificação de integridade. Seus dados locais não foram alterados." };
  }
}
// Ids dos blocos cujo conteúdo não bate com o próprio id (formato novo).
// Formato antigo não tem id pelo conteúdo: devolve lista vazia.
async function corruptChunkIds(meta, decoded) {
  if (!Array.isArray(meta.chunks)) return [];
  const corrupt = [];
  const checked = new Set();
  for (let index = 0; index < meta.chunks.length; index++) {
    const id = meta.chunks[index];
    if (checked.has(id)) continue;
    checked.add(id);
    if ("c_" + (await sha256Hex(decoded[index])).slice(0, 40) !== id) corrupt.push(id);
  }
  return corrupt;
}
async function readSnapshot() {
  if (!state.ready || !state.user) throw makeError("Entre com sua conta Google primeiro.");
  const firestore = await firestoreMod();
  const { collection, doc, getDoc } = firestore;
  const manifestRef = doc(state.db, userCollection("syncMeta"), "current");
  const versionsRef = doc(state.db, userCollection("syncMeta"), "versions");
  const chunksRef = collection(state.db, userCollection("syncChunks"));
  // A geração atual pode mudar enquanto um leitor ainda a carrega (outro
  // aparelho sincronizou no meio). Nesse caso, relê o manifesto e tenta uma
  // vez com a geração mais recente, antes de cair para cópia anterior.
  for (let attempt = 0; attempt < 2; attempt++) {
    let manifest;
    try {
      manifest = await getDoc(manifestRef);
    } catch (error) {
      throw friendlyError(error, "Não consegui ler a cópia da nuvem. Confira a internet e tente de novo; seus dados locais não foram alterados.");
    }
    if (!manifest.exists()) return null;
    const meta = manifest.data();
    const current = await tryReadManifest(meta, firestore, chunksRef);
    if (current.ok) {
      return { generation:meta.generation, snapshot:current.snapshot,
        updatedAt:meta.updatedAt || null, checksum:current.checksum,
        recoveredFromGeneration:null, missingChunks:[] };
    }
    let latest = null;
    try { latest = await getDoc(manifestRef); } catch (_) {}
    if (attempt === 0 && latest?.exists() && latest.data().generation !== meta.generation) continue;
    // A cópia atual faltou bloco ou falhou na integridade: tenta as cópias
    // anteriores guardadas, da mais nova para a mais velha, em vez de
    // desistir e deixar a sincronização sem saída.
    let versionsData = null;
    try {
      const versions = await getDoc(versionsRef);
      versionsData = versions.exists() ? versions.data() : null;
    } catch (error) {
      throw friendlyError(error, "A cópia atual da nuvem está incompleta e não consegui ler as cópias anteriores guardadas. Confira a internet e tente de novo; seus dados locais não foram alterados.");
    }
    const candidates = [];
    const seen = new Set([meta.generation]);
    for (const raw of (Array.isArray(versionsData?.list) ? versionsData.list : [])) {
      const candidate = sanitizeManifest(raw);
      if (candidate && !seen.has(candidate.generation)) {
        seen.add(candidate.generation);
        candidates.push(candidate);
      }
    }
    const { candidate, result } = await firstUsableSnapshot(
      candidates, item => tryReadManifest(item, firestore, chunksRef));
    if (candidate && result) {
      // generation continua sendo a atual (a esperada pela sincronização):
      // assim ela republica estes dados recuperados por cima da geração
      // quebrada, reparando a nuvem, sem conflito de geração. Já checksum
      // e updatedAt são os dos dados recuperados, não os da cópia quebrada,
      // para ninguém tratar dado velho como se fosse novo.
      return { generation:meta.generation, snapshot:result.snapshot,
        updatedAt:candidate.updatedAt || null, checksum:result.checksum,
        recovered:true, recoveredFromGeneration:candidate.generation,
        currentUpdatedAt:meta.updatedAt || null,
        missingChunks:current.missingChunks };
    }
    if (current.missingChunks.length) {
      throw missingChunkError(
        `Falta(m) ${current.missingChunks.length} bloco(s) da cópia atual na nuvem e nenhuma cópia anterior guardada serviu para recuperar. Seus dados locais não foram alterados; sincronize de um aparelho que tenha suas notas para reparar a cópia da nuvem.`,
        current.missingChunks);
    }
    throw makeError(
      "A cópia atual da nuvem falhou na verificação de integridade e nenhuma cópia anterior guardada serviu para recuperar. Seus dados locais não foram alterados; sincronize de um aparelho que tenha suas notas para reparar a cópia da nuvem.",
      "sync/integrity-check-failed");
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
// Confere, antes de republicar, se todos os blocos de uma cópia ainda
// existem na nuvem. Formato novo: contagem/soma por id, sem baixar payload
// (com byteLength conferido nas cópias schema 3, que é o formato com lista
// de blocos). Formato antigo não tem lista de ids: a conferência lê a cópia
// inteira e valida integridade, como readSnapshot faz. Bloco faltando ou
// corrompido vira erro claro e nada é publicado.
async function checkManifestChunks(manifest, firestore, chunksRef) {
  if (Array.isArray(manifest.chunks)) {
    const lengths = manifestChunkLengths(manifest);
    if (!lengths) {
      throw makeError("Não restaurei essa cópia porque o índice dela está inválido. A cópia atual da nuvem e seus dados locais não foram alterados.", "sync/version-invalid");
    }
    let badChunkIds;
    try {
      badChunkIds = await findBadChunkIds(
        firestore, chunksRef, manifest.chunks, manifest.schema >= 3 ? lengths : null);
    } catch (error) {
      throw friendlyError(error, "Não consegui conferir se todos os blocos dessa cópia ainda estão na nuvem, então não restaurei nada. Confira a internet e tente de novo; a cópia atual e seus dados locais não foram alterados.");
    }
    if (badChunkIds.length) {
      throw missingChunkError(
        `Não restaurei essa cópia porque falta(m) ${badChunkIds.length} bloco(s) dela na nuvem. A cópia atual da nuvem e seus dados locais não foram alterados; escolha outra cópia guardada ou sincronize de um aparelho que tenha suas notas.`,
        badChunkIds);
    }
    return;
  }
  const result = await tryReadManifest(manifest, firestore, chunksRef);
  if (!result.ok) {
    if (result.missingChunks.length) {
      throw missingChunkError(
        `Não restaurei essa cópia porque falta(m) ${result.missingChunks.length} bloco(s) dela na nuvem. A cópia atual da nuvem e seus dados locais não foram alterados; escolha outra cópia guardada ou sincronize de um aparelho que tenha suas notas.`,
        result.missingChunks);
    }
    throw makeError(`Não restaurei essa cópia. ${result.problem}`, result.code);
  }
}
function manifestSignature(manifest) {
  return JSON.stringify([manifest.generation, manifest.total, manifest.byteLength,
    manifest.checksum, manifest.schema, manifest.chunks || null]);
}
async function restoreCloudVersion(generation) {
  if (!state.ready || !state.user) throw makeError("Entre com sua conta Google primeiro.");
  if (typeof generation !== "string" || !generation) {
    throw makeError("Não consegui identificar qual cópia da nuvem restaurar.", "sync/version-invalid");
  }
  const firestore = await firestoreMod();
  const { collection, doc, getDoc, runTransaction, serverTimestamp } = firestore;
  const manifestRef = doc(state.db, userCollection("syncMeta"), "current");
  const versionsRef = doc(state.db, userCollection("syncMeta"), "versions");
  const chunksRef = collection(state.db, userCollection("syncChunks"));
  let initialCurrentGeneration;
  let target;
  try {
    const [current, versions] = await Promise.all([getDoc(manifestRef), getDoc(versionsRef)]);
    const currentData = current.exists() ? current.data() : null;
    initialCurrentGeneration = currentData ? currentData.generation : null;
    if (initialCurrentGeneration === generation) {
      target = sanitizeManifest(currentData);
      if (!target) throw makeError("A cópia atual da nuvem está inválida e não pode ser restaurada.", "sync/version-invalid");
    } else {
      target = (versions.exists() && Array.isArray(versions.data().list) ? versions.data().list : [])
        .map(sanitizeManifest).find(manifest => manifest && manifest.generation === generation) || null;
      if (!target) {
        throw makeError("Não encontrei essa cópia guardada na nuvem. Ela pode já ter saído da rede de segurança; atualize a lista e tente de novo.", "sync/version-not-found");
      }
    }
  } catch (error) {
    throw friendlyError(error, "Não consegui conferir a cópia atual da nuvem para restaurar. Confira a internet e tente de novo; seus dados locais não foram alterados.");
  }
  // Nunca publicar cópia com bloco faltante: confere antes da transação
  // (a conferência por agregação não cabe dentro dela) e, dentro da
  // transação, exige que a cópia continue exatamente a que foi conferida.
  await checkManifestChunks(target, firestore, chunksRef);
  const checkedSignature = manifestSignature(target);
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
        if (!restored || manifestSignature(restored) !== checkedSignature) {
          throw makeError("A cópia atual da nuvem mudou durante a restauração. Atualize a lista de cópias e tente restaurar de novo.", "sync/generation-conflict");
        }
        return;
      }
      const freshTarget = (Array.isArray(versionsData?.list) ? versionsData.list : [])
        .map(sanitizeManifest).find(manifest => manifest && manifest.generation === generation);
      if (!freshTarget) {
        throw makeError("Não encontrei essa cópia guardada na nuvem. Ela pode já ter saído da rede de segurança; atualize a lista e tente de novo.", "sync/version-not-found");
      }
      if (manifestSignature(freshTarget) !== checkedSignature) {
        throw makeError("Essa cópia guardada mudou durante a restauração. Atualize a lista de cópias e tente restaurar de novo.", "sync/generation-conflict");
      }
      const now = Date.now();
      restored = { ...freshTarget, updatedAtClient: now, restoredAtClient: now };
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

window.MeuCadernoCloud = { initialize, signInGoogle, signInGoogleForUnlock, reauthenticateGoogle, getGoogleCredentialForPonte, prepareGoogleSignIn, prepareGoogleForPonte: prepareGoogleSignIn, takePonteRedirectCredential, signOut, saveDocument, readCollection, getUnlockPin, setUnlockPin, setUnlockPinVerifier, verifyUnlockPin, verifyUnlockPinDetailed, watchUnlockPin, registerDevice, listDevices, setDeviceBio, saveSnapshot, readSnapshot, listCloudVersions, restoreCloudVersion, watchSnapshot, uploadAttachment, getDriveAccessToken, clearDriveToken, driveTokenValid, get state(){return {...state};} };
initialize().then(result => window.dispatchEvent(new CustomEvent("meu-caderno-cloud-ready",{detail:result})));
