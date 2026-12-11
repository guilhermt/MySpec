# Armazenamento

Tudo que o app guarda fica em dois lugares: o diretório de dados para o estado, os artefatos e as worktrees, e o diretório de estado para o log; no Windows o app também escreve no registro do usuário a identidade das notificações, `HKCU\Software\Classes\AppUserModelId\guilhermt.MySpec`, e nada mais fora dos dois diretórios. No Linux são os diretórios da especificação XDG; no Windows ficam em `%LOCALAPPDATA%\MySpec`, local e não roaming, porque o banco, as worktrees e os caminhos valem só naquela máquina.

## Diretório de dados

`~/.local/share/myspec/` no Linux e `%LOCALAPPDATA%\MySpec\data\` no Windows:

```
icons/myspec.png                       a imagem das notificações
myspec.db                              o banco SQLite
prompts/<nome>.md                      só os prompts editados pelo usuário
sounds/chime.wav                       o som das notificações
hooks/<sessão>.json                    o estado do contrato de git e GitHub de cada sessão aberta
card-images/<id>                       o cache das imagens dos corpos dos cards
local-boards/<board>/images/<uuid>.<ext>  as imagens dos corpos dos cards de um board local
tasks/<dono>/<nome>/<task>/            os artefatos de cada task
reviews/<dono>/<nome>/pr-<n>-<id>/     os artefatos de cada review de pull request
discussions/<dono do board>/<n>/<id>/  os artefatos de cada discussão de um board do GitHub
discussions/local/<board>/<id>/        os artefatos de cada discussão de um board local
worktrees/<dono>/<nome>/<task>/        a worktree de cada task
worktrees/<dono>/<nome>/<task>_step-<n>/  o lugar de cada step ativo
worktrees/<dono>/<nome>/pr_<n>/        a worktree de cada review de pull request ativo
```

### Estado do contrato

`hooks/` guarda um JSON por sessão aberta, com o papel, o turno, a branch, a base e o step que o hook do Claude Code lê a cada comando de git ou GitHub (ver [O contrato de git e GitHub](./sessions.md#o-contrato-de-git-e-github)). Cada arquivo é escrito por um temporário e um rename, com permissão `0600` numa pasta `0700`, é apagado quando a sessão fecha, e a pasta inteira é esvaziada quando o app abre.

### Imagens dos cards

`card-images/` é o cache das imagens que o app lê do corpo de um card e do épico dele. O corpo em Markdown aponta para `https://github.com/user-attachments/assets/<uuid>`, que num repositório privado só abre com o cookie do navegador; por isso o app lê o `bodyHTML` da issue pelo `gh`, que traz cada imagem com uma URL assinada, baixável sem autenticação por uns 5 minutos, e baixa na hora. Cada arquivo se chama pelo hash SHA-256, em hexadecimal, da chave da issue (`dono/nome#número`, em minúsculas) e da chave da origem da imagem, o UUID do anexo ou a URL inteira, e guarda os bytes como vieram, num arquivo `0600` escrito por um temporário e um rename. O conteúdo de um anexo nunca muda para o mesmo UUID, então um arquivo no cache vale para sempre. A poda roda no início do app e remove os arquivos sem escrita há mais de 30 dias e os temporários que sobraram. O cache não é do item: a task e a discussão guardam a própria cópia das imagens que receberam, na pasta de artefatos.

### Banco

`myspec.db` guarda as configurações (tema, padrões de modelo e de modo de review, `review_mode` dos steps e `pr_review_mode` da pull request, filtro por repositório, pasta de clones em `clone_folder`, filtros da visão Reviews em `review_filters`, o filtro da visão Deploys em `deploy_filter` (o board escolhido e o título dele no momento, em JSON; vazio mostra todos), o último catálogo de modelos lido do Claude Code em `model_catalog`, em JSON), os boards cadastrados, com os status finais, o status com que os cards novos de uma discussão entram no board em `new_card_status`, as opções do campo Status como o usuário as salvou pela última vez em `saved_statuses`, em JSON (a edição do board as compara com a leitura nova para dizer o que sumiu e o que é novo), a última leitura bem-sucedida de cada um, em JSON, e a falha da última leitura, os repositórios cadastrados, com o board de cada um, um caminho vazio enquanto não têm clone e as instruções fixas de review, as tasks, com o modo, os modos de review (`review_modes`, em JSON, o dos steps e o da pull request), as imagens do contexto inicial (`initial_images`, em JSON) e o card do board de que foram criadas, sem chave estrangeira para o board, para que a task guarde o card quando o board vai embora, os steps, com o ponto do review pelo agente e o conflito de um step que não entrou na branch da task, as pull requests das tasks, os reviews de pull request, com as passadas e os apontamentos, as discussões, com as imagens do contexto inicial (`initial_images`, em JSON) e os cards de entrada, os rascunhos e as dependências deles, os itens, as sessões e as entradas das conversas, com a saída inteira de cada chamada de ferramenta, as worktrees e as situações. É aberto com uma única conexão, WAL, `busy_timeout` de cinco segundos e foreign keys, e só o Go o acessa.

