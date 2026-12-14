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
     const generation = item.generation ? "\\nVersão: " + item.generation : "";
     return when + " — " + state + "\\n" + item.message + generation;
   });
   alert("HISTÓRICO DE SINCRONIZAÇÃO (neste dispositivo)\\n\\n" + lines.join("\\n\\n"));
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
