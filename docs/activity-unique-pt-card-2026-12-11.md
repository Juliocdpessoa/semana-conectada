# Cartão PTs únicas — Atividades RPBC

Cartão informativo inserido imediatamente após Canceladas na primeira linha. Conta o número de PT distinto no conjunto completo da semana/filtros, não o número de tarefas, dias ou linhas da página. NA, N/A, ATRE, campos vazios e marcadores sem número não contam. Pontos/espaços e os marcadores legados (*) e - AR não duplicam o mesmo número; zeros à esquerda são preservados.

Leitor autenticado específico da RPBC usa JWT/RLS e valida acesso à obra da semana. Busca projeção fixa de atividades em páginas estáveis de 1000, mantém IDs de reprogramação somente quando o filtro exige, retorna apenas o contador. Nenhum registro operacional é enviado adicionalmente ao navegador. Não executa cálculo RS/SAP nem faz escrita/migração. Falha ou limite exibem indisponível, nunca zero ou total parcial. Limite de 20 segundos/cancelamento por pedido e volume excepcional de aproximadamente 100 mil registros.

A filtragem reproduz o filtered CTE de get_activities_page consultado em produção em 11/12/2026: busca, status, tipo de liberação, cor, área, localização, centro, grupo de planejamento, gerência, data, origem, espaço confinado, reprogramação após execução e status SAP efetivos. Campos SAP são respeitados apenas quando can_view_activity_sap autoriza. Busca LIKE usa comparador sem regex com backtracking. Alterações futuras dos filtros do RPC devem atualizar o helper e testes de equivalência.

Cache usa o mesmo prefixo de atividades, obra, usuário, semana e filtros, sem página. Assim a paginação não consulta novamente, filtros novos não reutilizam número anterior e as invalidações de edição/realtime existentes atualizam o cartão. Não é acrescentado canal realtime, timer ou tentativa de escrita.

Validação específica: 6 testes aprovados com duplicidade entre operações, todos os filtros, formatações, placeholders, 120 tarefas em mais de uma página e segurança/ligação. Consulta agregada em produção do exemplo 07/12/2026, ordem 2029662696, operações 359 e 522 retornou 2 tarefas e 1 PT distinta, sem alteração de dados. Ainda não publicado. Ajustes locais anteriores de placeholder/erro da tabela não fazem parte desta entrega.