O schema é versionado por `PRAGMA user_version` e evolui por migrations em `internal/store/migrations/`, nomeadas `NNNN_nome.sql` com quatro dígitos, aplicadas em ordem, uma transação por arquivo, ao abrir o banco. Uma migration já aplicada nunca é editada: uma mudança de schema é sempre um arquivo novo. Os estados que a interface mostra são derivados; o banco guarda só o que não pode ser derivado, como ids de sessão, o modo de cada task, escolhas de modelo e de modo de review, a passada que o review pelo agente pediu e a que ele tratou, a espera de uma passada pelos checks da pull request, `waiting_checks` em `pr_runs.status` no review da pull request de uma task e em `reviews.phase` no centro de review, o que o GitHub mostrou de errado na leitura que liberou a última passada e o que apareceu de novo desde então, em JSON em `trouble_baseline` e `trouble` de `pr_runs` e de `reviews`, para essa situação sobreviver ao reinício sem notificar de novo, os checks da última leitura da pull request de uma task, pelo nome, com o estado e as horas de cada um, em JSON em `pr_runs.checks`, vazio antes da primeira leitura, e se a branch faz merge limpo na base nessa leitura, em `pr_runs.mergeable` (`mergeable`, `conflicting` ou `unknown`, vazio antes da primeira leitura), para o painel da pull request não ficar vazio depois de reiniciar, quem fez o merge e quando, em `pr_runs.merged_by` e `pr_runs.merged_at`, vazios antes do merge e para um merge lido antes dessas colunas, a branch de origem da pull request, como o GitHub a nomeia, em `pr_runs.pr_head`, vazia até a primeira leitura e diferente da branch da task quando o usuário adotou a pull request de outra, por que o review da pull request, que começou pelo agente, passou ao usuário, em `pr_runs.review_fallback` (`taken_over`, `rounds_exhausted` ou `commit_failed`, vazio enquanto o modo se mantém), resultados de encerramento, quando cada situação começou, quando cada sessão foi pausada, em `sessions.paused_at`, nulo enquanto ela não está pausada ou quando a hora da pausa é desconhecida, quando a task foi pausada na implementação, em `tasks.paused_at`, vazio enquanto ela não está pausada, e o conflito de um step em `steps`: `conflict_commit`, o commit do step que conflitou, `conflict_base`, o commit em que o step começou, `conflict_files`, os caminhos em conflito, em JSON, que ficam depois da resolução para a passada que a revisa, `conflict_asked`, se o app já pediu a resolução ao implementador, `resolution_review`, se a próxima passada do review pelo agente revisa uma resolução, e `conflict_passes`, quantas passadas revisaram uma resolução, que não contam como rodada, se o step roda na worktree da task, por ter começado antes dos lugares, em `steps.in_task_worktree`, e a data de committer do commit de cada step, lida do git, em `steps.committed_at`, vazia enquanto o step não tem commit ou quando a data é desconhecida. A leitura das pull requests abertas não é guardada: ela é refeita em segundos ao abrir o app.

