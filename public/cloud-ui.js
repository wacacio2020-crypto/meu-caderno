(() => {
 const panel = document.getElementById("cloudPanel");
 const status = document.getElementById("cloudStatus");
 const open = () => { panel.style.display="grid"; };
 const close = () => { panel.style.display="none"; };
 document.getElementById("cloudAccount")?.addEventListener("click", open);
 ["closeCloud","closeCloud2"].forEach(id => document.getElementById(id)?.addEventListener("click",close));
 panel?.addEventListener("click", e => { if(e.target===panel) close(); });
 document.getElementById("cloudHelp")?.addEventListener("click", () => {
   alert("O Meu Caderno mantém os dados neste dispositivo e pode sincronizá-los com a nuvem após entrar com Google. A sincronização combina registros, evita envios quando os dados não mudaram e verifica se outro dispositivo atualizou a nuvem antes de publicar uma nova versão. Se houver conflito simultâneo, a gravação é interrompida para evitar sobrescrita silenciosa. A sincronização depende das permissões atuais do Firestore; nenhuma regra será alterada automaticamente.");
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
     const state = item.status === "success" ? "SUCESSO" : "FALHA";
     const generation = item.generation ? "\nVersão: " + item.generation : "";
     return when + " — " + state + "\n" + item.message + generation;
   });
   alert("HISTÓRICO DE SINCRONIZAÇÃO (neste dispositivo)\n\n" + lines.join("\n\n"));
 });
 const googleButton = document.getElementById("googleSignIn");
 const googleSignOut = document.getElementById("googleSignOut");
 const cloudAvatar = document.getElementById("cloudAvatar");
 const cloudUserName = document.getElementById("cloudUserName");
 const cloudUserEmail = document.getElementById("cloudUserEmail");
 function renderGoogleAccount(user){
   const connected=!!user;
   if(cloudAvatar){
     if(user?.photoURL){cloudAvatar.src=user.photoURL;cloudAvatar.style.display="block";}
     else {cloudAvatar.removeAttribute("src");cloudAvatar.style.display="none";}
   }
   if(cloudUserName) cloudUserName.textContent=user?.displayName || (user ? "Conta Google conectada" : "Nenhuma conta conectada");
   if(cloudUserEmail) cloudUserEmail.textContent=user?.email || (user ? "E-mail não fornecido pelo Google" : "Entre com Google para identificar sua conta.");
   if(googleButton){googleButton.textContent=connected?"Conta conectada":"Entrar com Google";googleButton.disabled=connected;}
   if(googleSignOut) googleSignOut.style.display=connected?"inline-block":"none";
 }
 googleSignOut?.addEventListener("click",async()=>{
   const cloud=window.MeuCadernoCloud;
   if(!cloud?.state?.user)return;
   if(!confirm("Deseja desconectar esta conta Google deste dispositivo? Os dados locais não serão apagados."))return;
   googleSignOut.disabled=true;
   try{await cloud.signOut();}
   catch(error){alert("Não foi possível desconectar: "+(error.message||error));}
   finally{googleSignOut.disabled=false;}
 });
 googleButton?.addEventListener("click", async () => {
   const cloud = window.MeuCadernoCloud;
   if (!cloud?.state?.ready) {
     alert("O Firebase ainda não está configurado. Consulte as instruções desta etapa.");
     return;
   }
   googleButton.disabled = true;
   try { await cloud.signInGoogle(); }
   catch (error) { alert("Não foi possível entrar com Google: " + (error.message || error)); }
   finally { googleButton.disabled = false; }
 });
 function showLocal(){ if(status) status.textContent="● Verificando conexão Firebase… Seus dados locais permanecem neste navegador."; }
 window.addEventListener("meu-caderno-cloud-ready", e => {
   if(e.detail?.ready) status.textContent="● Firebase configurado — aguardando autenticação Google. A sincronização automática dos dados do app ainda não foi habilitada.";
   else showLocal();
 });
 window.addEventListener("meu-caderno-auth", e => {
   const u=e.detail?.user;
   renderGoogleAccount(u);
   if(status) status.textContent=u ? "● Conta Google autenticada neste dispositivo." : "● Firebase pronto — nenhuma conta conectada.";
 });
 window.addEventListener("meu-caderno-cloud-error", showLocal);
 renderGoogleAccount(window.MeuCadernoCloud?.state?.user || null);
 showLocal();
})();
