(() => {
 const panel = document.getElementById("cloudPanel");
 const status = document.getElementById("cloudStatus");
 const open = () => { panel.style.display="grid"; };
 const close = () => { panel.style.display="none"; };
 document.getElementById("cloudAccount")?.addEventListener("click", open);
 ["closeCloud","closeCloud2"].forEach(id => document.getElementById(id)?.addEventListener("click",close));
 panel?.addEventListener("click", e => { if(e.target===panel) close(); });
 document.getElementById("cloudHelp")?.addEventListener("click", () => {
   alert("O projeto Firebase do Meu Caderno já está configurado e o login Google está habilitado. A sincronização automática das notas ainda não foi ativada: primeiro vamos revisar as regras do Firestore e implementar a migração segura dos dados locais. O Storage também permanece pendente. Nenhuma regra será alterada automaticamente.");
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
 const googleButton = document.getElementById("googleSignIn");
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
   if(status) status.textContent=u ? `● Conectado como ${u.email || u.displayName || "usuário Google"}.` : "● Firebase pronto — nenhuma conta conectada.";
   if(googleButton) googleButton.textContent = u ? "Conta conectada" : "Entrar com Google";
 });
 window.addEventListener("meu-caderno-cloud-error", showLocal);
 showLocal();
})();