As entradas das conversas ficam em `transcript_entries`, uma linha por entrada, com o payload do tipo dela em JSON (os campos de cada tipo estão em [sessions.md](./sessions.md#o-que-o-transcript-guarda)). O payload de uma fala da conversa do plano pode levar `proposals`, as propostas lidas dos blocos `myspec-plan` dela, com o texto do bloco, o número, o problema e os steps; o campo fica de fora nas outras falas. A saída inteira de uma chamada de ferramenta fica à parte, em `action_outputs`, uma linha por entrada com o texto, o número de linhas e se foi cortada, porque ela pode ter dezenas de KiB e só é lida quando o usuário a abre; o payload da ação leva só a cauda. `action_outputs` aponta para `transcript_entries` com `ON DELETE CASCADE`, então apagar uma entrada, uma sessão ou um item leva a saída junto. Uma migration que recria `transcript_entries` precisa recriar `action_outputs` também, ou a chave estrangeira aponta para a tabela antiga.

O review da pull request de uma task guarda as passadas **estruturadas** em `pr_passes`, uma linha por passada pedida com o formato estruturado: quando foi pedida, se um relatório legível foi gravado, se veio limpo, o resumo original, a revisão, que avança a cada releitura diferente, quando o relatório foi gravado pela primeira vez, quando os apontamentos aprovados foram ao agente (vazio antes) e, em `changed`, se a worktree tinha mudanças depois disso, ou se o usuário adotou a passada como aplicada: uma passada que termina sem nada a commitar está então resolvida, não divergente. `pr_findings` guarda os apontamentos de cada uma, pelo número do relatório: o título (vazio sem um), o arquivo e a linha, vazios num apontamento geral, o texto original e o editado e a decisão, vazia, `approved` ou `discarded`. A existência da linha em `pr_passes` é o que torna uma passada estruturada: a passada sem linha é em texto: o relatório vale só pelo status e a decisão é uma resposta na conversa. A passada corrente é a de número mais alto. `pr_passes` aponta para `tasks` com `ON DELETE CASCADE`, `pr_findings` aponta para `pr_passes` do mesmo modo, e apagar o `pr_runs` de uma task apaga as passadas dela na mesma transação.

O History não tem consulta própria: os arquivados ficam em memória nos services de domínio, que os carregam na leitura do início, e a janela de 90 dias do estado, o resumo e as páginas do `HistoryService` são cortados dessas listas, já ordenadas do mais novo ao mais antigo. Não há índice nem tabela de apoio para isso. Cada página converte o History inteiro antes de cortar, e o custo é baixo: com 2.000 tasks arquivadas, uma página leva uns 3,5 ms e 2 MB.

### Itens

Uma task, um review de pull request e uma discussão são itens. A tabela `items` guarda o id e o tipo, `task`, `review` ou `discussion`, de cada um, e é o pai de `sessions`, `worktrees` e `situations`, pela coluna `item_id` com `ON DELETE CASCADE`. Triggers em `tasks`, em `reviews` e em `discussions` inserem e apagam a linha de `items` junto com a do item, então apagar um deles leva as sessões, as entradas das conversas, a worktree e as situações dele sem código próprio.

### Divergências

`divergences` guarda a divergência aberta de cada conversa de um item, uma linha por conversa no máximo: `item_id` (que aponta para `items` com `ON DELETE CASCADE`) e `stage` (a conversa a que pertence, como `session.Key.Stage`), que juntos são a chave, e `kind` (`divergence.Kind`), `facts` (os fatos concretos, em JSON: branch, sha, base, número, passada, caminho, razão e candidatos) e quando começou. A linha dura até o estado real do item voltar a bater com o que o app esperava, e trocar os fatos de uma divergência do mesmo tipo na mesma conversa não muda quando ela começou. O fluxo mantém no máximo uma por parte da task: um step, com a conversa do implementador e a do revisor juntas, ou a etapa de PR, com as suas três. O `internal/divergence` mantém um cache em memória, por item e conversa, lido ao abrir o app; uma linha de um tipo que esta versão não conhece é descartada com um aviso.

### Reviews de pull request

`reviews` guarda um review por linha: o repositório, o número, o título, o autor, o link e as branches da pull request, se ela é do próprio usuário, o modo, `publish` ou `apply`, a fase do ciclo de uma passada, que vale nos dois modos: `waiting_checks` enquanto a passada pedida espera os checks do head, e, só no modo aplicar, `applying` e `committing`, o card em JSON, a pasta de artefatos, a última passada pedida e a última gravada, o commit que ela cobriu, a última publicada e o head com que foi publicada, o último head e o estado que o GitHub informou, a falha da última publicação, o que os checks e o conflito mostravam de errado na leitura que liberou a última passada e o que apareceu de novo desde então, `trouble_baseline` e `trouble`, e, num review arquivado, quando foi, quem fez o merge da pull request e quando, e quando ela foi fechada, como o `gh` os lê quando o review termina (vazios num review arquivado antes de serem guardados). Um índice único parcial garante no máximo um review ativo por pull request. `review_passes` guarda cada passada: as instruções, se o relatório foi gravado, se veio limpo, o commit, o resumo original e o editado, a revisão, que avança a cada releitura diferente, no modo aplicar se as correções dos apontamentos aprovados subiram num commit do app, e, depois de publicada, o veredito, a data e o link, e se o resumo foi junto (`summary_published`; uma passada publicada antes dessa coluna a tem ligada quando tinha resumo com texto). Cada passada guarda também as horas em que o relatório foi gravado pela primeira vez e, no modo aplicar, em que os apontamentos aprovados foram ao agente, e o que a leitura que a liberou mostrava: os checks em JSON, se a branch fundia na base e quando a leitura foi feita, vazios numa passada ainda não enviada e numa enviada antes dessas colunas. Que as correções subiram é gravado quando o app vê o commit, e não deduzido depois do head da pull request, que também anda com commits que o app não fez. `review_findings` guarda os apontamentos de cada passada: o número do relatório, o título que o relatório escreve na linha do número (vazio sem um), o arquivo e a linha, vazios num apontamento geral, o texto original e o editado, a decisão, `approved` ou `discarded`, e onde foi publicado, `inline` ou `body`.

O relatório no disco é do agente e o produto nunca o reescreve; tudo o que é do usuário ou do produto sobre ele fica nessas tabelas. A passada pedida é gravada, porque uma passada pode esperar dias e reabrir o app não pode perdê-la.

### Discussões

`discussions` guarda uma discussão por linha: o board, sem chave estrangeira, o tipo dele (`board_kind`, `github` ou `local`, fixado na criação), e o título dele como estava na criação, para que a discussão sobreviva ao board e continue no histórico, o título, o texto que o usuário escreveu, o modo (`mode`, `refine` ou `register`, fixado na criação), o contexto inicial, a pasta de artefatos, se um artefato de rascunhos legível já foi gravado, a revisão da leitura dele, que avança a cada leitura que abre ou revisa uma rodada, se o app já pediu ao agente que corrigisse um `drafts.md` ilegível (`drafts_corrected`, que a próxima leitura legível apaga) e, numa discussão arquivada, quando foi. `discussion_cards` guarda os cards de entrada, em ordem, com repositório, número, título e link.

`discussion_drafts` guarda um rascunho por linha, pelo id que o artefato lhe dá, ou `user-epic-<n>` num épico criado pelo usuário: a posição, o tipo, `new`, `update` ou `epic`, a origem, `agent` ou `user`, o repositório da issue, o card que uma atualização reescreve, e, em pares, o que o artefato diz e o que o usuário deixou, para o título, o corpo, o módulo e o épico. Guarda ainda a decisão, `approved` ou `discarded`, a revisão, que avança a cada vez que o artefato muda aquele rascunho, a rodada, `round`, a leitura do artefato que o mudou por último dentro da rodada, `revised_reading`, e se uma leitura tirou a aprovação dele, `approval_cleared`, os avisos em JSON, a razão da última publicação que falhou, e o que foi publicado: o desfecho, `created` ou `updated`, o número, o link e o node id da issue, o item dela no board, se o status, o módulo e a issue pai já foram definidos, se a issue está no GitHub com alguma imagem do corpo ainda por anexar (`images_pending`, uma publicação com `--attach` que parou no meio), e quando a publicação terminou. `discussion_dependencies` guarda as dependências de cada rascunho, em ordem, cada uma um id de rascunho ou `dono/nome#número`, com se o artefato a nomeia ou o usuário a acrescentou, se o GitHub já tem a relação de bloqueio e por que ela foi deixada de lado, `discarded` ou `unavailable`, com o que o `gh` disse.

A rodada reúne os rascunhos de uma leitura do artefato e as revisões deles, e começa em 1. Quando todo rascunho da rodada atual está no GitHub ou descartado, a leitura seguinte que muda os rascunhos abre a rodada seguinte. Uma rodada fechada não muda nem perde rascunhos: os publicados e os descartados ficam mesmo que o artefato deixe de trazê-los, e só um id que o agente reusa com outro conteúdo, o que o usuário vê, é substituído, já na rodada nova. `revised_reading` guarda o número da leitura, e não um booleano, então o rascunho está revisado quando ele é igual à revisão atual da discussão; uma leitura que só reescreve rascunhos como o usuário já os vê, sem mudar nada para ele, não avança a revisão.

O artefato no disco é do agente e o produto nunca o reescreve; tudo o que é do usuário ou do produto sobre ele fica nessas tabelas. Os passos de uma publicação são gravados um a um, porque é assim que **Retry** continua de onde parou sem criar nada duas vezes.

### Boards locais

Um board local vive só no banco e na pasta `local-boards/`, e nada dele vai ao GitHub. Quatro tabelas o guardam, e a numeração e as relações são dados, não derivação:

- `local_boards` guarda o board: o id, o título e `next_number`, o número que o próximo card recebe, que só avança, então o número de um card apagado nunca volta;
- `local_board_repositories` liga o board aos repositórios que ele administra, com `ON DELETE CASCADE` nos dois lados: remover o board ou o repositório do app tira a ligação. Um repositório está em qualquer número de boards locais;
- `local_cards` guarda um card por linha, com a chave `(board_id, número)`: o repositório como `owner` e `name`, sem chave estrangeira, para o card continuar no board quando o repositório sai dele, o título, o corpo, o status guardado (`todo`, `in_progress` ou `done`), o épico, que é o número de outro card do mesmo board, e `epic_draft`, que marca o card gravado de um rascunho de épico, um épico mesmo sem filhos. O status guardado de um épico nunca é lido: o do épico é derivado dos filhos;
- `local_card_dependencies` guarda de que cards um card depende, na ordem em que as discussões as acrescentaram. As duas pontas apontam para `local_cards` com `ON DELETE CASCADE`, então apagar um card retira as dependências que apontam para ele.

`task_cards.local` diz que o card de uma task é de um board local: o `board_id` é o id do board local, o número é o do card no board e o endereço é vazio. O card fica na task como estava quando o card ou o board somem. A chave de um card local é `<id do board>#<número>`, que nunca colide com `dono/nome#N`.

As imagens do corpo de um card local ficam em `local-boards/<board>/images/<uuid>.<ext>`, e o corpo as referencia como `images/<uuid>.<ext>`, a forma de uma imagem de rascunho. A gravação de uma discussão copia o arquivo da pasta da discussão para a pasta do board, e criar uma task ou uma discussão de um card copia a imagem para a pasta do item com o mesmo nome, então o corpo do card continua válido lá. As imagens de um card apagado ficam na pasta do board até a remoção do board, que apaga a pasta.

### Rascunhos do diálogo New discussion

`new_discussion_drafts` guarda um rascunho por linha do diálogo **New discussion**: o board, de qualquer tipo e por isso sem chave estrangeira (remover o board apaga os rascunhos dele), o título e o texto como o usuário os digitou, e quando o rascunho foi criado e quando foi salvo pela última vez. Não tem relação com `discussion_drafts`, os rascunhos de cards que o agente de uma discussão escreve.

### Deploys

`board_deploys` guarda, por board, se os deploys estão ligados (`enabled`), com `board_id` como chave e `ON DELETE CASCADE`. `deploy_repositories` guarda, por repositório gerenciado, o `board_id` a que a configuração pertence e os ambientes em JSON (`environments`: nome, branch e workflow de cada um, em ordem, dois no mínimo). Os ambientes só existem na ordem da lista, que define as promoções, então ficam numa linha só e nunca são consultados um a um. Um repositório que sai do board ou do app perde a linha (`applyReleases` e `applyLinks` a apagam), um que troca de board perde a configuração do antigo, e um board removido leva as duas tabelas pela chave estrangeira. A leitura dos deploys no GitHub não é guardada: vive em memória.

### Prompts

Os prompts padrão vivem no binário, em `internal/prompts/defaults/`. O diretório `prompts/` guarda apenas os que o usuário editou: `prd.md`, `tech_spec.md`, `plan.md`, `one_shot.md`, `step_review.md`, `commit.md`, `pr.md`, `pr_review.md`, `pr_fix.md`, `discussion.md` e `discussion_register.md`. Um prompt sem arquivo segue o padrão da versão que roda, e um arquivo idêntico ao padrão é removido quando o app inicia, para que um prompt restaurado volte a acompanhar as versões novas. O prompt é lido quando uma sessão começa. A hora de uma edição é a do arquivo (`EditedAt`), e a lista de prompts das configurações sai só dessas horas, sem ler nenhum texto (`prompts.List`). Cada prompt informa quantas linhas tem o texto e quantas tem o padrão, sem contar a quebra de linha final.

### Som e ícone

`sounds/chime.wav` é uma cópia do som embutido no binário, escrita ao iniciar quando falta ou difere, para que a leiam por caminho o servidor de notificações do Linux que toca sons e o próprio app no Windows. `icons/myspec.png` é a cópia da imagem das notificações, que o servidor de notificações do Linux e a plataforma de notificações do Windows leem por caminho, escrita ao iniciar quando falta ou difere. Apagar qualquer das duas é inofensivo: o app a escreve de novo na próxima vez que abrir.

### Migração dos dados

A migration 0012 é a que cadastra os repositórios, e é na transação dela que roda o `store.Upgrade` que o app injeta, o pacote `internal/upgrade`. Ele lê cada task de um banco que ainda guarda áreas de trabalho, identifica o clone dela pelo remote `origin`, cadastra um repositório por identidade, liga a task a ele, move os artefatos para a pasta nova e renomeia os arquivos da etapa de PR, que já não carregam o slug de um repositório. Uma task arquivada da raiz de uma área de trabalho é descartada, artefatos incluídos.

O upgrade roda dentro do início do app (ver [overview.md](./overview.md#composição-e-injeção)), com o prazo de um minuto para abrir o banco, porque ele move arquivos. Antes dele, uma sonda do diretório de dados (listar, criar, escrever e apagar um arquivo) separa a falta de permissão e o disco cheio, que o SQLite não distingue ao abrir uma pasta, de qualquer outra falha.

O upgrade é tudo ou nada. Ele recusa, sem escrever nada, quando encontra uma task ativa na raiz de uma área de trabalho, um clone que ele não consegue identificar no GitHub ou duas tasks com o mesmo nome num repositório. Uma recusa desfaz o que já tinha sido movido no disco, a transação não commita, o banco fica na versão anterior — que a versão anterior do app abre inteira — e o app abre a janela e termina o início `ready` só com o estado da migração recusada, que mostra os casos a resolver no lugar do produto. Com o commit feito, as pastas descartadas e a pasta `workspaces/` são apagadas.

Um banco de uma versão mais nova é recusado antes de qualquer escrita: quando o `user_version` passa da última migration embutida, `migrate` devolve um `*store.NewerError` com as duas versões, `open` fecha o banco, e o início do app liga só o estado `bindings.NewerState` (`Migration.Newer` com `dataVersion` e `appVersion`, sem casos), que mostra a tela da migração recusada com o título da versão mais nova. O app nunca lê nem escreve num banco que uma versão que ele não conhece mudou.

### Artefatos

Os artefatos de uma task ficam em `tasks/<dono>/<nome>/<task>/`, com `dono` e `nome` como o GitHub nomeia o repositório, para que duas tasks de repositórios diferentes com o mesmo nome não colidam. Dentro da pasta da task:

```
PRD.md
tech-spec.md
steps/<número>-<descrição-curta>.md   um arquivo por step
one-shot.md                           o documento de uma task One-Shot
step-reviews/<step>-review-<n>.md     o review pelo agente, um relatório por passada
pr/draft.md                           o rascunho da pull request
pr/review-<n>.md                      o review da pull request, um relatório por passada
images/<id>.<ext>                     as imagens do contexto inicial e das mensagens
```

Uma task Structured tem `PRD.md`, `tech-spec.md` e `steps/`; uma task One-Shot tem `one-shot.md` no lugar dos três, e o plano de um step que o app lê dele não é escrito no disco.

Cada arquivo de `steps/` abre com o título `# Step N: Título` e, logo abaixo, a linha `Depends on:` com os números dos steps de que depende, ou `none`, que o app lê para validar o plano como grafo e escolher o próximo step; um plano sem nenhuma dessas linhas é uma corrente.

O review pelo agente escreve em `step-reviews/` um relatório por passada de cada step, com o número do step e o da passada no nome. O step único de uma task One-Shot é o número 1. O relatório abre com um cabeçalho `---` que carrega `step`, `pass` e `status`, `clean` ou `changes`; um relatório com outro status, ou com um cabeçalho que discorda do nome, não conta como passada. Os relatórios ficam fora de `steps/`, que é validada como plano. O app relê a pasta a cada inspeção da task, e é dela que o loop deriva o que fazer. Os relatórios pertencem ao step: vão embora ao descartar o step, ao voltar a uma etapa anterior à implementação e ao descartar o plano ou o planejamento One-Shot.

A etapa de PR escreve em `pr/` o rascunho da pull request da task, `draft.md`, e os relatórios de review dela, um por passada, nomeados `review-<n>.md`. O rascunho abre com um cabeçalho `---` com `title`, e o que vem depois é a descrição; um título entre aspas ou `**` perde o par, e um `# <título>` igual ao título na primeira linha da descrição é descartado. Um rascunho sem cabeçalho, sem título ou sem descrição é ilegível. Os artefatos são o que as sessões leem por caminho e o que os painéis **Details** e **Artifacts** da task e o histórico mostram. `initial_images` guarda, em JSON e na ordem em que chegam ao agente, as imagens do contexto inicial da task: as lidas dos cards e as que o usuário anexou na criação; o arquivo de cada uma fica em `images/`, com o id da imagem e a extensão do formato. As imagens vivem e morrem com o item: apagar a task apaga a pasta, e com ela as imagens.

### Artefatos de um review

Os artefatos de um review de pull request ficam em `reviews/<dono>/<nome>/pr-<número>-<id>/`, com os oito primeiros caracteres do id do review, para que um review novo da mesma pull request, depois de um apagado ou arquivado, tenha a sua pasta. A pasta é criada com `0700` e guarda:

```
context.md          o documento de contexto, reescrito pelo app a cada leitura da pull request que abre uma passada
review-<n>.md       o relatório de cada passada, escrito pelo agente
images/<id>.<ext>   as imagens das mensagens da conversa
```

O relatório abre com um cabeçalho `---` com `status`, `clean` ou `changes`, e `pass`, que, quando presente, tem de ser o do nome do arquivo. O corpo é o resumo até uma linha `## Findings`; depois dela, cada apontamento começa numa linha `### <n> · <título>` (ou `####`), em que o título é o resto da linha depois do número, com ou sem um separador (`·`, `.`, `:`, `-`, `–`, `—`, `)`) e sem o par de `**` que o envolva, e pode faltar, com números únicos e positivos, seguida de uma linha `Location: <caminho>:<linha>`, com o caminho relativo à raiz do repositório e a linha maior que zero, ou `Location: general`, e do texto, que não pode ser vazio. A leitura aceita as variações que não mudam o sentido: o cabeçalho com BOM, linhas em branco antes da cerca ou espaços depois dela, chaves e `status` em qualquer caixa e o `status` em negrito; `## 2. Findings`, `## **Findings**` e `## Findings:`; `### Finding 1: <título>` e `### #1 <título>`; e `- Location:`, `**Location:**` e `**Location**:`. Um relatório `clean` não tem apontamentos, e um `changes` tem ao menos um. Qualquer desvio torna o relatório ilegível, e a passada fica sem relatório; o review mostra então a regra quebrada, sem o caminho do arquivo. Uma releitura que muda só os títulos grava os títulos, sem contar como revisão. O arquivo é lido a cada avaliação do review, sem watcher. A pasta, com as imagens, sobrevive ao arquivamento, para o histórico, e vai embora quando o review é apagado.

### Artefatos de uma discussão

Os artefatos de uma discussão ficam em `discussions/<dono do board>/<número do board>/<id>/` num board do GitHub e em `discussions/local/<id do board>/<id>/` num board local, com os oito primeiros caracteres do id da discussão, para que duas discussões do mesmo board tenham cada uma a sua pasta. A pasta é criada com `0700` e guarda:

```
context.md          o contexto inicial, escrito pelo app quando a discussão nasce
drafts.md           os rascunhos de card, escritos pelo agente
images/<id>.<ext>   as imagens do contexto inicial, das mensagens e as coladas na edição de um rascunho
```

A sessão da discussão roda nessa pasta, e é por isso que o agente escreve os dois documentos sem pedir permissão. O documento não tem formato exigido: o app só percebe, pela data e pelo tamanho do arquivo, que ele existe e que mudou, e o painel o mostra renderizado. `drafts.md` abre com um cabeçalho `---` com `status`, `drafts` ou `none`, e tem um bloco por rascunho, aberto por `## Draft: <id>`, com as linhas `Kind`, `Repository` ou `Card`, `Module`, `Epic` e `Depends on`, e as seções `### Title` e `### Body`, que vai até o próximo bloco. A leitura aceita as variações que não mudam o sentido: o cabeçalho como no relatório de review, o `status` em qualquer caixa, `## Draft <id>` e `## Draft - <id>` em qualquer caixa, as linhas de campo com `-` ou `*` e com rótulo ou valor em negrito, e `### Title:` e `### Body:` em qualquer caixa. O corpo é Markdown, e uma imagem dele é uma referência pelo caminho relativo ao arquivo na pasta da discussão, `![texto](images/<id>.<ext>)`; as imagens que um card já tem ficam como os links de anexo do GitHub. Qualquer desvio torna o arquivo ilegível, e a discussão diz a razão ao usuário. O arquivo é lido a cada vez que a conversa fica ociosa, sem watcher. `initial_images` da discussão guarda as imagens do contexto inicial, em JSON e na ordem em que chegam ao agente. A pasta, com as imagens, sobrevive ao arquivamento, para o histórico, e vai embora quando a discussão é apagada.

## Clones

Os clones que o app faz ficam na pasta de clones que o usuário escolheu, em `<pasta de clones>/<nome>`, nunca no diretório de dados. A partir daí são clones como os outros: o app não os apaga nem os move.

## Worktrees

As worktrees vivem no diretório de dados, em `worktrees/<dono>/<nome>/<task>/` dele (`~/.local/share/myspec/worktrees/...` no Linux), uma por task, longe dos clones que o usuário mantém. Na implementação, cada step ativo tem também o seu **lugar**, em `worktrees/<dono>/<nome>/<task>_step-<n>/`, numa branch do app com o mesmo nome. `_` não cabe no nome de uma task, então o caminho e a branch de um lugar nunca colidem com os de uma task. O lugar nasce da ponta da branch da task, sem fetch, e é removido, com a sua branch, quando o commit do step entra na branch da task, ou quando a task volta a uma etapa de planejamento ou é apagada; descartar o step o recomeça no mesmo lugar. A worktree da task continua existindo, sem trabalho nela durante a implementação, e é onde o fast-forward de cada step acontece (`git merge --ff-only`) e onde a etapa de PR roda. Na etapa de PR, ela também recebe por `git merge --ff-only`, sem fetch, os commits que um review do centro de review subiu na branch dela: os dois usam o mesmo clone, e o push do review atualiza `origin/<branch>`. A de um review de pull request fica em `worktrees/<dono>/<nome>/pr_<número>/`, em detached HEAD em `origin/<branch da pull request>`, sem branch local: uma branch local com o nome da branch da pull request falharia quando o usuário a tem em checkout no clone. Cada nova passada busca o remote e move a worktree para o head atual; ela é removida quando o review termina ou é apagado. O banco registra cada worktree antes de o `git worktree add` rodar, e o app só remove o que registrou. A chave do registro é `(item_id, step)`, com `step` 0 para a worktree do item e `n` para o lugar do step `n`; `base` guarda a ref de que a branch nasceu, `origin/dev` ou `origin/main` na da task e a branch da task num lugar. Um step que já rodava na worktree da task quando os lugares surgiram, marcado em `steps.in_task_worktree` pela migration que os introduziu, termina nela; qualquer outro step sem lugar registrado não tem onde rodar.

No Windows o `git` do app roda com `core.longpaths=true`, porque o caminho de uma worktree passa fácil de 260 caracteres.

O registro guarda o caminho da worktree e o clone em que o git roda para ela, que é o clone atual do repositório: trocar o caminho do repositório leva junto o das worktrees das suas tasks e dos seus reviews, porque é lá que a branch vive. Uma worktree registrada em outro caminho continua sendo usada onde está e é removida de lá; o app nunca move uma worktree.

## Log

`~/.local/state/myspec/myspec.log` no Linux e `%LOCALAPPDATA%\MySpec\state\myspec.log` no Windows, em JSON, uma linha por registro, com nível `info` por padrão. `MYSPEC_LOG_LEVEL` aceita `debug`, `warn` e `error`. O binário de desenvolvimento escreve também no stderr. O que cada linha significa está em [troubleshooting.md](../development/troubleshooting.md).

## O que o WebKitGTK cria

O webview cria `~/.local/share/myspec/mediakeys/` e `storage/` no primeiro uso, derivados do nome do programa, no mesmo diretório que o app usa. Por isso a pasta pode existir com permissões mais abertas do que o app pediria antes de o app a criar.
