# Regras do Firebase travadas no seu e-mail — passo a passo

Isto trava a nuvem do **Meu Caderno** para só a sua conta
(a conta dona do caderno) acessar as notas sincronizadas e a prova do PIN.
Qualquer outra conta Google é recusada pela própria nuvem, mesmo que
consiga entrar.

**Importante:** subir código para o GitHub publica só a página do site.
As regras **não** vão junto — elas só valem depois que você colar e
publicar no console do Firebase, seguindo os passos abaixo. É gratuito,
não pede cartão e não muda nada nas suas notas.

## Antes de começar

- Entre no computador com a sua conta Google (a conta dona do caderno).
- Se puder, faça um backup antes: no Meu Caderno, **Fazer backup** na
  barra lateral. É só precaução; publicar regras não apaga nota nenhuma.

## Passo a passo, tela a tela

1. Abra **console.firebase.google.com** no navegador.
2. Toque no projeto **meu-caderno-app** (o ID dele é
   `meu-caderno-app-fb5f2`). Confira o nome: há projetos com nomes
   parecidos de outros cadernos — o certo aqui é o do **Meu Caderno**.
3. No menu da esquerda, toque em **Firestore Database**.
4. No topo dessa tela, toque na aba **Regras**.
5. Você vai ver o texto das regras atuais. Toque dentro da caixa de
   texto, selecione tudo (**Ctrl + A**) e apague.
6. Cole o texto inteiro da seção **"Texto novo das regras"** logo abaixo
   (**Ctrl + V**). Não mude nenhuma letra: o e-mail dentro dele é o seu.
7. Toque no botão **Publicar** (canto superior direito da caixa).
8. Se o Firebase perguntar se confirma, confirme. Deve aparecer um
   aviso de que as regras foram publicadas, com a data e a hora de hoje.
9. Volte ao Meu Caderno, desbloqueie com o PIN e toque em
   **☁ Sincronizar agora** na barra lateral. Tem que sincronizar normal,
   sem erro. Se der erro, veja "Se algo der errado" abaixo.

Pronto. A partir daí, só a sua conta lê e grava na nuvem do Meu Caderno.

## Texto novo das regras (copie daqui)

```
rules_version = '2';

// Meu Caderno — só a conta dona acessa os dados.
// Todos os dados ficam em users/{uid}/... (notas sincronizadas em
// syncChunks/syncMeta e a prova segura do PIN em security/unlock).
// Além de ser o dono do próprio caminho (uid), o e-mail precisa ser
// exatamente o do dono e estar verificado pelo Google. Qualquer outra
// conta — mesmo entrando com o Google — é recusada pela nuvem.
//
// ATENÇÃO: a publicação automática do GitHub NÃO publica estas regras,
// só a página. Para valerem, cole este arquivo no console do Firebase
// (passo a passo em FIREBASE_REGRAS.md) e toque em Publicar.
// Caminho de volta: FIREBASE_REGRAS.md também traz as regras anteriores.
service cloud.firestore {
  match /databases/{database}/documents {
    function isOwner(userId) {
      return request.auth != null
        && request.auth.uid == userId
        && hashing.sha256(request.auth.token.email).toHexString().lower() == '9d2d3d5a3a5b9ad7aabaf3b2d273c81418dc28e3da4ee28fd26d75729b10903e'
        && request.auth.token.email_verified == true;
    }
    match /users/{userId}/{document=**} {
      allow read, write: if isOwner(userId);
    }
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

## Se algo der errado (caminho de volta)

Se depois de publicar o Meu Caderno parar de sincronizar:

1. Confira primeiro se você está conectado **dentro** do caderno com a
   conta dona do caderno (foto e e-mail no topo da barra
   lateral). Conta diferente é recusada de propósito.
2. Se mesmo assim não sincronizar, volte às regras anteriores: repita
   os passos 1 a 7 colando o texto da seção seguinte. Isso destrava na
   hora, do jeito que estava antes, sem perder nota nenhuma.
3. Depois me mostre uma captura do erro que eu confiro com você, tela a
   tela, antes de tentar de novo.

## Texto anterior das regras (só para voltar atrás)

```
rules_version = '2';

// Meu Caderno — cada pessoa só acessa os próprios dados.
// Todos os dados ficam em users/{uid}/... (notas sincronizadas em
// syncChunks/syncMeta e a prova segura do PIN em security/unlock).
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{userId}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

## E a API do Google Drive?

Os anexos grandes e o backup automático usam a pasta "Meu Caderno" do
seu Google Drive. Se o aplicativo avisar que a API do Drive não está
ativada, o passo é este (também gratuito, sem cartão):

1. Abra **console.cloud.google.com** e confira no topo se o projeto é
   **meu-caderno-app-fb5f2**.
2. Menu **APIs e serviços → Biblioteca**.
3. Procure **Google Drive API** e toque em **Ativar**.
4. Espere alguns minutos, volte ao Meu Caderno e toque em
   **Preferências → 🩺 Testar o Drive agora**.
