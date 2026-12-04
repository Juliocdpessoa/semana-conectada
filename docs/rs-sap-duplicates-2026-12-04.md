# Duplicidades RS com apropriação SAP

Substitui a regra de 03/12 baseada somente em repetição de programação. A comparação continua limitada à mesma obra e às semanas anteriores/atual. Uma confirmação só é removida de uma semana posterior se está programada nessa semana, tem HH SAP positivo confirmado nela e existe outra semana programada com HH SAP positivo. Preserva a primeira semana apropriada, não necessariamente a primeira programada. Duas linhas SAP no mesmo período semanal não representam duas semanas apropriadas.

Somente a última carga SAP detalhada de cada semana aberta entra na evidência; fechadas usam os payloads arquivados da versão correspondente. Não acumula uploads antigos. has_confirmation=false, HH zero ou negativo não qualificam. Apropriação anterior fora da programação não qualifica. Reprogramações sem nova apropriação não removem HH. Não há classificação como imediata causada pela exclusão.

A conferência mantém a contagem de repetições da programação separada de semanas com SAP, identifica a primeira apropriação e mostra HH SAP por ocorrência semanal. Status operacional e observação são paginados e carregados somente ao expandir cada semana, com origem atual/arquivada explícita. Todos os registros/dias são mantidos. Os totais de HH da tabela continuam somando cada confirmação exibida uma vez na semana, inclusive as mantidas, sem multiplicar pela contagem de repetições.

Funções de leitura atualizadas diretamente em transação; não há escrita em atividades, disponibilidades, cargas, contas ou fechamentos. Helper permanece privado; RPC público exige acesso SAP/obra, via JWT e middleware existente. Detalhes limitados a 50 linhas por página na UI (RPC máximo 100); sem truncamento silencioso ou leitura de todas as observações de uma vez.

Validação: 310 testes Node, 8 testes de transporte, testes PostgreSQL isolados e build/TypeScript passaram. O teste SQL cobre apenas programação repetida, primeira apropriação tardia, zero/negativo/não confirmado, vários uploads, várias linhas SAP por semana, SAP fora da programação, fontes congeladas, status/observação atuais e arquivados, paginação e negação de acesso entre obras/anônimos.

Leitura autenticada de produção: semana ativa com 383 confirmações de programação repetida; 77 elegíveis para exclusão por SAP; 126 com apropriação em uma única semana. TP comparativo 12807,2 HH na amostra. Não representa número de usuários afetados nem garantia de latência. RPC de detalhes testado em leitura, sem expor observação ou dados pessoais na saída do diagnóstico.

Novas definições em docs/sql/rs-week-repetitions.sql, fora das migrações automáticas Drizzle conforme aviso do serviço. Não reaplicar como migração. Eventual falha futura por objeto já existente deve ser tratada com suporte Lovable. IA Lovable não utilizada.

A regra no banco já está ativa. A interface nova ainda aguarda publicação; os fechamentos oficiais permanecem intactos. Alterações locais anteriores de atividades/investigação não fazem parte desta entrega.
