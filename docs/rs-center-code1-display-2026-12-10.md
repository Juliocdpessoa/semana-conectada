# Identificação do código 1 IARI no TCoi por centro

A definição de produção de get_rs_center_immediate_tasks foi consultada somente em leitura. Ela já inclui código 2 e código 1 positivo confirmado fora da programação, restrito à RPBC/IARI e à regra externalCode1Iari preservada no fechamento. Portanto, não foi alterada nem reaplicada função SQL, migração, fonte ou cálculo.

O detalhamento expandido do centro passa a ter título TCoi SAP e coluna Código SAP. Código 1 é identificado como Fora da programação · IARI; valores como 01.0 são normalizados somente na apresentação. A identificação por ordem/operação, confirmação, descrição, período e HH é mantida. Totais continuam vindo do servidor para todas as páginas, sem soma ou filtro adicional no navegador. Cache foi versionado para não reutilizar resposta antiga da apresentação.

Testes de ligação da coluna/total/paginação e da regra SQL documentada foram aprovados. A consulta de produção confirma a implementação da regra, não comprova a classificação de uma tarefa específica não informada pelo usuário. Nenhum registro real foi criado/editado. Ainda não publicado.
