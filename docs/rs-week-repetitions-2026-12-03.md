# RS — confirmações repetidas entre semanas

Implementação com check opt-in (desmarcado por padrão), ao lado da opção de ocultar centros fora do RS. Compara todas as semanas anteriores da mesma obra, independentemente dos filtros de ano/mês/local. Ordem cronológica por início, fim e ID da semana em empates. A primeira semana preserva todos os desdobramentos diários. Confirmação normalizada é a chave; nenhuma inferência por descrição.

Apenas as confirmações com repetição na semana consultada são sinalizadas. Semanas futuras não participam. O cálculo exibido remove TP e apropriações correspondentes às repetições posteriores, mantendo disponibilidade e os tetos por confirmação/especialidade. A classificação SAP original é preservada para não transformar uma confirmação excluída em imediata. Arquivos antigos respeitam a regra registrada de código 1/IARI. Os detalhamentos operacionais continuam como evidência original, explicitado na tela.

O modo é aplicado ao RS semanal, consolidado e evolução. A gestão/fechamento oficial fica indisponível enquanto o modo comparativo está ativo, evitando salvar silenciosamente um resultado diferente. Fechamentos preservados são usados como fonte para a comparação; nenhum é regravado. Arquivos incompletos bloqueiam a comparação, sem resultado parcial disfarçado de válido.

Conferência recolhida ao final da tela: confirmação, ordem/operação, descrição limitada a duas linhas com detalhe completo, centro, primeira semana, HH e ocorrências. Consulta lazy, sequencial por semana selecionada, sem carregar histórico no caminho normal do RS.

SQL em docs/sql/rs-week-repetitions.sql aplicado diretamente em transação com lock_timeout=2s/statement_timeout=15s. Novas funções apenas de leitura, com gates de acesso SAP/obra, helper privado sem EXECUTE público, JWT do chamador mantido. Funções antigas não alteradas. Fora do histórico automático Drizzle: não adicionar uma migração de reaplicação; se uma futura migração falhar por objeto já existente, acionar suporte Lovable. IA Lovable não utilizada.

Validação:
- 307 testes Node passaram; 8 testes de transporte RS passaram; TypeScript e build passaram.
- scripts/test-rs-repetitions.mjs executa SQL real em PostgreSQL isolado, com testes de primeira semana, zeros na confirmação, desdobramento diário, outras obras/futuro, crédito SAP limitado, arquivos fechados, fontes imutáveis e permissões.
- Leitura autenticada da semana RPBC ativa identificou 383 confirmações repetidas; relatório comparativo retornou TP=10584 HH, completado bruto=5065,9 HH. Esses valores não são RS nem crédito limitado.
- Amostra do relatório comparativo no banco: 3340,679 ms após otimização; não representa latência Petrobras, teste de carga ou garantia para cinco anos.
- Semana fechada mais recente consultada: 249 repetições, relatório comparativo congelado recalculado somente na resposta, sem sobrescrever fonte oficial.

Interface ainda não publicada. Alterações locais anteriores em atividades e scripts de investigação continuam separadas e não pertencem a esta entrega.
