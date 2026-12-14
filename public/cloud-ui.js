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
   catch (error) { alert("Não foi possível sincronizar: " + (error.message || error)); }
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
     alert("O Firebase ainda não está configurado. Consulte as instruções desta etapa.");
     return;
   }
   googleButton.disabled = true;
   try { await cloud.signInGoogle(); }
   catch (error) {
     alert("Não foi possível entrar com Google: " + (error.message || error));
     renderGoogleAccount(cloud.state.user || null);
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
   if(status) status.textContent=message;
 });
 window.addEventListener("meu-caderno-cloud-error", showLocal);
 renderGoogleAccount(window.MeuCadernoCloud?.state?.user || null, !window.MeuCadernoCloud?.state?.ready);
 if(window.MeuCadernoCloud?.state?.ready) {
   if(status) status.textContent=window.MeuCadernoCloud.state.user ? "Sessão Google ativa neste dispositivo." : "Firebase pronto. Nenhuma conta conectada.";
 } else showLocal();
})();