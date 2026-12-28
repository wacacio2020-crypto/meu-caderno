(() => {
 const panel = document.getElementById("cloudPanel");
 const status = document.getElementById("cloudStatus");
 const connectionState = document.getElementById("cloudConnectionState");
 const open = () => {
   panel.style.display="grid";
   // Aquece o resolvedor da janela do Google principal ao abrir o
   // painel, igual a ponte faz ao abrir o dela: sem isso a espera do
   // iframe vence o gesto do clique e volta auth/popup-blocked.
   try { window.MeuCadernoCloud?.prepareGoogleSignIn?.(); } catch (_) {}
 };
 const close = () => { panel.style.display="none"; };
 document.getElementById("cloudAccount")?.addEventListener("click", open);
 ["closeCloud","closeCloud2"].forEach(id => document.getElementById(id)?.addEventListener("click",close));
 panel?.addEventListener("click", e => { if(e.target===panel) close(); });
 // Janelinhas próprias do aplicativo (nunca as caixas cruas do navegador).
 function escaparHtml(texto){
   return String(texto ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 }
 function textoParaHtml(texto){
   return escaparHtml(texto).replace(/\n/g, "<br>");
 }
 // Reserva elegante, só usada se a janelinha global do aplicativo não existir.
 function janelinhaPropria(titulo, corpoHtml, aoConfirmar){
   const fundo = document.createElement("div");
   fundo.style.cssText = "position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:16px;background:rgba(0,0,0,.45);box-sizing:border-box;";
   const caixa = document.createElement("div");
   caixa.setAttribute("role", "dialog");
   caixa.setAttribute("aria-modal", "true");
   caixa.setAttribute("aria-label", titulo);
   caixa.style.cssText = "width:min(520px,100%);max-height:min(85vh,720px);overflow:auto;border-radius:16px;padding:20px;box-sizing:border-box;background:var(--card,var(--panel,#fff));color:var(--text,#17201a);box-shadow:0 18px 50px rgba(0,0,0,.28);font:inherit;";
   const cabecalho = document.createElement("h2");
   cabecalho.textContent = titulo;
   cabecalho.style.cssText = "margin:0 0 12px;font-size:1.15rem;line-height:1.3;";
   const corpo = document.createElement("div");
   corpo.innerHTML = corpoHtml;
   corpo.style.cssText = "line-height:1.55;overflow-wrap:anywhere;";
   const botoes = document.createElement("div");
   botoes.style.cssText = "display:flex;justify-content:flex-end;gap:10px;margin-top:20px;flex-wrap:wrap;";
   let fechada = false;
   function fechar(){
     if(fechada) return;
     fechada = true;
     document.removeEventListener("keydown", aoTeclar, true);
     fundo.remove();
   }
   function aoTeclar(e){
     // Esc cancela: fecha sem confirmar e sem deixar o ouvinte para trás.
     if(e.key === "Escape"){ e.preventDefault(); e.stopPropagation(); fechar(); }
   }
   function criarBotao(rotulo, principal, acao){
     const botao = document.createElement("button");
     botao.type = "button";
     botao.textContent = rotulo;
     botao.style.cssText = "border-radius:999px;padding:9px 18px;cursor:pointer;font:inherit;border:1px solid var(--border,#cbd5cf);" +
       (principal ? "background:#16834a;color:#fff;border-color:#16834a;font-weight:600;" : "background:transparent;color:inherit;");
     botao.addEventListener("click", acao);
     return botao;
   }
   let botaoPrincipal;
   let botaoSeguro;
   if(aoConfirmar){
     // Confirmação abre com o foco no Cancelar (opção segura): apertar
     // Enter sem querer não confirma nada.
     botaoSeguro = criarBotao("Cancelar", false, fechar);
     botoes.append(botaoSeguro);
     botaoPrincipal = criarBotao("Confirmar", true, () => { fechar(); aoConfirmar(); });
   } else {
     botaoPrincipal = criarBotao("Fechar", true, fechar);
     botaoSeguro = botaoPrincipal;
   }
   botoes.append(botaoPrincipal);
   caixa.append(cabecalho, corpo, botoes);
   fundo.append(caixa);
   fundo.addEventListener("click", e => { if(e.target === fundo) fechar(); });
   document.addEventListener("keydown", aoTeclar, true);
   document.body.append(fundo);
   botaoSeguro.focus();
 }
 function ajustarBotoesDaJanelinha(somenteAviso){
   const ok = document.getElementById("ok");
   const cancelar = document.getElementById("cancel");
   if(ok) ok.style.display = somenteAviso ? "none" : "";
   if(cancelar) cancelar.textContent = somenteAviso ? "Fechar" : "Cancelar";
   if(somenteAviso && cancelar){
     // Ao fechar o aviso, devolve os botões ao estado normal para a próxima janelinha.
     cancelar.addEventListener("click", () => {
       if(ok) ok.style.display = "";
       cancelar.textContent = "Cancelar";
     }, { once: true });
   }
   if(!somenteAviso && cancelar){
     // Confirmação na janelinha do aplicativo: foco no Cancelar (opção
     // segura) e Esc cancela, sem confirmar. O ouvinte se limpa ao fechar
     // por qualquer botão; se a janelinha fechar por outro caminho, o
     // próximo Esc percebe que ela sumiu e só se limpa, sem agir.
     function limpar(){
       document.removeEventListener("keydown", aoTeclar, true);
       ok?.removeEventListener("click", limpar);
       cancelar.removeEventListener("click", limpar);
     }
     function aoTeclar(e){
       if(e.key !== "Escape") return;
       if(cancelar.getClientRects().length === 0){ limpar(); return; }
       e.preventDefault();
       e.stopPropagation();
       limpar();
       cancelar.click();
     }
     document.addEventListener("keydown", aoTeclar, true);
     ok?.addEventListener("click", limpar);
     cancelar.addEventListener("click", limpar);
   }
   // Foco sempre na opção segura: Cancelar na confirmação, Fechar no aviso.
   cancelar?.focus();
 }
 function modalDoApp(){
   // Acha a janelinha global do aplicativo, esteja ela em window ou só no escopo global.
   if(typeof modal === "function") return modal;
   if(typeof window.modal === "function") return window.modal;
   return null;
 }
 function mostrarJanela(titulo, corpoHtml){
   const abrir = modalDoApp();
   if(abrir){
     abrir(titulo, corpoHtml, function(){});
     ajustarBotoesDaJanelinha(true);
   } else {
     janelinhaPropria(titulo, corpoHtml, null);
   }
 }
 function mostrarAviso(titulo, mensagem){
   mostrarJanela(titulo, '<p style="margin:0;line-height:1.55;">' + textoParaHtml(mensagem) + "</p>");
 }
 function perguntarSimNao(titulo, mensagem, aoConfirmar){
   const corpoHtml = '<p style="margin:0;line-height:1.55;">' + textoParaHtml(mensagem) + "</p>";
   const abrir = modalDoApp();
   if(abrir){
     abrir(titulo, corpoHtml, aoConfirmar);
     ajustarBotoesDaJanelinha(false);
   } else {
     janelinhaPropria(titulo, corpoHtml, aoConfirmar);
   }
 }
 document.getElementById("cloudHelp")?.addEventListener("click", () => {
   mostrarAviso("Conta e sincronização", "A sincronização funciona com a sua conta Google conectada: suas notas são guardadas na nuvem da sua conta e aparecem nos outros aparelhos em que você conectar a mesma conta. Fotos e anexos ficam guardados dentro das próprias notas sincronizadas, junto com o texto. O Meu Caderno também mantém as notas neste dispositivo mesmo quando a conta Google é desconectada. A desconexão encerra apenas a sessão neste dispositivo; não apaga notas locais nem os dados guardados na nuvem.");
 });
 function friendlyError(error){
   const code=error?.code||"";
   const map={
     "auth/popup-closed-by-user":"A janela do Google foi fechada antes de concluir. Toque de novo para tentar.",
     "auth/cancelled-popup-request":"A janela do Google foi fechada antes de concluir. Toque de novo para tentar.",
     "auth/unauthorized-domain":`Este endereço (${window.location.hostname}) ainda não está autorizado no Firebase. Em Authentication → Configurações → Domínios autorizados, adicione ${window.location.hostname}.`,
     "auth/operation-not-allowed":"O login com Google ainda não está ativado no Firebase. Em Authentication → Método de login, ative o Google.",
     "auth/network-request-failed":"Sem conexão com a internet. Verifique a rede e tente de novo.",
     "auth/popup-blocked":`O navegador bloqueou a janelinha do Google. Permita pop-ups para ${window.location.hostname} no ícone da barra de endereço e toque em Conectar Google novamente.`,
     "auth/no-user-after-popup":"O Google não confirmou a conta. Permita popups e cookies deste site e toque de novo.",
     "auth/redirect-no-user":`O navegador não deixou confirmar a conta no redirecionamento. Permita pop-ups para ${window.location.hostname} no ícone da barra de endereço e toque em Conectar Google novamente.`,
     "permission-denied":"O Firestore recusou o acesso. Confira se as regras do Firestore foram publicadas no console do Firebase.",
     "unavailable":"A nuvem está indisponível agora. Tente de novo em alguns minutos."
   };
   const mensagem = (error?.friendly && code === "auth/popup-blocked")
     ? error.message
     : (map[code] || error?.message || String(error));
   // Código original visível no aviso, para a falha ser identificável.
   return code && !String(mensagem).includes(code)
     ? mensagem + " (código do erro: " + code + ")"
     : mensagem;
 }
 const syncButton = document.getElementById("syncNow");
 syncButton?.addEventListener("click", async () => {
   const sync = window.MeuCadernoSyncBridge;
   if (!window.MeuCadernoCloud?.state?.user || !sync) {
     mostrarAviso("Sincronização", "Entre com sua conta Google antes de sincronizar.");
     return;
   }
   syncButton.disabled = true;
   syncButton.textContent = "Sincronizando…";
   try { await sync.syncNow(); }
   catch (error) {
     const mensagem = "Não foi possível sincronizar: " + friendlyError(error);
     if(status) status.textContent = "● " + mensagem;
     mostrarAviso("Sincronização", mensagem);
   }
   finally { syncButton.disabled = false; syncButton.textContent = "Sincronizar agora"; }
 });
 const historyButton = document.getElementById("syncHistory");
 historyButton?.addEventListener("click", () => {
   const rows = window.MeuCadernoSyncBridge?.getHistory?.() || [];
   if (!rows.length) {
     mostrarAviso("Histórico de sincronização", "Ainda não há operações registradas neste dispositivo.");
     return;
   }
   const itens = rows.slice(0, 20).map(item => {
     const data = new Date(item.at);
     const quando = Number.isNaN(data.getTime()) ? "" : data.toLocaleString("pt-BR");
     const sucesso = item.status === "success";
     const rotulo = sucesso ? "Sucesso" : "Falha";
     const cor = sucesso ? "#16834a" : "#b45309";
     const versao = item.generation
       ? '<div style="margin-top:2px;color:var(--muted);font-size:.9em;">Versão: ' + escaparHtml(item.generation) + "</div>"
       : "";
     const codigo = item.code && !String(item.message || "").includes(item.code)
       ? '<div style="margin-top:2px;color:var(--muted);font-size:.9em;">Código do erro: ' + escaparHtml(item.code) + "</div>"
       : "";
     return '<li style="border:1px solid var(--border,#e2e8e4);border-radius:12px;padding:10px 12px;">' +
       '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap;">' +
       "<strong>" + escaparHtml(quando) + "</strong>" +
       '<span style="color:' + cor + ';font-weight:700;">' + (sucesso ? "✓ " : "✕ ") + rotulo + "</span></div>" +
       '<div style="margin-top:4px;line-height:1.5;overflow-wrap:anywhere;">' + escaparHtml(item.message || "") + "</div>" +
       codigo + versao + "</li>";
   }).join("");
   mostrarJanela("Histórico de sincronização",
     '<p style="margin:0 0 12px;color:var(--muted);">Operações registradas neste dispositivo.</p>' +
     '<ul style="list-style:none;margin:0;padding:0;display:grid;gap:10px;">' + itens + "</ul>");
 });
 const googleButton = document.getElementById("googleSignIn");
 // Aquecimento extra ao aproximar do botão (antes do clique valer).
 ["pointerdown","mouseover","focus"].forEach(ev => googleButton?.addEventListener(ev, () => {
   try { window.MeuCadernoCloud?.prepareGoogleSignIn?.(); } catch (_) {}
 }));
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
 googleSignOut?.addEventListener("click",()=>{
   const cloud=window.MeuCadernoCloud;
   if(!cloud?.state?.user)return;
   perguntarSimNao("Desconectar conta Google",
     "Deseja desconectar esta conta Google deste dispositivo? Suas notas locais permanecerão neste navegador.",
     async()=>{
       googleSignOut.disabled=true;
       try{await cloud.signOut();}
       catch(error){
         const mensagem="Não foi possível desconectar: "+(error?.message||error);
         if(status) status.textContent="● "+mensagem;
         mostrarAviso("Conta e sincronização", mensagem);
         googleSignOut.disabled=false;
       }
     });
 });
 googleButton?.addEventListener("click", () => {
   const cloud = window.MeuCadernoCloud;
   if (!cloud?.state?.ready) {
     const message = "A conexão com o Google ainda está iniciando. Aguarde alguns segundos e toque de novo.";
     if(status) status.textContent = "● " + message;
     mostrarAviso("Conta e sincronização", message);
     return;
   }
   // Dispara o login IMEDIATAMENTE no clique (sem async/DOM pesado antes),
   // igual ao botão da Ponte que abre a janelinha normalmente no Edge.
   let loginPromise;
   try {
     loginPromise = cloud.signInGoogle();
   } catch (syncError) {
     loginPromise = Promise.reject(syncError);
   }
   googleButton.disabled = true;
   googleButton.textContent = "Conectando…";
   if(connectionState){ connectionState.textContent = "● Conectando com o Google… escolha sua conta na janelinha."; connectionState.style.color = "var(--muted)"; }
   if(status) status.textContent = "● Conectando…";
   const watchdog = setTimeout(() => {
     if (!window.MeuCadernoCloud?.state?.user && status) {
       status.textContent = "● Ainda aguardando o Google confirmar. Se a janelinha fechou e nada mudou, tente novamente.";
     }
   }, 60000);
   Promise.resolve(loginPromise).then(result => {
     const user = result?.user || cloud.state.user || null;
     if (!user) throw new Error("O Google não confirmou a conta. Tente de novo.");
     renderGoogleAccount({ uid:user.uid, displayName:user.displayName, email:user.email, photoURL:user.photoURL });
     if(status) status.textContent = "● Conta Google conectada. Sincronizando suas notas…";
   }).catch(error => {
     const message = friendlyError(error);
     renderGoogleAccount(cloud.state.user || null);
     if(connectionState){ connectionState.textContent = "● Não conectou: " + message; connectionState.style.color = "#b45309"; }
     if(status) status.textContent = "● Não foi possível conectar: " + message;
     mostrarAviso("Conta e sincronização", "Não foi possível entrar com Google: " + message);
   }).finally(() => {
     clearTimeout(watchdog);
     if (!window.MeuCadernoCloud?.state?.user) {
       googleButton.disabled = false;
       googleButton.textContent = "Conectar Google para sincronizar";
     }
   });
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
 function showAuthError(detail){
   const raw = detail?.message || "Não foi possível concluir a autenticação Google.";
   const formatted = friendlyError({message: raw, code: detail?.code});
   if(connectionState){
     connectionState.textContent = "● Não conectou: " + formatted;
     connectionState.style.color = "#b45309";
   }
   if(status) status.textContent = "● " + formatted;
   if(panel && !window.MeuCadernoCloud?.state?.user) panel.style.display = "grid";
 }
 window.addEventListener("meu-caderno-auth-error", e => {
   showAuthError(e.detail || {});
 });
 window.addEventListener("meu-caderno-cloud-error", e => {
   // Erro da nuvem não é desconexão: mantém a conta como está e só avisa.
   const user = window.MeuCadernoCloud?.state?.user || null;
   renderGoogleAccount(user);
   const bruto = e.detail?.message || "Algo deu errado ao falar com a nuvem. Confira a internet e tente de novo; seus dados locais não foram alterados.";
   const code = e.detail?.code || "";
   const message = code && !String(bruto).includes(code)
     ? bruto + " (código do erro: " + code + ")"
     : bruto;
   if(connectionState && user){ connectionState.textContent = "● Conta Google conectada — a nuvem falhou agora"; connectionState.style.color = "#b45309"; }
   if(status) status.textContent = "● " + message;
 });
 renderGoogleAccount(window.MeuCadernoCloud?.state?.user || null, !window.MeuCadernoCloud?.state?.ready);
 if(window.MeuCadernoCloud?.state?.error && !window.MeuCadernoCloud?.state?.user){
   showAuthError(window.MeuCadernoCloud.state.error);
 } else if(window.MeuCadernoCloud?.state?.ready) {
   if(status) status.textContent=window.MeuCadernoCloud.state.user ? "Sessão Google ativa neste dispositivo." : "Firebase pronto. Nenhuma conta conectada.";
 } else showLocal();
})();