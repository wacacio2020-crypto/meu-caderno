(() => {
 const panel = document.getElementById("cloudPanel");
 const status = document.getElementById("cloudStatus");
 const connectionState = document.getElementById("cloudConnectionState");
 const open = () => { panel.style.display="grid"; };
 const close = () => { panel.style.display="none"; };
 document.getElementById("cloudAccount")?.addEventListener("click", open);
 ["closeCloud","closeCloud2"].forEach(id => document.getElementById(id)?.addEventListener("click",close));
 panel?.addEventListener("click", e => { if(e.target===panel) close(); });
 document.getElementById("cloudHelp")?.addEventListener("click", () => {
   alert("O Meu Caderno mantém as notas neste dispositivo mesmo quando a conta Google é desconectada. Ao entrar com Google, a sincronização usa a conta autenticada. A desconexão encerra apenas a sessão neste dispositivo; não apaga notas locais nem dados armazenados na nuvem. As regras do Firestore não são alteradas por esta ação.");
 });
 function friendlyError(error){
   const code=error?.code||"";
   const map={
     "auth/popup-closed-by-user":"A janela do Google foi fechada antes de concluir. Toque de novo para tentar.",
     "auth/cancelled-popup-request":"A janela do Google foi fechada antes de concluir. Toque de novo para tentar.",
     "auth/unauthorized-domain":"Este endereço ainda não está autorizado no Firebase. Em Authentication → Configurações → Domínios autorizados, adicione meu-caderno-app-fb5f2.web.app.",
     "auth/operation-not-allowed":"O login com Google ainda não está ativado no Firebase. Em Authentication → Método de login, ative o Google.",
     "auth/network-request-failed":"Sem conexão com a internet. Verifique a rede e tente de novo.",
     "auth/popup-blocked":"O navegador bloqueou a janelinha do Google. Permita popups deste site e toque de novo.",
     "auth/no-user-after-popup":"O Google não confirmou a conta. Permita popups e cookies deste site e toque de novo.",
     "auth/redirect-no-user":"O Google não confirmou a conta ao voltar para o Meu Caderno. Permita popups e cookies deste site e toque de novo.",
     "permission-denied":"O Firestore recusou o acesso. Confira se as regras do Firestore foram publicadas no console do Firebase.",
     "unavailable":"A nuvem está indisponível agora. Tente de novo em alguns minutos."
   };
   return map[code] || error?.message || String(error);
 }
 const syncButton = document.getElementById("syncNow");
 syncButton?.addEventListener("click", async () => {
   const sync = window.MeuCadernoSyncBridge;
   if (!window.MeuCadernoCloud?.state?.user || !sync) {
     alert("Entre com sua conta Google antes de sincronizar.");
     return;
   }
   syncButton.disabled = true;
   syncButton.textContent = "Sincronizando…";
   try { await sync.syncNow(); }
   catch (error) { alert("Não foi possível sincronizar: " + friendlyError(error)); }
   finally { syncButton.disabled = false; syncButton.textContent = "Sincronizar agora"; }
 });
 const historyButton = document.getElementById("syncHistory");
 historyButton?.addEventListener("click", () => {
   const rows = window.MeuCadernoSyncBridge?.getHistory?.() || [];
   if (!rows.length) {
     alert("Ainda não há operações registradas neste dispositivo.");
     return;
   }
   const lines = rows.slice(0, 20).map(item => {
     const when = new Date(item.at).toLocaleString("pt-BR");
     const result = item.status === "success" ? "SUCESSO" : "FALHA";
     const generation = item.generation ? "\nVersão: " + item.generation : "";
     return when + " — " + result + "\n" + item.message + generation;
   });
   alert("HISTÓRICO DE SINCRONIZAÇÃO (neste dispositivo)\n\n" + lines.join("\n\n"));
 });
 const googleButton = document.getElementById("googleSignIn");
 const googleSignOut = document.getElementById("googleSignOut");
 const cloudAvatar = document.getElementById("cloudAvatar");
 const cloudUserName = document.getElementById("cloudUserName");
 const cloudUserEmail = document.getElementById("cloudUserEmail");
 function renderGoogleAccount(user, checking=false){
   const connected=!!user;
   if(cloudAvatar){
     if(user?.photoURL){cloudAvatar.src=user.photoURL;cloudAvatar.style.display="block";}
     else {cloudAvatar.removeAttribute("src");cloudAvatar.style.display="none";}
   }
   if(cloudUserName) cloudUserName.textContent=user?.displayName || (connected ? "Conta Google conectada" : "Nenhuma conta conectada");
   if(cloudUserEmail) cloudUserEmail.textContent=user?.email || (connected ? "E-mail não fornecido pelo Google" : "Entre com Google para identificar sua conta.");
   if(connectionState){
     connectionState.textContent=checking ? "● Verificando conexão da conta Google…" : connected ? "● Conta Google conectada" : "● Conta Google desconectada — modo local";
     connectionState.style.color=connected ? "#16834a" : "var(--muted)";
   }
   if(googleButton){googleButton.textContent=connected?"Conta conectada":"Conectar Google para sincronizar";googleButton.disabled=connected;}
   if(googleSignOut){googleSignOut.style.display=connected?"inline-block":"none";googleSignOut.disabled=false;}
   const sideAvatar=document.getElementById("sideAvatar");
   const sideName=document.getElementById("sideUserName");
   const sideEmail=document.getElementById("sideUserEmail");
   const sideSync=document.getElementById("sideSyncState");
   if(sideAvatar){
     if(user?.photoURL){sideAvatar.src=user.photoURL;sideAvatar.style.display="block";}
     else {sideAvatar.removeAttribute("src");sideAvatar.style.display="none";}
   }
   if(sideName) sideName.textContent=user?.displayName || (connected ? "Conta Google conectada" : "Meu espaço pessoal");
   if(sideEmail) sideEmail.textContent=user?.email || (connected ? "" : "Google não conectado");
   if(sideSync && !connected) sideSync.textContent="● Modo local — toque para conectar";
 }
 googleSignOut?.addEventListener("click",async()=>{
   const cloud=window.MeuCadernoCloud;
   if(!cloud?.state?.user)return;
   if(!confirm("Deseja desconectar esta conta Google deste dispositivo? Suas notas locais permanecerão neste navegador."))return;
   googleSignOut.disabled=true;
   try{await cloud.signOut();}
   catch(error){alert("Não foi possível desconectar: "+(error.message||error));googleSignOut.disabled=false;}
 });
 googleButton?.addEventListener("click", async () => {
   const cloud = window.MeuCadernoCloud;
   if (!cloud?.state?.ready) {
     const message = "A conexão com o Google ainda está iniciando. Aguarde alguns segundos e toque de novo.";
     if(status) status.textContent = "● " + message;
     alert(message);
     return;
   }
   googleButton.disabled = true;
   googleButton.textContent = "Conectando…";
   if(connectionState){ connectionState.textContent = "● Conectando com o Google… escolha sua conta na janelinha."; connectionState.style.color = "var(--muted)"; }
   if(status) status.textContent = "● Conectando…";
   // Se a janelinha não responder, avisa em vez de ficar mudo para sempre.
   const watchdog = setTimeout(() => {
     if (!window.MeuCadernoCloud?.state?.user && status) {
       status.textContent = "● Ainda aguardando o Google confirmar. Se a janelinha fechou e nada mudou, permita popups e cookies deste site e toque de novo.";
     }
   }, 60000);
   try {
     const result = await cloud.signInGoogle();
     const user = result?.user || cloud.state.user || null;
     if (!user) throw new Error("O Google não confirmou a conta. Tente de novo.");
     renderGoogleAccount({ uid:user.uid, displayName:user.displayName, email:user.email, photoURL:user.photoURL });
     if(status) status.textContent = "● Conta Google conectada. Sincronizando suas notas…";
   } catch (error) {
     const message = friendlyError(error);
     renderGoogleAccount(cloud.state.user || null);
     if(connectionState){ connectionState.textContent = "● Não conectou: " + message; connectionState.style.color = "#b45309"; }
     if(status) status.textContent = "● Não foi possível conectar: " + message;
     alert("Não foi possível entrar com Google: " + message);
   } finally {
     clearTimeout(watchdog);
     if (!window.MeuCadernoCloud?.state?.user) {
       googleButton.disabled = false;
       googleButton.textContent = "Conectar Google para sincronizar";
     }
   }
 });
 function showLocal(){ 
   renderGoogleAccount(null,true);
   if(status) status.textContent="Seus dados locais permanecem neste navegador.";
 }
 window.addEventListener("meu-caderno-cloud-ready", e => {
   if(e.detail?.ready){
     renderGoogleAccount(window.MeuCadernoCloud?.state?.user || null);
     if(status) status.textContent="Firebase pronto. A sessão Google será identificada automaticamente.";
   } else showLocal();
 });
 const sideSyncEl=document.getElementById("sideSyncState");
 if(status && sideSyncEl){
   new MutationObserver(()=>{ if(window.MeuCadernoCloud?.state?.user) sideSyncEl.textContent=status.textContent; })
     .observe(status,{childList:true,characterData:true,subtree:true});
 }
 document.getElementById("sideProfile")?.addEventListener("click", open);
 window.addEventListener("meu-caderno-auth", e => {
   const u=e.detail?.user;
   renderGoogleAccount(u);
   if(status) status.textContent=u ? "Sessão Google ativa neste dispositivo. Suas notas locais continuam disponíveis." : "Sessão encerrada. Suas notas locais permanecem neste navegador.";
 });
 window.addEventListener("meu-caderno-auth-error", e => {
   const message=e.detail?.message || "Não foi possível concluir a autenticação Google.";
   if(connectionState){
     connectionState.textContent="● Falha ao confirmar a conta Google";
     connectionState.style.color="#b45309";
   }
   if(status) status.textContent=friendlyError({message, code:e.detail?.code});
 });
 window.addEventListener("meu-caderno-cloud-error", showLocal);
 renderGoogleAccount(window.MeuCadernoCloud?.state?.user || null, !window.MeuCadernoCloud?.state?.ready);
 if(window.MeuCadernoCloud?.state?.ready) {
   if(status) status.textContent=window.MeuCadernoCloud.state.user ? "Sessão Google ativa neste dispositivo." : "Firebase pronto. Nenhuma conta conectada.";
 } else showLocal();
})();