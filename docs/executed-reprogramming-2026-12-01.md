# Justificativas de reprogramação após execução

Código implementado e validado localmente. Em 01/12, após pedido explícito de publicação, o SQL foi aplicado diretamente em produção, sem mudar tarefas, status, contas ou datas existentes. O conector avisou que a mudança não foi registrada no histórico automático de migrações Drizzle; por isso a referência foi mantida em docs/sql/executed-reprogramming-reference.sql e NÃO na pasta de migrações automáticas. Sem IA da Lovable.

## Comportamento

- Mudança real de scheduled_date de tarefa cujo status salvo é EXECUTADO pede motivo de 10 a 2000 caracteres. Inclui limpar a data. Não muda status ou justificativa operacional de não execução.
- Modal centralizado com foco controlado, identificação de ordem/operação, datas e descrição, Cancelar e Confirmar. Clique fora não descarta. Em lote, motivo informado é gravado em cada tarefa listada; cancelar não salva o lote.
- Célula, arraste, colagem e modal de preenchimento passam pela mesma fila/confirmador. A primeira chamada que pede motivo não executa RPC de escrita; a segunda depende da confirmação explícita. Falha de rede não dispara retry automático de gravação. Troca de usuário/obra/semana cancela prompt pendente.
- Filtro Todos / Sim / Não (sem registro) na tela de Atividades. Usa filtro do servidor, portanto vale para paginação, indicadores existentes, opções encadeadas e exportação; sem cartão novo. Preferência persiste no escopo já existente do usuário/obra e Limpar filtros restaura Todos.
- Indicador na data abre o histórico. Motivo também entra na linha do tempo já existente, sem criar evento duplicado de data.
- Exportação inclui Reprogramações: data anterior, nova data, motivo, usuário e horário Brasília, uma alteração por linha dentro da célula. Exportação percorre todas as páginas sequencialmente. Se exceder 32767 caracteres numa célula Excel, há aviso e aba Reprogramações com o detalhe completo por evento, sem perder motivos.

## Persistência e segurança

Tabela activity_reprogrammings somente SELECT para authenticated com senha/aprovação e visibilidade da atividade/obra via RLS. Usuários não podem inserir/editar/apagar histórico diretamente. Actor e horário derivam do servidor. Trigger AFTER UPDATE OF scheduled_date valida OLD.status e mudança real dentro da transação, inclusive caminhos legados ou diretos. Sem motivo válido, toda a transação falha. Locks ordenados, versões e comparação por campo do patch existente preservados.

Contexto transaction-local contém apenas id e motivo ao redor de cada UPDATE e é limpo depois. Trigger valida permissão planning/admin, aprovação, senha e obra. O campo reason extra do payload não pode conter objeto/array. Datas iguais, outras mudanças sem data e mudanças de tarefas não EXECUTADO não criam esse histórico.

Leitura get_activities_page continua STABLE SECURITY INVOKER com as mesmas permissões e RLS. Filtro aplica no conjunto completo; histórico agregado apenas para as linhas da página via índice activity_id/changed_at. totalAll permanece o total sem filtros. Não há generic proxy novo nem chave de serviço na funcionalidade.

Audit atual recebe reprogramming_reason nos new_values de mudanças após execução, preservando motivo também nos arquivos SAP/RS já existentes. Próximos backups passam a incluir a tabela nova na allowlist/manifest; nenhum backup é forçado nem histórico fechado recalculado.

Sem retroatividade: não inventar razões ou status anterior para mudanças antigas. Não (sem registro) significa ausência de registro produzido por esta regra, não prova de que a tarefa nunca foi reprogramada antes da implantação.

## Validação

- 300 testes Node passaram na rodada completa, incluindo teste do corpo real do handler de pré-validação com rede substituída por fixtures: sem motivo pede confirmação sem writes; com motivo mantém intenção/versão; falha de leitura bloqueia mudança de data.
- PostgreSQL isolado PGlite testou migração real sobre definições das funções conferidas contra produção: falta/tamanho/tipo de motivo, alteração direta, rollback atômico de lote, versões, senha/aprovação/perfis, auditoria com identidade real do fixture, mudança repetida e remoção de data, linha do tempo, backup allowlist, filtro all/yes/no, totalAll e RLS entre obras. SELECT anônimo e inserção direta no histórico negados.
- TypeScript e build conferidos durante implementação. Revisão visual autenticada em navegador não realizada. Dependência PGlite instalada apenas em .audit-tmp, sem alteração de package.json/lockfile do aplicativo.

Teste reproduzível: scripts/test-activity-reprogramming.mjs. Requer @electric-sql/pglite 0.3.14 no runtime isolado .audit-tmp/reprogramming-runtime. Não conecta à produção nem lê credenciais. As funções base são extraídas das migrações versionadas já existentes.

## Estado da implantação

SQL aplicado em transação com lock_timeout de dois segundos e statement_timeout de quinze segundos, após conferir as definições atuais. Confirmados tabela, trigger, RLS, leitura autorizada e ausência de permissões de INSERT/UPDATE/DELETE ao cliente. Zero registros no histórico novo após a aplicação; nenhum motivo antigo foi inventado. A conclusão da publicação do frontend será registrada separadamente.

Antes do frontend novo chegar, abas antigas continuarão lendo normalmente, mas mudanças de data em EXECUTADO sem motivo serão recusadas; nenhuma recarga forçada. Não alegar restauração de backup real pelos testes isolados.

Aviso do conector: mudança fora do histórico automático de migrações. Se uma migração futura da Lovable falhar por objeto já existente, procurar o suporte da Lovable para reconciliação. Não tentar registrar ou reaplicar o SQL automaticamente, nem usar a IA da Lovable sem autorização do usuário.
