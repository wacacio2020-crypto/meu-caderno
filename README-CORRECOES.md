# Meu Caderno — correção de inicialização e controles

## Correções desta entrega
- Os painéis de áudio, sincronização, Pomodoro e leitor de PDF agora existem no DOM antes de o JavaScript principal registrar os eventos. Antes, o script tentava acessar `pdfReaderClose`/outros elementos ainda não carregados e interrompia a inicialização dos demais botões.
- A função de tema foi restaurada; o tema inicial claro é mantido e a alternância claro/escuro passa a funcionar.
- Chamadas incompatíveis de `removeClass`/`addClass` foram convertidas para `classList` nativo.
- A função `uid()` é definida antes da normalização dos modelos, evitando erro de inicialização em bases que já tenham modelos antigos.
- A leitura e normalização dos dados locais foi reforçada para preservar notas/cadernos antigos com campos opcionais ausentes.
- O botão Nova Nota agora limpa filtros e muda para Todas as notas antes de criar, para que a nova nota apareça mesmo quando o usuário estiver em Favoritos, Lixeira, Tarefas ou outra visualização filtrada.
- Os cartões de notas voltaram a ter ações visíveis: fixar/desafixar, favoritar/desfavoritar, mover para outro caderno e reordenar.
- O painel de tarefas foi corrigido: o seletor CSS estava apontando para o painel como filho do app, mas ele é irmão do app no HTML.
- O painel de sincronização foi atualizado para refletir o estado real: Firebase Web e login Google configurados; sincronização automática e Storage ainda pendentes.

## Preservação dos dados
- A chave de armazenamento local continua sendo `meu-caderno-v2`; não foi renomeada nem apagada.
- O deploy de Hosting atualiza arquivos do site, não apaga `localStorage` do navegador e não altera regras do Firestore.
- Antes de publicar, recomenda-se usar o botão **Fazer backup** no aplicativo e guardar o arquivo JSON.

## Firebase
- Projeto: `meu-caderno-app-fb5f2`.
- A publicação é apenas Hosting: `firebase deploy --only hosting`.
- Não executar `firebase init` e não usar `firebase deploy` sem `--only hosting`.
- Nenhuma regra do Firestore ou Storage foi alterada.
- A sincronização automática não está ativa nesta entrega.

## Testes realizados
- Sintaxe dos blocos JavaScript inline e dos arquivos JS externos validada com `node --check`.
- Testes de navegador automatizados para inicialização, criação/edição/salvamento de notas, criação ao sair de visualização filtrada, criação de caderno, abertura do painel de tarefas/criação de tarefa, alternância de tema e ações de fixar/favoritar.
- Não foi realizado login Google real nem teste de sincronização Firestore; esses fluxos ainda dependem da conta e das regras do projeto.


## Ajustes visuais solicitados (13/12/2026)
- Checkbox de seleção passou a ocupar uma coluna própria no cartão; não fica mais sobre o título "Sem título".
- A nota ativa usa verde-floresta sólido (#18523B), texto branco e borda verde-clara, seguindo a referência enviada.
- O mesmo tratamento foi mantido nos temas claro e escuro.
- Adicionado favicon SVG do Meu Caderno (ícone de caderno verde) e cor de tema do navegador.
- O título da aba foi padronizado para "Meu Caderno".
